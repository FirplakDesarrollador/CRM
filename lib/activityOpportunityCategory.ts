/**
 * Categoría de la oportunidad vinculada a una actividad.
 *
 * Es el texto de CRM_Oportunidades.categoria_oportunidad, el mismo que la
 * grilla de Oportunidades muestra como "Categoría de Interés". Puede traer
 * varias categorías separadas por coma (como las guarda la UI) o por "|##|"
 * (como llegan algunos leads). Vacío, null y "-" cuentan como sin categoría.
 */

export interface OpportunityCategoryOption {
    value: string;
    label: string;
}

export const ALL_OPPORTUNITY_CATEGORIES_LABEL = 'Todas las categorías';

const CATEGORY_SEPARATOR = /,|\|##\|/;

export function opportunityCategoryTokens(value: unknown): string[] {
    if (value == null) return [];
    const rawParts = Array.isArray(value) ? value : [value];
    const tokens: string[] = [];
    for (const part of rawParts) {
        if (typeof part !== 'string' && typeof part !== 'number') continue;
        for (const piece of String(part).split(CATEGORY_SEPARATOR)) {
            const trimmed = piece.trim();
            if (!trimmed || trimmed === '-') continue;
            tokens.push(trimmed);
        }
    }
    return tokens;
}

/** Clave para comparar "Zona de Labores" con "Zona de labores" sin fundir categorías distintas. */
export function opportunityCategoryMatchKey(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

type CategorySource = {
    id?: string | null;
    categoria_oportunidad?: unknown;
};

/**
 * Opciones del filtro, tomadas de las oportunidades cargadas.
 * La primera es "todas". Variantes de mayúsculas de la misma categoría se unen
 * y se muestra la forma que más se repite.
 */
export function collectOpportunityCategoryOptions(
    opportunities: ReadonlyArray<CategorySource> | null | undefined
): OpportunityCategoryOption[] {
    const variants = new Map<string, Map<string, number>>();
    for (const opportunity of opportunities || []) {
        if (!opportunity) continue;
        const seen = new Set<string>();
        for (const token of opportunityCategoryTokens(opportunity.categoria_oportunidad)) {
            const key = opportunityCategoryMatchKey(token);
            if (!key || seen.has(key)) continue;
            seen.add(key);
            let counts = variants.get(key);
            if (!counts) {
                counts = new Map();
                variants.set(key, counts);
            }
            counts.set(token, (counts.get(token) || 0) + 1);
        }
    }

    const labels = Array.from(variants.values()).map(counts => {
        let best = '';
        let bestCount = -1;
        for (const [label, count] of counts) {
            if (count > bestCount || (count === bestCount && label.localeCompare(best, 'es') < 0)) {
                best = label;
                bestCount = count;
            }
        }
        return best;
    }).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));

    return [
        { value: '', label: ALL_OPPORTUNITY_CATEGORIES_LABEL },
        ...labels.map(label => ({ value: label, label })),
    ];
}

/**
 * Vacío = no filtra. Con una categoría, solo entran oportunidades que la tienen.
 * Sin oportunidad, con oportunidad desconocida o sin categoría, no entran y no lanzan error.
 */
export function buildOpportunityCategoryMatcher(
    opportunities: ReadonlyArray<CategorySource> | null | undefined,
    selectedCategory: string | null | undefined
): (opportunityId: string | null | undefined) => boolean {
    const selectedKey = opportunityCategoryMatchKey(selectedCategory || '');
    if (!selectedKey) return () => true;

    const matchingIds = new Set<string>();
    for (const opportunity of opportunities || []) {
        if (!opportunity?.id) continue;
        const matches = opportunityCategoryTokens(opportunity.categoria_oportunidad)
            .some(token => opportunityCategoryMatchKey(token) === selectedKey);
        if (matches) matchingIds.add(String(opportunity.id));
    }

    return (opportunityId) => {
        if (!opportunityId) return false;
        return matchingIds.has(String(opportunityId));
    };
}
