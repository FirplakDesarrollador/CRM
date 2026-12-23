/**
 * Minutos hábiles entre la creación de una oportunidad y el primer contacto
 * medible en el historial de fases del CRM.
 *
 * En canales cuya fase "Primer contacto" es la inicial (PROPIO, FERIA), el
 * ANS es el tiempo hasta la PRIMERA SALIDA de esa fase de prospecto hacia
 * cualquier otra. Si la oportunidad nació sin fase y el historial registra
 * la llegada a Primer contacto o a una posterior, se sigue usando esa llegada:
 * equivale a salir del prospecto vacío.
 *
 * Si el historial no da ese momento, se usa CRM_Oportunidades.ans_vtiger_min
 * (ANS que la oportunidad tenía en Vtiger). Los cierres masivos con fase
 * anterior vacía se ignoran porque no son la llegada a Primer contacto.
 *
 * Fuente: CRM_HistorialModificaciones
 * (entity_type = 'OPORTUNIDAD', field_name = 'fase_id'). El trigger
 * trg_audit_opportunity_changes escribe new_value / old_value con el nombre
 * de CRM_FasesOportunidad (o el id en texto si la fase ya no existe) y
 * changed_at. Solo corre en UPDATE, así que la fase inicial del INSERT
 * no queda registrada. No se usa _sync_metadata.fase_id: ese valor es
 * solo el último cambio de fase, no el primero.
 *
 * El historial de fases empieza el 2026-10-23 09:09:41 America/Bogota.
 * Si la oportunidad es anterior, un primer cambio que ya sale de Primer
 * contacto no prueba cuándo dejó el prospecto: pudo vivir en esa fase
 * sin auditoría. En ese caso se conserva el fallback a ans_vtiger_min.
 *
 * "En o después de Primer contacto": orden de CRM_FasesOportunidad del canal
 * de la cuenta (si falta, el de la fase actual) mayor o igual al orden de la
 * fase cuyo nombre es "Primer contacto" en ese canal. Si el canal no tiene
 * esa fase, no hay con qué comparar y el resultado es "-".
 *
 * Horario America/Bogota (UTC−5, sin horario de verano):
 * lunes a jueves 07:00–16:10, viernes 07:00–15:10.
 * Sábado, domingo y lo que queda fuera de la ventana suman 0.
 * El resultado es minutos enteros, truncados.
 */

/** Primer changed_at de fase en CRM_HistorialModificaciones. */
export const PHASE_HISTORY_START_MS = Date.parse('2026-10-23T09:09:41.797421-05:00');

const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const HISTORY_ID_CHUNK = 150;
const HISTORY_PAGE = 1000;

export interface PipelinePhase {
    id: number | string;
    nombre: string;
    orden: number | string | null;
    canal_id: string;
}

export interface PhaseChangeRow {
    entity_id: string;
    old_value?: string | null;
    new_value?: string | null;
    changed_at?: string | null;
    id?: string | null;
}

interface WallClock {
    year: number;
    month: number;
    day: number;
    weekday: number;
    ms: number;
}

function wallClock(date: Date): WallClock {
    const shifted = new Date(date.getTime() - BOGOTA_OFFSET_MS);
    const hours = shifted.getUTCHours();
    const minutes = shifted.getUTCMinutes();
    const seconds = shifted.getUTCSeconds();
    const millis = shifted.getUTCMilliseconds();
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth(),
        day: shifted.getUTCDate(),
        weekday: shifted.getUTCDay(),
        ms: ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis,
    };
}

/** Ventana del día en milisegundos desde la medianoche de Bogotá. El extremo final no se incluye. */
function windowMs(weekday: number): { start: number; end: number } | null {
    const start = 7 * 60 * 60 * 1000;
    if (weekday >= 1 && weekday <= 4) return { start, end: (16 * 60 + 10) * 60 * 1000 };
    if (weekday === 5) return { start, end: (15 * 60 + 10) * 60 * 1000 };
    return null;
}

function sameDay(wall: WallClock, day: { year: number; month: number; day: number }): boolean {
    return wall.year === day.year && wall.month === day.month && wall.day === day.day;
}

function nextCalendarDay(year: number, month: number, day: number): WallClock {
    const next = new Date(Date.UTC(year, month, day) + DAY_MS);
    return {
        year: next.getUTCFullYear(),
        month: next.getUTCMonth(),
        day: next.getUTCDate(),
        weekday: next.getUTCDay(),
        ms: 0,
    };
}

export function businessMinutesBogota(start: Date, end: Date): number {
    if (!(start instanceof Date) || !(end instanceof Date)) return 0;
    const startMs = start.getTime();
    const endMs = end.getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

    const startWall = wallClock(start);
    const endWall = wallClock(end);
    let cursor: WallClock = {
        year: startWall.year,
        month: startWall.month,
        day: startWall.day,
        weekday: startWall.weekday,
        ms: 0,
    };
    const endKey = endWall.year * 10000 + endWall.month * 100 + endWall.day;
    let totalMs = 0;

    for (let guard = 0; guard < 4000; guard += 1) {
        const key = cursor.year * 10000 + cursor.month * 100 + cursor.day;
        if (key > endKey) break;
        const window = windowMs(cursor.weekday);
        if (window) {
            let from = window.start;
            let to = window.end;
            if (sameDay(startWall, cursor)) from = Math.max(from, startWall.ms);
            if (sameDay(endWall, cursor)) to = Math.min(to, endWall.ms);
            if (to > from) totalMs += to - from;
        }
        if (key === endKey) break;
        cursor = nextCalendarDay(cursor.year, cursor.month, cursor.day);
    }

    return Math.floor(totalMs / 60000);
}

export function normalizePhaseName(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();
}

function numericOrden(phase: PipelinePhase): number | null {
    if (phase.orden === null || phase.orden === undefined || phase.orden === '') return null;
    const value = Number(phase.orden);
    return Number.isFinite(value) ? value : null;
}

function channelPhases(phases: PipelinePhase[], canalId: string): PipelinePhase[] {
    return phases.filter((phase) => String(phase.canal_id) === canalId && numericOrden(phase) !== null);
}

function primerContactoOrden(phases: PipelinePhase[]): number | null {
    const matches = phases.filter((phase) => normalizePhaseName(phase.nombre) === 'primer contacto');
    if (matches.length === 0) return null;
    return Math.min(...matches.map((phase) => numericOrden(phase) as number));
}

function rankPhaseValue(value: string | null | undefined, phases: PipelinePhase[]): number | null {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    if (!text) return null;
    const normalized = normalizePhaseName(text);
    const byName = phases.filter((phase) => normalizePhaseName(phase.nombre) === normalized);
    if (byName.length > 0) return Math.min(...byName.map((phase) => numericOrden(phase) as number));
    if (/^\d+$/.test(text)) {
        const byId = phases.filter((phase) => Number(phase.id) === Number(text));
        if (byId.length > 0) return Math.min(...byId.map((phase) => numericOrden(phase) as number));
    }
    return null;
}

function createdAtMs(createdAt: unknown): number | null {
    if (createdAt === null || createdAt === undefined || createdAt === '') return null;
    const ms = new Date(String(createdAt)).getTime();
    return Number.isFinite(ms) ? ms : null;
}

function historyCoversCreation(createdAt: unknown): boolean {
    const ms = createdAtMs(createdAt);
    return ms !== null && ms >= PHASE_HISTORY_START_MS;
}

/**
 * Momento del ANS según el historial de fases.
 * 1. Llegada a Primer contacto o a una fase posterior, si el cambio viene de
 *    una fase anterior o de fase vacía. Conserva los casos que ya tenían valor.
 * 2. Si la oportunidad nació con el historial ya activo y el primer cambio
 *    sale de Primer contacto hacia otra fase, esa salida es el ANS.
 * Devuelve null si el canal no tiene esa fase, si el historial ya arranca
 * después de Primer contacto, o si la salida no es reconstruible.
 */
export function firstPrimerContactoReachedAt(
    canalId: string | null | undefined,
    phases: PipelinePhase[],
    changes: PhaseChangeRow[],
    createdAt?: unknown
): string | null {
    if (!canalId) return null;
    const inChannel = channelPhases(phases, String(canalId));
    const threshold = primerContactoOrden(inChannel);
    if (threshold === null) return null;

    const ordered = changes
        .filter((change) => {
            if (!change?.changed_at) return false;
            return !Number.isNaN(new Date(change.changed_at).getTime());
        })
        .sort((a, b) => {
            const delta = new Date(a.changed_at as string).getTime() - new Date(b.changed_at as string).getTime();
            if (delta !== 0) return delta;
            return String(a.id ?? '').localeCompare(String(b.id ?? ''));
        });

    const canUseProspectExit = historyCoversCreation(createdAt);

    for (const change of ordered) {
        const previousRank = rankPhaseValue(change.old_value, inChannel);
        const nextRank = rankPhaseValue(change.new_value, inChannel);

        if (nextRank !== null && nextRank >= threshold && (previousRank === null || previousRank < threshold)) {
            return change.changed_at as string;
        }

        if (previousRank !== null && previousRank > threshold) return null;

        if (
            canUseProspectExit
            && previousRank === threshold
            && nextRank !== null
            && nextRank !== threshold
        ) {
            return change.changed_at as string;
        }
    }
    return null;
}

/**
 * Cierres masivos que dejaron la fase anterior vacía (old_value null) y la nueva
 * en "Cerrada Perdida": 17-nov-2026 09:18 y 04-dic-2026 12:27 (hora Colombia).
 * No son la llegada a Primer contacto; si se toman como tal, el informe muestra
 * miles de minutos falsos en oportunidades viejas.
 */
const BULK_LOSS_WINDOWS: Array<[number, number]> = [
    [Date.parse('2026-11-17T09:18:00-05:00'), Date.parse('2026-11-17T09:19:00-05:00')],
    [Date.parse('2026-12-04T12:27:00-05:00'), Date.parse('2026-12-04T12:28:00-05:00')],
];

export function isBulkLossPhaseChange(change: PhaseChangeRow): boolean {
    if (!change?.changed_at) return false;
    const oldEmpty = change.old_value === null || change.old_value === undefined || String(change.old_value).trim() === '';
    if (!oldEmpty) return false;
    if (normalizePhaseName(String(change.new_value ?? '')) !== 'cerrada perdida') return false;
    const t = new Date(change.changed_at).getTime();
    return BULK_LOSS_WINDOWS.some(([from, to]) => t >= from && t < to);
}

/** ANS de Vtiger guardado en CRM_Oportunidades.ans_vtiger_min, o null si no hay. */
export function vtigerAnsMinutes(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.trunc(n);
}

export function minutesToPrimerContactoLabel(createdAt: unknown, reachedAt: string | null): number | '-' {
    if (!reachedAt) return '-';
    const start = new Date(String(createdAt ?? ''));
    const end = new Date(reachedAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '-';
    return businessMinutesBogota(start, end);
}

function channelIdOf(opportunity: {
    cuenta?: { canal_id?: string | null } | Array<{ canal_id?: string | null }> | null;
    fase?: { canal_id?: string | null } | Array<{ canal_id?: string | null }> | null;
    fase_id?: number | string | null;
}, phases: PipelinePhase[]): string | null {
    const cuenta = Array.isArray(opportunity.cuenta) ? opportunity.cuenta[0] : opportunity.cuenta;
    if (cuenta?.canal_id) return String(cuenta.canal_id);
    const fase = Array.isArray(opportunity.fase) ? opportunity.fase[0] : opportunity.fase;
    if (fase?.canal_id) return String(fase.canal_id);
    const current = phases.find((phase) => Number(phase.id) === Number(opportunity.fase_id));
    return current ? String(current.canal_id) : null;
}

export function attachPrimerContactoMinutes<T extends {
    id?: string;
    created_at?: unknown;
    cuenta?: { canal_id?: string | null } | Array<{ canal_id?: string | null }> | null;
    fase?: { canal_id?: string | null } | Array<{ canal_id?: string | null }> | null;
    fase_id?: number | string | null;
}>(
    opportunities: T[],
    history: Map<string, PhaseChangeRow[]>,
    phases: PipelinePhase[]
): Array<T & { min_primer_contacto: number | '-' }> {
    return opportunities.map((opportunity) => {
        const id = opportunity.id ? String(opportunity.id) : '';
        const changes = (id ? (history.get(id) ?? []) : []).filter((change) => !isBulkLossPhaseChange(change));
        const reachedAt = firstPrimerContactoReachedAt(
            channelIdOf(opportunity, phases),
            phases,
            changes,
            opportunity.created_at
        );
        let label = minutesToPrimerContactoLabel(opportunity.created_at, reachedAt);
        // Sin ANS por historial: usar el ANS que tenía la oportunidad en Vtiger, si existe.
        if (label === '-') {
            const vtiger = vtigerAnsMinutes((opportunity as { ans_vtiger_min?: unknown }).ans_vtiger_min);
            if (vtiger !== null) label = vtiger;
        }
        return {
            ...opportunity,
            min_primer_contacto: label,
        };
    });
}

/** Historial de fase de muchas oportunidades: lotes de ids y páginas de 1000 filas. */
export async function fetchPhaseChangeHistory(
    opportunityIds: Iterable<string>,
    fetchPage: (ids: string[], from: number, to: number) => Promise<PhaseChangeRow[]>
): Promise<Map<string, PhaseChangeRow[]>> {
    const map = new Map<string, PhaseChangeRow[]>();
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of opportunityIds) {
        if (!id || seen.has(id)) continue;
        seen.add(id);
        unique.push(id);
    }

    for (let index = 0; index < unique.length; index += HISTORY_ID_CHUNK) {
        const slice = unique.slice(index, index + HISTORY_ID_CHUNK);
        let from = 0;
        while (true) {
            const rows = await fetchPage(slice, from, from + HISTORY_PAGE - 1);
            for (const row of rows) {
                if (!row?.entity_id) continue;
                const list = map.get(row.entity_id);
                if (list) list.push(row);
                else map.set(row.entity_id, [row]);
            }
            if (rows.length < HISTORY_PAGE) break;
            from += rows.length;
        }
    }

    return map;
}
