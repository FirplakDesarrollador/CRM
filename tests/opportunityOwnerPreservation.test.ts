import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildOpportunityWritePayload } from '@/lib/opportunityWritePayload';

// Regresión: Valentina reasignaba una oportunidad a Gabriel Molina y volvía a quedar a su nombre.
// Cada edición enviaba el registro local completo (con el owner_user_id viejo) en un upsert,
// así que cualquier copia desactualizada (otra pestaña, otro equipo, estado de la página)
// devolvía la oportunidad al propietario anterior.
describe('Opportunity owner is only written when it is changed on purpose', () => {
    const staleRecord = {
        id: 'opp-1',
        owner_user_id: 'valentina',
        created_by: 'valentina',
        amount: 100,
        nombre: 'Oportunidad',
    };

    it('drops owner_user_id from a write that only changes other fields', () => {
        const payload = buildOpportunityWritePayload({ ...staleRecord, amount: 200 }, { amount: 200 });
        expect(payload).not.toHaveProperty('owner_user_id');
        expect(payload.amount).toBe(200);
        expect(payload.id).toBe('opp-1');
    });

    it('keeps owner_user_id when the write is a reassignment', () => {
        const payload = buildOpportunityWritePayload(
            { ...staleRecord, owner_user_id: 'gabriel' },
            { owner_user_id: 'gabriel' },
        );
        expect(payload.owner_user_id).toBe('gabriel');
    });

    it('the insert ownership trigger ignores upserts of rows that already exist', () => {
        // La app guarda con upsert (INSERT ... ON CONFLICT DO UPDATE). El BEFORE INSERT
        // enforce_children_ownership_on_insert corre también en esa fase y ponía el dueño de la
        // cuenta, así que cada reasignación volvía al dueño de la cuenta.
        const migration = readFileSync(
            path.join(process.cwd(), 'supabase', 'migrations', '20261207133000_ownership_trigger_skip_existing_rows.sql'),
            'utf8',
        );
        expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.enforce_children_ownership_on_insert\(\)/);
        expect(migration).toMatch(/SELECT EXISTS \(SELECT 1 FROM %I\.%I WHERE id = \$1\)/);
        expect(migration).toMatch(/IF v_exists THEN\s+RETURN NEW;/);
        // Las filas nuevas siguen heredando el dueño de la cuenta.
        expect(migration).toMatch(/NEW\.owner_user_id := v_owner_user_id;/);
    });

    it('every opportunity edit path in useOpportunities uses the owner-safe payload', () => {
        const source = readFileSync(path.join(process.cwd(), 'lib', 'hooks', 'useOpportunities.ts'), 'utf8');
        // Solo la creación puede enviar el registro completo con su propietario.
        const fullRecordWrites = source.match(/changes:\s*sanitizeOpportunityForSync\((?!newOpp\))/g) ?? [];
        expect(fullRecordWrites).toEqual([]);
    });
});
