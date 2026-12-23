import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
    STORE_REASSIGN_OWNER,
    buildStoreReassignChanges,
    canReassignToStore,
} from '@/lib/storeReassign';
import { StoreReassignCard } from '@/components/oportunidades/StoreReassignCard';
import { TABLE_COLUMNS } from '@/lib/supabaseDirect';

const read = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), 'utf8');
const ecommerce = { role: 'VENDEDOR', canales: ['PROPIO'], es_tienda: false };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

const render = (ui: ReactElement) => act(async () => root.render(ui));
const button = (name: string | RegExp) =>
    [...container.querySelectorAll('button')].find((b) => {
        const text = (b.textContent || '').trim();
        return typeof name === 'string' ? text === name : name.test(text);
    });
const click = (name: string | RegExp) =>
    act(async () => {
        const target = button(name);
        if (!target) throw new Error(`No existe el botón ${name}`);
        target.click();
    });

describe('canReassignToStore: solo asesores de e-commerce', () => {
    it('lo ve el vendedor del canal propio que no es de tienda', () => {
        expect(canReassignToStore(ecommerce)).toBe(true);
    });

    it.each([
        ['sin sesión', null],
        ['administrador', { ...ecommerce, role: 'ADMIN' }],
        ['coordinador', { ...ecommerce, role: 'COORDINADOR' }],
        ['usuario de tienda', { ...ecommerce, es_tienda: true }],
        ['vendedor de otro canal', { ...ecommerce, canales: ['DIST_NAC'] }],
        ['vendedor sin canales', { ...ecommerce, canales: null }],
    ])('no lo ve: %s', (_label, user) => {
        expect(canReassignToStore(user)).toBe(false);
    });
});

describe('buildStoreReassignChanges', () => {
    it.each(['Medellín', 'Bogotá', 'Cali'] as const)('Sí + %s guarda la tienda y pasa la oportunidad a Daniela Castro', (tienda) => {
        expect(buildStoreReassignChanges(tienda)).toEqual({
            reasignar_a_tienda: true,
            tienda_reasignada: tienda,
            owner_user_id: STORE_REASSIGN_OWNER.id,
        });
    });

    it('No guarda la respuesta y no toca el dueño', () => {
        expect(buildStoreReassignChanges(null)).toEqual({ reasignar_a_tienda: false, tienda_reasignada: null });
    });
});

describe('StoreReassignCard', () => {
    const opportunity = { id: 'opp-1', owner_user_id: 'asesor-1', reasignar_a_tienda: null, tienda_reasignada: null };
    const onSave = vi.fn();

    beforeEach(() => {
        onSave.mockReset().mockResolvedValue(undefined);
    });

    it('no pinta nada para quien no es de e-commerce', async () => {
        await render(<StoreReassignCard opportunity={opportunity} user={{ ...ecommerce, role: 'ADMIN' }} onSave={onSave} />);
        expect(container.innerHTML).toBe('');
    });

    it('pregunta la tienda solo al responder Sí y no guarda hasta confirmar', async () => {
        await render(<StoreReassignCard opportunity={opportunity} user={ecommerce} onSave={onSave} />);
        expect(button('Bogotá')).toBeUndefined();

        await click('Sí');
        expect(button(/^Reasignar/)?.disabled).toBe(true);

        await click('Bogotá');
        expect(onSave).not.toHaveBeenCalled();

        await click(/^Reasignar/);
        expect(onSave).toHaveBeenCalledWith(buildStoreReassignChanges('Bogotá'));
    });

    it('No se guarda de una vez', async () => {
        await render(<StoreReassignCard opportunity={opportunity} user={ecommerce} onSave={onSave} />);
        await click('No');
        expect(onSave).toHaveBeenCalledWith(buildStoreReassignChanges(null));
    });

    it('muestra el error si el servidor rechaza el cambio', async () => {
        onSave.mockRejectedValue(new Error('rechazado'));
        await render(<StoreReassignCard opportunity={opportunity} user={ecommerce} onSave={onSave} />);
        await click('Sí');
        await click('Cali');
        await click(/^Reasignar/);
        expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/no se pudo/i);
    });

    it('ya reasignada: muestra la tienda y no deja repetir', async () => {
        await render(
            <StoreReassignCard
                opportunity={{ ...opportunity, ...buildStoreReassignChanges('Medellín') }}
                user={ecommerce}
                onSave={onSave}
            />,
        );
        expect(container.textContent).toContain('Medellín');
        expect(container.querySelector('button')).toBeNull();
    });
});

describe('StoreReassignCard para Daniela Castro: solo lectura', () => {
    const daniela = { id: STORE_REASSIGN_OWNER.id, role: 'ADMIN', canales: ['PROPIO'], es_tienda: false };
    const reassigned = { reasignar_a_tienda: true, tienda_reasignada: 'Bogotá' };

    it.each([
        ['a su nombre', STORE_REASSIGN_OWNER.id],
        ['ya repartida a una persona de la tienda', 'vendedor-tienda'],
    ])('ve la tienda sin botones: %s', async (_label, owner_user_id) => {
        await render(<StoreReassignCard opportunity={{ ...reassigned, owner_user_id }} user={daniela} onSave={vi.fn()} />);
        expect(container.textContent).toContain('Bogotá');
        expect(container.querySelector('button')).toBeNull();
    });

    it('no ve nada si la oportunidad no pasó a tienda', async () => {
        await render(<StoreReassignCard opportunity={{ owner_user_id: daniela.id }} user={daniela} onSave={vi.fn()} />);
        expect(container.innerHTML).toBe('');
    });

    it('otro administrador no la ve', async () => {
        await render(<StoreReassignCard opportunity={{ ...reassigned, owner_user_id: daniela.id }} user={{ ...daniela, id: 'otro' }} onSave={vi.fn()} />);
        expect(container.innerHTML).toBe('');
    });
});

describe('persistencia', () => {
    it('las columnas existen en la migración, en la auditoría y en la lista de escritura', () => {
        const sql = read('supabase', 'migrations', '20261223150000_add_reasignar_tienda_to_oportunidades.sql');
        for (const column of ['reasignar_a_tienda', 'tienda_reasignada']) {
            expect(sql).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${column}\\b`));
            expect(TABLE_COLUMNS.CRM_Oportunidades.has(column)).toBe(true);
        }
        expect(sql).toMatch(/OLD\.tienda_reasignada IS DISTINCT FROM NEW\.tienda_reasignada/);
        // La función de auditoría se reemplaza completa: no puede perder lo que ya registraba.
        for (const column of ['fase_id', 'estado_id', 'owner_user_id', 'amount', 'razon_perdida', 'nombre', 'fecha_cierre_estimada', 'probabilidad', 'comentarios_perdida', 'is_deleted', 'setter']) {
            expect(sql).toContain(`OLD.${column} IS DISTINCT FROM NEW.${column}`);
        }
    });

    it('el detalle de la oportunidad monta la tarjeta', () => {
        expect(read('app', 'oportunidades', '[id]', 'page.tsx')).toContain('<StoreReassignCard');
    });
});
