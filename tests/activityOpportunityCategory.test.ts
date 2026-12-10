import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    buildOpportunityCategoryMatcher,
    collectOpportunityCategoryOptions,
} from '@/lib/activityOpportunityCategory';
import { mergeActivityListSearchParams, type ActivityListUrlState } from '@/lib/activityListParams';

const baseState = (overrides: Partial<ActivityListUrlState> = {}): ActivityListUrlState => ({
    view: 'agenda',
    searchQuery: '',
    filterType: '',
    filterClassification: '',
    filterSubclassification: '',
    filterUser: '',
    filterStatus: 'all',
    filterChannel: '',
    filterCategory: '',
    filterDateFrom: '',
    filterDateTo: '',
    sortOrder: 'soonest',
    agendaDateMode: 'up_to',
    omitCompleted: true,
    ...overrides,
});

describe('filtro de categoría de oportunidad en actividades', () => {
    const opportunities = [
        { id: 'o1', categoria_oportunidad: 'Baños, Cocinas' },
        { id: 'o2', categoria_oportunidad: 'Zona de labores' },
        { id: 'o3', categoria_oportunidad: 'Zona de Labores' },
        { id: 'o4', categoria_oportunidad: null },
        { id: 'o5', categoria_oportunidad: '-' },
        { id: 'o6', categoria_oportunidad: '' },
        { id: 'o7', categoria_oportunidad: 'Baños |##| Accesorios' },
        { id: 'o8', categoria_oportunidad: ['  Cocinas  ', '   '] },
    ];

    it('arma las opciones desde los datos, con Todas, sin vacíos ni guion, y une la misma categoría escrita distinto', () => {
        const options = collectOpportunityCategoryOptions(opportunities);
        expect(options[0]).toEqual({ value: '', label: 'Todas las categorías' });
        const values = options.slice(1).map(option => option.value);
        expect(values).toEqual(expect.arrayContaining(['Baños', 'Cocinas', 'Accesorios']));
        expect(values.filter(value => value.toLowerCase().includes('zona'))).toHaveLength(1);
        expect(values).not.toContain('-');
        expect(values).not.toContain('');
        expect(options.every(option => option.value === option.label || option.value === '')).toBe(true);
    });

    it('deja pasar todo si la categoría es Todas y excluye actividades sin categoría sin lanzar error', () => {
        const activities = [
            { id: 'a1', opportunity_id: 'o1' },
            { id: 'a2', opportunity_id: 'o4' },
            { id: 'a3', opportunity_id: null },
            { id: 'a4', opportunity_id: undefined },
            { id: 'a5', opportunity_id: 'no-existe' },
            { id: 'a6', opportunity_id: 'o5' },
            { id: 'a7', opportunity_id: 'o8' },
            { id: 'a8', opportunity_id: 'o7' },
        ];
        const all = buildOpportunityCategoryMatcher(opportunities, '');
        expect(activities.filter(activity => all(activity.opportunity_id)).map(activity => activity.id))
            .toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']);

        const banos = buildOpportunityCategoryMatcher(opportunities, 'Baños');
        expect(activities.filter(activity => banos(activity.opportunity_id)).map(activity => activity.id))
            .toEqual(['a1', 'a8']);

        const cocinas = buildOpportunityCategoryMatcher(opportunities, 'cocinas');
        expect(activities.filter(activity => cocinas(activity.opportunity_id)).map(activity => activity.id).sort())
            .toEqual(['a1', 'a7']);

        const labores = buildOpportunityCategoryMatcher(opportunities, 'Zona de labores');
        expect(labores('o2')).toBe(true);
        expect(labores('o3')).toBe(true);
        expect(labores('o4')).toBe(false);
        expect(labores(null)).toBe(false);
        expect(() => labores('o1')).not.toThrow();
    });

    it('guarda la categoría en la URL del listado y la quita al volver a Todas', () => {
        const set = mergeActivityListSearchParams(
            new URLSearchParams('user=asesor'),
            baseState({ filterUser: 'asesor', filterCategory: 'Baños' }),
            'act-1'
        );
        expect(set.get('category')).toBe('Baños');
        expect(set.get('user')).toBe('asesor');
        expect(set.get('id')).toBe('act-1');

        const cleared = mergeActivityListSearchParams(
            new URLSearchParams('category=Baños&id=act-1'),
            baseState({ filterCategory: '' }),
            'act-1'
        );
        expect(cleared.get('category')).toBeNull();
        expect(cleared.get('id')).toBe('act-1');
    });

    it('la pantalla de actividades usa el selector, lo combina con los demás filtros y reinicia la paginación', () => {
        const page = readFileSync(path.join(process.cwd(), 'app/actividades/page.tsx'), 'utf8');
        expect(page).toContain('dataTestId="activities-category-filter"');
        expect(page).toContain('collectOpportunityCategoryOptions');
        expect(page).toContain('buildOpportunityCategoryMatcher');
        expect(page).toContain('filterCategory');
        const reset = page.slice(page.indexOf('setDisplayLimit(20)'));
        expect(reset.slice(0, 400)).toContain('filterCategory');
    });
});
