import { describe, expect, it } from 'vitest';
import {
    HISTORY_ID_CHUNK,
    attachPrimerContactoMinutes,
    businessMinutesBogota,
    fetchPhaseChangeHistory,
    firstPrimerContactoReachedAt,
    type PhaseChangeRow,
    type PipelinePhase,
} from '@/lib/primerContactoMinutes';

const PROPIO: PipelinePhase[] = [
    { id: 116, nombre: 'Primer contacto', orden: 1, canal_id: 'PROPIO' },
    { id: 117, nombre: 'Presentación de propuesta', orden: 2, canal_id: 'PROPIO' },
    { id: 118, nombre: 'Negociación final', orden: 4, canal_id: 'PROPIO' },
    { id: 119, nombre: 'Cerrada ganada', orden: 6, canal_id: 'PROPIO' },
    { id: 122, nombre: 'Cerrada Perdida', orden: 7, canal_id: 'PROPIO' },
];

const OBRAS: PipelinePhase[] = [
    { id: 10, nombre: 'Visita', orden: 1, canal_id: 'OBRAS_NAC' },
    { id: 11, nombre: 'Negociación final', orden: 5, canal_id: 'OBRAS_NAC' },
];

describe('Minutos hábiles America/Bogota', () => {
    it('cuenta el mismo día solo dentro de la ventana', () => {
        const start = new Date('2026-12-07T08:00:00-05:00');
        const end = new Date('2026-12-07T10:15:00-05:00');
        expect(businessMinutesBogota(start, end)).toBe(135);
    });

    it('de lunes 18:00 a martes 07:30 cuenta solo 30 minutos', () => {
        const start = new Date('2026-12-07T18:00:00-05:00');
        const end = new Date('2026-12-08T07:30:00-05:00');
        expect(businessMinutesBogota(start, end)).toBe(30);
    });

    it('cruza el fin de semana sin sumar sábado ni domingo', () => {
        const start = new Date('2026-12-11T14:00:00-05:00');
        const end = new Date('2026-12-14T08:00:00-05:00');
        expect(businessMinutesBogota(start, end)).toBe(130);
    });

    it('el viernes cierra a las 15:10', () => {
        const start = new Date('2026-12-11T15:00:00-05:00');
        const end = new Date('2026-12-11T16:00:00-05:00');
        expect(businessMinutesBogota(start, end)).toBe(10);
    });

    it('antes de las 07:00 no cuenta y el tramo de la mañana sí', () => {
        const start = new Date('2026-12-07T06:00:00-05:00');
        const end = new Date('2026-12-07T07:20:00-05:00');
        expect(businessMinutesBogota(start, end)).toBe(20);
    });

    it('después de las 16:10 del lunes a jueves no cuenta', () => {
        const start = new Date('2026-12-07T16:00:00-05:00');
        const end = new Date('2026-12-07T18:00:00-05:00');
        expect(businessMinutesBogota(start, end)).toBe(10);
    });

    it('un domingo completo vale 0 y un fin anterior al inicio vale 0', () => {
        expect(businessMinutesBogota(
            new Date('2026-12-13T10:00:00-05:00'),
            new Date('2026-12-13T12:00:00-05:00')
        )).toBe(0);
        expect(businessMinutesBogota(
            new Date('2026-12-07T10:00:00-05:00'),
            new Date('2026-12-07T09:00:00-05:00')
        )).toBe(0);
    });
});

describe('Primer momento en o después de Primer contacto', () => {
    it('usa el primer cambio cuya fase nueva está en o después de Primer contacto', () => {
        const changes: PhaseChangeRow[] = [
            {
                entity_id: 'opp-1',
                old_value: 'Otra',
                new_value: 'Presentación de propuesta',
                changed_at: '2026-12-08T15:00:00.000Z',
            },
            {
                entity_id: 'opp-1',
                old_value: 'Presentación de propuesta',
                new_value: 'Cerrada ganada',
                changed_at: '2026-12-10T15:00:00.000Z',
            },
        ];
        expect(firstPrimerContactoReachedAt('PROPIO', PROPIO, changes, '2026-12-01T12:00:00.000Z')).toBe('2026-12-08T15:00:00.000Z');
    });

    it('si nació en Primer contacto y el primer cambio ya sale de esa fase, usa esa salida', () => {
        const changes: PhaseChangeRow[] = [
            {
                entity_id: 'opp-1',
                old_value: 'Primer contacto',
                new_value: 'Negociación final',
                changed_at: '2026-12-09T15:00:00.000Z',
            },
        ];
        expect(firstPrimerContactoReachedAt('PROPIO', PROPIO, changes, '2026-12-09T14:59:00.000Z')).toBe('2026-12-09T15:00:00.000Z');
    });

    it('si el historial ya arranca después de Primer contacto, no inventa la salida', () => {
        const changes: PhaseChangeRow[] = [
            {
                entity_id: 'opp-1',
                old_value: 'Presentación de propuesta',
                new_value: 'Negociación final',
                changed_at: '2026-12-09T15:00:00.000Z',
            },
        ];
        expect(firstPrimerContactoReachedAt('PROPIO', PROPIO, changes, '2026-12-01T14:00:00.000Z')).toBeNull();
    });

    it('si la oportunidad es anterior al historial de fases, la salida de Primer contacto no sustituye el ANS', () => {
        const changes: PhaseChangeRow[] = [
            {
                entity_id: 'opp-1',
                old_value: 'Primer contacto',
                new_value: 'Cerrada Perdida',
                changed_at: '2026-11-04T20:04:49.000Z',
            },
        ];
        expect(firstPrimerContactoReachedAt('PROPIO', PROPIO, changes, '2026-09-27T15:18:24.000Z')).toBeNull();
    });

    it('un canal sin la fase Primer contacto no se calcula', () => {
        const changes: PhaseChangeRow[] = [
            {
                entity_id: 'opp-1',
                old_value: null,
                new_value: 'Visita',
                changed_at: '2026-12-08T15:00:00.000Z',
            },
        ];
        expect(firstPrimerContactoReachedAt('OBRAS_NAC', OBRAS, changes)).toBeNull();
    });

    it('pone los minutos hábiles o "-" si todavía no hay llegada registrada', () => {
        const rows = attachPrimerContactoMinutes(
            [
                {
                    id: 'opp-1',
                    created_at: '2026-12-07T23:00:00.000Z',
                    cuenta: { canal_id: 'PROPIO' },
                },
                {
                    id: 'opp-2',
                    created_at: '2026-12-07T13:00:00.000Z',
                    cuenta: { canal_id: 'PROPIO' },
                },
            ],
            new Map([
                ['opp-1', [{
                    entity_id: 'opp-1',
                    old_value: null,
                    new_value: 'Primer contacto',
                    changed_at: '2026-12-08T12:30:00.000Z',
                }]],
            ]),
            PROPIO
        );
        expect(rows[0].min_primer_contacto).toBe(30);
        expect(rows[1].min_primer_contacto).toBe('-');
    });

    it('cuenta los minutos hábiles hasta la salida de Primer contacto cuando esa era la fase inicial', () => {
        const rows = attachPrimerContactoMinutes(
            [
                {
                    id: 'opp-salida',
                    created_at: '2026-12-07T13:00:00.000Z',
                    cuenta: { canal_id: 'PROPIO' },
                    ans_vtiger_min: null,
                },
            ],
            new Map([
                ['opp-salida', [{
                    entity_id: 'opp-salida',
                    old_value: 'Primer contacto',
                    new_value: 'Presentación de propuesta',
                    changed_at: '2026-12-07T13:01:00.000Z',
                }]],
            ]),
            PROPIO
        );
        expect(rows[0].min_primer_contacto).toBe(1);
    });

    it('la salida de Primer contacto manda sobre ans_vtiger_min cuando el historial cubre la creación', () => {
        const rows = attachPrimerContactoMinutes(
            [
                {
                    id: 'opp-salida',
                    created_at: '2026-12-07T13:00:00.000Z',
                    cuenta: { canal_id: 'PROPIO' },
                    ans_vtiger_min: 999,
                },
            ],
            new Map([
                ['opp-salida', [{
                    entity_id: 'opp-salida',
                    old_value: 'Primer contacto',
                    new_value: 'Cerrada ganada',
                    changed_at: '2026-12-07T13:01:00.000Z',
                }]],
            ]),
            PROPIO
        );
        expect(rows[0].min_primer_contacto).toBe(1);
    });
});

describe('Carga del historial de fases', () => {
    it('pide el historial por lotes de ids y pagina cada lote', async () => {
        const ids = Array.from({ length: HISTORY_ID_CHUNK + 5 }, (_, i) => `opp-${i}`);
        const calls: Array<{ ids: string[]; from: number; to: number }> = [];
        const map = await fetchPhaseChangeHistory(ids, async (chunk, from, to) => {
            calls.push({ ids: chunk, from, to });
            if (chunk[0] === 'opp-0' && from === 0) {
                return Array.from({ length: 1000 }, (_, i) => ({
                    entity_id: 'opp-0',
                    old_value: null,
                    new_value: 'Primer contacto',
                    changed_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
                }));
            }
            if (chunk[0] === 'opp-0' && from === 1000) {
                return [{
                    entity_id: 'opp-1',
                    old_value: null,
                    new_value: 'Negociación final',
                    changed_at: '2026-12-08T15:00:00.000Z',
                }];
            }
            return [];
        });
        expect(calls.length).toBe(3);
        expect(calls[0].ids).toHaveLength(HISTORY_ID_CHUNK);
        expect(calls[0].from).toBe(0);
        expect(calls[1].from).toBe(1000);
        expect(calls[2].ids).toHaveLength(5);
        expect(map.get('opp-0')).toHaveLength(1000);
        expect(map.get('opp-1')).toHaveLength(1);
        expect(calls.some((call) => call.ids.length === 1 && ids.length > 1)).toBe(false);
    });
});

describe('ANS de Vtiger y cierres masivos', () => {
    const propio = { id: 'a', created_at: '2026-06-01T08:00:00-05:00', cuenta: { canal_id: 'PROPIO' } };

    it('usa ans_vtiger_min cuando el historial no tiene la llegada', () => {
        const [row] = attachPrimerContactoMinutes(
            [{ ...propio, ans_vtiger_min: 37 }],
            new Map(),
            PROPIO
        );
        expect(row.min_primer_contacto).toBe(37);
    });

    it('deja "-" si no hay historial ni ANS de Vtiger', () => {
        const [row] = attachPrimerContactoMinutes([{ ...propio, ans_vtiger_min: null }], new Map(), PROPIO);
        expect(row.min_primer_contacto).toBe('-');
    });

    it('el ANS calculado por historial manda sobre el de Vtiger', () => {
        const history = new Map<string, PhaseChangeRow[]>([[
            'a',
            [{ id: '1', entity_id: 'a', old_value: null, new_value: 'Primer contacto', changed_at: '2026-06-01T09:00:00-05:00' }],
        ]]);
        const [row] = attachPrimerContactoMinutes([{ ...propio, ans_vtiger_min: 999 }], history, PROPIO);
        expect(row.min_primer_contacto).toBe(60);
    });

    it('ignora el cierre masivo del 17-nov-2026 09:18 y usa el ANS de Vtiger', () => {
        const history = new Map<string, PhaseChangeRow[]>([[
            'a',
            [{ id: '1', entity_id: 'a', old_value: null, new_value: 'Cerrada Perdida', changed_at: '2026-11-17T09:18:28-05:00' }],
        ]]);
        const [conVtiger] = attachPrimerContactoMinutes([{ ...propio, ans_vtiger_min: 12 }], history, PROPIO);
        expect(conVtiger.min_primer_contacto).toBe(12);
        const [sinVtiger] = attachPrimerContactoMinutes([{ ...propio }], history, PROPIO);
        expect(sinVtiger.min_primer_contacto).toBe('-');
    });

    it('un cierre normal con fase anterior vacía sigue contando', () => {
        const history = new Map<string, PhaseChangeRow[]>([[
            'a',
            [{ id: '1', entity_id: 'a', old_value: null, new_value: 'Cerrada Perdida', changed_at: '2026-06-01T10:00:00-05:00' }],
        ]]);
        const [row] = attachPrimerContactoMinutes([{ ...propio, ans_vtiger_min: 999 }], history, PROPIO);
        expect(row.min_primer_contacto).toBe(120);
    });

    it('acepta 0 como ANS de Vtiger válido', () => {
        const [row] = attachPrimerContactoMinutes([{ ...propio, ans_vtiger_min: 0 }], new Map(), PROPIO);
        expect(row.min_primer_contacto).toBe(0);
    });

    it('si la oportunidad es anterior al historial, la salida de Primer contacto no pisa ans_vtiger_min', () => {
        const history = new Map<string, PhaseChangeRow[]>([[
            'a',
            [{ id: '1', entity_id: 'a', old_value: 'Primer contacto', new_value: 'Cerrada Perdida', changed_at: '2026-11-04T15:04:49-05:00' }],
        ]]);
        const [row] = attachPrimerContactoMinutes([{ ...propio, ans_vtiger_min: 37 }], history, PROPIO);
        expect(row.min_primer_contacto).toBe(37);
    });
});
