import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { table: string; ops: Array<[string, unknown[]]> };
const calls: Call[] = [];
let responses: Record<string, unknown[]> = {};

function builder(table: string) {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const proxy: unknown = new Proxy({}, {
        get(_t, prop: string) {
            if (prop === 'then') {
                return (resolve: (v: unknown) => void) => {
                    const range = call.ops.find(([op]) => op === 'range');
                    const limit = call.ops.find(([op]) => op === 'limit');
                    const rows = responses[table] || [];
                    let data = rows;
                    if (range) data = rows.slice(range[1][0] as number, (range[1][1] as number) + 1);
                    else if (limit) data = rows.slice(0, limit[1][0] as number);
                    resolve({ data, error: null });
                };
            }
            return (...args: unknown[]) => { call.ops.push([prop, args]); return proxy; };
        }
    });
    return proxy;
}

vi.mock('./supabase', () => ({
    supabase: {
        from: (table: string) => builder(table),
        auth: {
            getUser: vi.fn(async () => ({ data: { user: null } })),
            getSession: vi.fn(async () => ({ data: { session: null } }))
        }
    }
}));

import { db } from './db';
import { hydrateAdvisorActivities } from './serverHydration';
import { countScopedOverdueActivities } from './activityOverdue';

const CHRISTIAN = '73036b7a-3562-4e2a-b532-c27e666772ed';
const COORDINATOR = { viewerId: 'coord-1', viewerRole: 'COORDINADOR', viewerEmail: 'coord@firplak.co' };

const act = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    opportunity_id: 'opp-1',
    account_id: 'acc-1',
    user_id: CHRISTIAN,
    asunto: `Actividad ${id}`,
    fecha_inicio: '2026-12-01T15:00:00.000Z',
    is_completed: true,
    is_deleted: false,
    tipo_actividad: 'TAREA',
    ...extra
});

function christianPortfolio(count: number) {
    return Array.from({ length: count }, (_, i) => act(`c${i}`, {
        asunto: i === 1500 ? 'Seguimiento Setter' : `Actividad ${i}`,
        fecha_inicio: i === 1500 ? '2025-11-03T15:00:00.000Z' : '2026-12-01T15:00:00.000Z',
        is_completed: i !== 1500,
        updated_at: new Date(Date.UTC(2026, 11, 3) - i * 60_000).toISOString(),
    }));
}

describe('hydrateAdvisorActivities', () => {
    beforeEach(async () => {
        calls.length = 0;
        responses = {};
        vi.unstubAllGlobals();
        if (!db.isOpen()) await db.open();
        await Promise.all([db.activities.clear(), db.outbox.clear(), db.opportunities.clear(), db.accounts.clear(), db.contacts.clear()]);
    });

    it('pages past the first 1000 and keeps old pending activities such as Seguimiento Setter', async () => {
        responses.CRM_Actividades = christianPortfolio(2500);
        responses.CRM_Oportunidades = [{ id: 'opp-1', nombre: 'POT1', account_id: 'acc-1', is_deleted: false }];
        responses.CRM_Cuentas = [{ id: 'acc-1', nombre: 'Cuenta', is_deleted: false }];

        const added = await hydrateAdvisorActivities([CHRISTIAN], COORDINATOR);

        expect(added).toBe(2500);
        expect(await db.activities.count()).toBe(2500);
        expect((await db.activities.get('c1500'))?.asunto).toBe('Seguimiento Setter');
        expect((await db.activities.get('c1500'))?.is_completed).toBe(false);

        const activityCalls = calls.filter(call => call.table === 'CRM_Actividades');
        const ranges = activityCalls.map(call => call.ops.find(([op]) => op === 'range')?.[1]);
        expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
        expect(activityCalls.some(call => call.ops.some(([op]) => op === 'limit'))).toBe(false);

        const orders = activityCalls[0].ops.filter(([op]) => op === 'order').map(([, args]) => args);
        expect(orders[0]).toEqual(['is_completed', { ascending: true }]);
        expect(orders[1]?.[0]).toBe('fecha_inicio');
        expect((orders[1]?.[1] as { ascending?: boolean }).ascending).toBe(true);
        expect(orders[2]).toEqual(['id', { ascending: true }]);
        expect(activityCalls[0].ops).toContainEqual(['eq', ['is_deleted', false]]);
        expect(activityCalls[0].ops).toContainEqual(['in', ['user_id', [CHRISTIAN]]]);
        expect(await db.opportunities.get('opp-1')).toBeTruthy();
        expect(await db.accounts.get('acc-1')).toBeTruthy();
    });

    it('asks for the next page when the first page is full', async () => {
        responses.CRM_Actividades = christianPortfolio(1000);
        await hydrateAdvisorActivities([CHRISTIAN], COORDINATOR);
        const ranges = calls
            .filter(call => call.table === 'CRM_Actividades')
            .map(call => call.ops.find(([op]) => op === 'range')?.[1]);
        expect(ranges).toEqual([[0, 999], [1000, 1999]]);
        expect(await db.activities.count()).toBe(1000);
    });

    it('does not overwrite a local edit or revive a pending outbox delete', async () => {
        responses.CRM_Actividades = christianPortfolio(3);
        await db.activities.add(act('c0', { asunto: 'edición local' }) as unknown as Parameters<typeof db.activities.add>[0]);
        await db.outbox.add({ id: 'o1', entity_type: 'CRM_Actividades', entity_id: 'c1', status: 'PENDING' } as unknown as Parameters<typeof db.outbox.add>[0]);

        const added = await hydrateAdvisorActivities([CHRISTIAN], COORDINATOR);

        expect(added).toBe(1);
        expect((await db.activities.get('c0'))?.asunto).toBe('edición local');
        expect(await db.activities.get('c1')).toBeUndefined();
        expect(await db.activities.get('c2')).toBeTruthy();
    });

    it('does not fetch another advisor for a seller, a store user, or while offline', async () => {
        responses.CRM_Actividades = christianPortfolio(2);
        expect(await hydrateAdvisorActivities([CHRISTIAN], { viewerId: 'seller-1', viewerRole: 'VENDEDOR' })).toBe(0);
        expect(await hydrateAdvisorActivities([CHRISTIAN], { viewerId: 'tienda-1', viewerRole: 'COORDINADOR', esTienda: true })).toBe(0);
        expect(await hydrateAdvisorActivities([], COORDINATOR)).toBe(0);
        vi.stubGlobal('navigator', { onLine: false });
        expect(await hydrateAdvisorActivities([CHRISTIAN], COORDINATOR)).toBe(0);
        expect(calls.length).toBe(0);
        expect(await db.activities.count()).toBe(0);
    });

    it('still hydrates every assignee when the viewer is allowed to see the whole portfolio', async () => {
        responses.CRM_Actividades = [act('s1', { user_id: 'otro' })];
        const added = await hydrateAdvisorActivities(['otro'], {
            viewerId: '1870c27f-e901-41ed-97d4-7ecc89fd4935',
            viewerEmail: 'cotizaciones@firplak.co',
            viewerRole: 'VENDEDOR',
        });
        expect(added).toBe(1);
        expect(await db.activities.get('s1')).toBeTruthy();
    });
});

describe('countScopedOverdueActivities', () => {
    const now = new Date(2026, 11, 3, 15, 0, 0);
    const day = (year: number, month: number, date: number, hour = 9) => new Date(year, month, date, hour).toISOString();

    function row(id: string, userId: string, fecha: string, extra: Record<string, unknown> = {}) {
        return { id, user_id: userId, fecha_inicio: fecha, is_completed: false, is_deleted: false, ...extra };
    }

    it('counts every overdue activity of the selected advisor, including those outside a 1000-row window', () => {
        const christianOverdue = Array.from({ length: 495 }, (_, i) => row(`over-${i}`, CHRISTIAN, day(2025, 10, 3)));
        const christianToday = [row('today', CHRISTIAN, day(2026, 11, 3, 8))];
        const christianFuture = [row('future', CHRISTIAN, day(2026, 11, 4))];
        const christianDone = [row('done', CHRISTIAN, day(2025, 10, 3), { is_completed: true })];
        const christianDeleted = [row('deleted', CHRISTIAN, day(2025, 10, 3), { is_deleted: true })];
        const others = Array.from({ length: 180 }, (_, i) => row(`other-${i}`, 'otro-asesor', day(2025, 9, 1)));
        const all = [...others, ...christianDone, ...christianToday, ...christianFuture, ...christianDeleted, ...christianOverdue];

        expect(countScopedOverdueActivities(all, {
            canViewAll: true,
            activeUserId: 'coord-1',
            filterUserIds: [CHRISTIAN],
            now,
        })).toBe(495);
        expect(countScopedOverdueActivities(all, {
            canViewAll: true,
            activeUserId: 'coord-1',
            filterUserIds: [],
            now,
        })).toBe(495 + 180);
    });

    it('a seller does not count another assignee, and without that filter still counts only their own', () => {
        const rows = [
            row('mine', 'seller-1', day(2025, 10, 3)),
            row('foreign', CHRISTIAN, day(2025, 10, 3)),
        ];
        expect(countScopedOverdueActivities(rows, {
            canViewAll: false,
            activeUserId: 'seller-1',
            filterUserIds: [CHRISTIAN],
            now,
        })).toBe(0);
        expect(countScopedOverdueActivities(rows, {
            canViewAll: false,
            activeUserId: 'seller-1',
            now,
        })).toBe(1);
    });

    it('uses the calendar day, so an activity earlier today is not overdue', () => {
        const earlierToday = row('morning', CHRISTIAN, day(2026, 11, 3, 1));
        const yesterdayLate = row('yesterday', CHRISTIAN, day(2026, 11, 2, 23));
        expect(countScopedOverdueActivities([earlierToday, yesterdayLate], {
            canViewAll: true,
            filterUserIds: [CHRISTIAN],
            now,
        })).toBe(1);
    });
});

describe('activities page wiring', () => {
    const page = readFileSync(path.join(process.cwd(), 'app', 'actividades', 'page.tsx'), 'utf8');

    it('loads the selected assignees through the paged hydrator instead of limit(1000)', () => {
        const effect = page.slice(
            page.indexOf('Direct Supabase load when filtering by a specific advisor'),
            page.indexOf('Filtro por responsable')
        );
        expect(effect).toContain('hydrateAdvisorActivities');
        expect(effect).not.toContain('.limit(');
        expect(effect).toContain('!navigator.onLine');
        expect(effect).toContain('canViewAll');
    });

    it('the overdue badge uses the assignee scope', () => {
        const block = page.slice(page.indexOf('const overdueCount'), page.indexOf('Deep linking'));
        expect(block).toContain('countScopedOverdueActivities');
        expect(block).toContain('filterUserIds');
    });
});
