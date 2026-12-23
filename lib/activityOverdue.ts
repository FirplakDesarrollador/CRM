export type OverdueActivity = {
    user_id?: string | null;
    is_completed?: boolean | null;
    is_deleted?: boolean | null;
    fecha_inicio?: string | null;
};

export type OverdueCountOptions = {
    canViewAll: boolean;
    activeUserId?: string | null;
    filterUserIds?: readonly string[];
    now?: Date;
};

/** Atrasada = no completada, no borrada, y el día calendario de fecha_inicio es anterior a hoy. */
export function isOverdueActivity(act: OverdueActivity | null | undefined, now: Date = new Date()): boolean {
    if (!act || act.is_deleted || act.is_completed || !act.fecha_inicio) return false;
    const actDate = new Date(act.fecha_inicio);
    if (Number.isNaN(actDate.getTime())) return false;
    actDate.setHours(0, 0, 0, 0);
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    return actDate < today;
}

/**
 * Badge «Atrasadas». Un coordinador que filtra por asesor debe contar solo esas
 * actividades, no todo lo que haya en la copia local.
 */
export function countScopedOverdueActivities(
    activities: readonly OverdueActivity[] | null | undefined,
    options: OverdueCountOptions
): number {
    const now = options.now ?? new Date();
    const filterUserIds = (options.filterUserIds || []).filter(Boolean);
    let count = 0;
    for (const act of activities || []) {
        if (!options.canViewAll) {
            if (!options.activeUserId || act.user_id !== options.activeUserId) continue;
        }
        if (filterUserIds.length > 0 && !(act.user_id && filterUserIds.includes(act.user_id))) continue;
        if (isOverdueActivity(act, now)) count++;
    }
    return count;
}
