import { describe, it, expect } from 'vitest';
import { computeOpportunityActivitySummary } from '@/lib/opportunityActivities';

const NOW = new Date('2026-12-02T12:00:00-05:00');
const PAST = '2026-11-20T10:00:00-05:00';
const FUTURE = '2026-12-20T10:00:00-05:00';

describe('computeOpportunityActivitySummary: número de actividades en la etiqueta', () => {
    it('muestra el total, las atrasadas y las programadas', () => {
        const s = computeOpportunityActivitySummary([
            { id: 'a', fecha_inicio: PAST, fecha_fin: PAST, is_completed: false },
            { id: 'b', fecha_inicio: FUTURE, fecha_fin: FUTURE, is_completed: false },
            { id: 'c', fecha_inicio: PAST, fecha_fin: PAST, is_completed: true },
        ], NOW);
        expect(s.total).toBe(3);
        expect(s.label).toBe('3 act. · 1 atrasada · 1 prog.');
    });

    it('cuenta en plural las programadas', () => {
        const s = computeOpportunityActivitySummary([
            { id: 'a', fecha_inicio: FUTURE, fecha_fin: FUTURE, is_completed: false },
            { id: 'b', fecha_inicio: FUTURE, fecha_fin: FUTURE, is_completed: false },
        ], NOW);
        expect(s.label).toBe('2 act. · 2 programadas');
    });

    it('todas completadas: total y "al día"', () => {
        const s = computeOpportunityActivitySummary([
            { id: 'a', fecha_inicio: PAST, is_completed: true },
            { id: 'b', fecha_inicio: PAST, is_completed: true },
        ], NOW);
        expect(s.status).toBe('completed');
        expect(s.label).toBe('2 act. · al día');
    });

    it('no cuenta las eliminadas', () => {
        const s = computeOpportunityActivitySummary([
            { id: 'a', fecha_inicio: FUTURE, is_completed: false },
            { id: 'b', fecha_inicio: FUTURE, is_completed: false, is_deleted: true },
        ], NOW);
        expect(s.label).toBe('1 act. · 1 programada');
    });

    it('sin actividades: "Sin actividad"', () => {
        expect(computeOpportunityActivitySummary([], NOW).label).toBe('Sin actividad');
    });
});
