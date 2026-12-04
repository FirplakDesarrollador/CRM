import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { mapOpportunityReportRow, OpportunityFlattenLookups, mapActivityReportRow, ActivityFlattenLookups, fetchAllInChunks, resolveExportScope, buildUserNameMap, collectActivityAssigneeIds, hydrateUserNameMap, USER_LOOKUP_CHUNK } from '@/lib/utils/informes';

describe('Exportación de Oportunidades a Excel', () => {
    const mockLookups: OpportunityFlattenLookups = {
        userMap: new Map([['u1', 'Juan Pérez']]),
        segmentMap: new Map([[1, 'Construcción']]),
        lossReasonMap: new Map([[1, 'Precio alto']]),
        deptMap: new Map([[1, 'Antioquia']]),
        cityMap: new Map([[1, 'Medellín']]),
        canalMap: new Map([['C1', 'Canal Tradicional']]),
        countryMap: new Map([
            [1, 'Colombia'],
            [2, 'Panamá'],
            [3, 'Estados Unidos']
        ])
    };

    it('incluye el campo pais_nombre obtenido desde la cuenta vinculada', () => {
        const item = {
            id: 'opp-1',
            nombre: 'Proyecto Edificio Torre Alta',
            amount: 50000000,
            cuenta: {
                nombre: 'Constructora Bolívar',
                canal_id: 'C1',
                pais_id: 1
            },
            fase: {
                nombre: 'Negociación',
                canal_id: 'C1'
            },
            estado_info: {
                nombre: 'Abierta'
            },
            owner_user_id: 'u1',
            created_by: 'u1',
            segmento_id: 1,
            departamento_id: 1,
            ciudad_id: 1,
            probabilidad: 80
        };

        const result = mapOpportunityReportRow(item, mockLookups);

        expect(result.pais_nombre).toBe('Colombia');
        expect(result.cuenta_nombre).toBe('Constructora Bolívar');
    });

    it('maneja cuentas internacionales asignando correctamente su país correspondiente', () => {
        const item = {
            id: 'opp-2',
            nombre: 'Distribución Panamá',
            cuenta: [{
                nombre: 'Distribuidora del Pacífico',
                canal_id: 'C1',
                pais_id: 2
            }],
            fase: null,
            estado_info: null
        };

        const result = mapOpportunityReportRow(item, mockLookups);

        expect(result.pais_nombre).toBe('Panamá');
        expect(result.cuenta_nombre).toBe('Distribuidora del Pacífico');
    });

    it('devuelve "-" si la cuenta no tiene país o no tiene cuenta vinculada', () => {
        const item = {
            id: 'opp-3',
            nombre: 'Oportunidad sin país',
            cuenta: null
        };

        const result = mapOpportunityReportRow(item, mockLookups);

        expect(result.pais_nombre).toBe('-');
    });

    it('incluye categorias_interes formateadas o "-" si no existen', () => {
        const itemWithCats = {
            id: 'opp-4',
            nombre: 'Oportunidad con Categorias',
            categoria_oportunidad: ['Baños', 'Cocinas'],
            cuenta: { nombre: 'Cliente Uno' }
        };
        const resultWithCats = mapOpportunityReportRow(itemWithCats, mockLookups);
        expect(resultWithCats.categorias_interes).toBe('Baños, Cocinas');

        const itemWithoutCats = {
            id: 'opp-5',
            nombre: 'Oportunidad sin Categorias',
            categoria_oportunidad: null,
            cuenta: { nombre: 'Cliente Dos' }
        };
        const resultWithoutCats = mapOpportunityReportRow(itemWithoutCats, mockLookups);
        expect(resultWithoutCats.categorias_interes).toBe('-');
    });

    it('incluye fecha_actividad y estado_actividad cuando tiene actividad pendiente', () => {
        const item = {
            id: 'opp-act-1',
            nombre: 'Oportunidad con Actividad Pendiente',
            actividades: [
                {
                    id: 'act-1',
                    fecha_fin: '2026-10-27T13:26:00-05:00',
                    is_completed: false,
                    is_deleted: false
                }
            ]
        };
        const result = mapOpportunityReportRow(item, mockLookups);
        expect(result.fecha_actividad).toBe('27/10/2026 13:26');
        expect(result.estado_actividad).toBe('Pendiente');
    });

    it('prioriza la actividad pendiente más próxima frente a completadas o lejanas', () => {
        const item = {
            id: 'opp-act-2',
            nombre: 'Oportunidad con Múltiples Actividades',
            actividades: [
                {
                    id: 'act-past-completed',
                    fecha_fin: '2026-10-01T10:00:00-05:00',
                    is_completed: true,
                    is_deleted: false
                },
                {
                    id: 'act-next-pending',
                    fecha_fin: '2026-10-27T13:26:00-05:00',
                    is_completed: false,
                    is_deleted: false
                },
                {
                    id: 'act-later-pending',
                    fecha_fin: '2026-11-15T09:00:00-05:00',
                    is_completed: false,
                    is_deleted: false
                }
            ]
        };
        const result = mapOpportunityReportRow(item, mockLookups);
        expect(result.fecha_actividad).toBe('27/10/2026 13:26');
        expect(result.estado_actividad).toBe('Pendiente');
    });

    it('muestra la actividad completada más reciente si todas están completadas', () => {
        const item = {
            id: 'opp-act-3',
            nombre: 'Oportunidad con Solo Completadas',
            actividades: [
                {
                    id: 'act-old-completed',
                    fecha_fin: '2026-09-10T10:00:00-05:00',
                    is_completed: true,
                    is_deleted: false
                },
                {
                    id: 'act-latest-completed',
                    fecha_fin: '2026-10-20T16:00:00-05:00',
                    is_completed: true,
                    is_deleted: false
                }
            ]
        };
        const result = mapOpportunityReportRow(item, mockLookups);
        expect(result.fecha_actividad).toBe('20/10/2026 16:00');
        expect(result.estado_actividad).toBe('Completada');
    });

    it('devuelve "-" en fecha_actividad y estado_actividad si no tiene actividades o están borradas', () => {
        const itemWithoutActs = {
            id: 'opp-act-4',
            nombre: 'Oportunidad Sin Actividades',
            actividades: []
        };
        const result1 = mapOpportunityReportRow(itemWithoutActs, mockLookups);
        expect(result1.fecha_actividad).toBe('-');
        expect(result1.estado_actividad).toBe('-');

        const itemWithDeleted = {
            id: 'opp-act-5',
            nombre: 'Oportunidad Borrada',
            actividades: [
                {
                    id: 'act-del',
                    fecha_fin: '2026-10-27T13:26:00-05:00',
                    is_completed: false,
                    is_deleted: true
                }
            ]
        };
        const result2 = mapOpportunityReportRow(itemWithDeleted, mockLookups);
        expect(result2.fecha_actividad).toBe('-');
        expect(result2.estado_actividad).toBe('-');
        expect(result1.asignado_actividad).toBe('-');
        expect(result2.asignado_actividad).toBe('-');
    });

    it('ASIGNADO ACTIVIDAD es el nombre del usuario asignado a la actividad elegida, no el dueño de la oportunidad', () => {
        const lookups: OpportunityFlattenLookups = {
            ...mockLookups,
            userMap: new Map([
                ['owner', 'Dueño Oportunidad'],
                ['u1', 'Juan Pérez'],
                ['setter', 'Laura Setter']
            ])
        };
        const item = {
            id: 'opp-asig-1',
            owner_user_id: 'owner',
            created_by: 'owner',
            actividades: [
                {
                    id: 'act-later',
                    user_id: 'owner',
                    fecha_fin: '2026-11-15T09:00:00-05:00',
                    is_completed: false,
                    is_deleted: false
                },
                {
                    id: 'act-next',
                    user_id: 'setter',
                    fecha_fin: '2026-10-27T13:26:00-05:00',
                    is_completed: false,
                    is_deleted: false
                }
            ]
        };
        const result = mapOpportunityReportRow(item, lookups);
        expect(result.fecha_actividad).toBe('27/10/2026 13:26');
        expect(result.estado_actividad).toBe('Pendiente');
        expect(result.asignado_actividad).toBe('Laura Setter');
        expect(result.vendedor_nombre).toBe('Dueño Oportunidad');
    });

    it('ASIGNADO ACTIVIDAD usa el asignado de la completada más reciente y "-" si no hay user_id', () => {
        const lookups: OpportunityFlattenLookups = {
            ...mockLookups,
            userMap: new Map([['u-done', 'Ana Gómez']])
        };
        const withAssignee = mapOpportunityReportRow({
            actividades: [
                { id: 'old', user_id: 'u-old', fecha_fin: '2026-09-10T10:00:00-05:00', is_completed: true, is_deleted: false },
                { id: 'latest', user_id: 'u-done', fecha_fin: '2026-10-20T16:00:00-05:00', is_completed: true, is_deleted: false }
            ]
        }, lookups);
        expect(withAssignee.estado_actividad).toBe('Completada');
        expect(withAssignee.asignado_actividad).toBe('Ana Gómez');

        const withoutAssignee = mapOpportunityReportRow({
            actividades: [
                { id: 'no-user', created_by: 'u-done', fecha_fin: '2026-10-20T16:00:00-05:00', is_completed: false, is_deleted: false }
            ]
        }, lookups);
        expect(withoutAssignee.estado_actividad).toBe('Pendiente');
        expect(withoutAssignee.asignado_actividad).toBe('-');

        const unknownUser = mapOpportunityReportRow({
            actividades: [
                { id: 'missing', user_id: 'no-esta', fecha_fin: '2026-10-20T16:00:00-05:00', is_completed: false, is_deleted: false }
            ]
        }, lookups);
        expect(unknownUser.asignado_actividad).toBe('-');
    });
});

describe('Lookup de asignados para el informe de oportunidades', () => {
    it('arma el mapa de nombres con full_name y, si falta, el email', () => {
        const map = buildUserNameMap([
            { id: 'u1', full_name: 'Laura Setter', email: 'laura@firplak.com' },
            { id: 'u2', full_name: '  ', email: 'ana@firplak.com' },
            { id: 'u3', full_name: null, email: 'sin-nombre@firplak.com' },
            { id: '', full_name: 'Ignorado' }
        ]);
        expect(map.get('u1')).toBe('Laura Setter');
        expect(map.get('u2')).toBe('ana@firplak.com');
        expect(map.get('u3')).toBe('sin-nombre@firplak.com');
        expect(map.has('')).toBe(false);
    });

    it('recoge solo el user_id de la actividad que sale en la fila', () => {
        const ids = collectActivityAssigneeIds([
            {
                actividades: [
                    { user_id: 'lejana', fecha_fin: '2026-12-01T10:00:00-05:00', is_completed: false, is_deleted: false },
                    { user_id: 'proxima', fecha_fin: '2026-10-27T13:26:00-05:00', is_completed: false, is_deleted: false }
                ]
            },
            { actividades: [] },
            { actividad: { user_id: 'proxima', fecha_fin: '2026-10-01T10:00:00-05:00', is_completed: true, is_deleted: false } },
            { actividades: [{ user_id: '', fecha_fin: '2026-10-01T10:00:00-05:00', is_completed: false, is_deleted: false }] }
        ]);
        expect(ids).toEqual(['proxima']);
    });

    it('completa nombres de otros asesores por lotes y no consulta de a uno', async () => {
        const userMap = new Map<string, string>([['me', 'Usuario Actual']]);
        const ids = ['me', ...Array.from({ length: 450 }, (_, i) => `user-${i}`)];
        const calls: string[][] = [];
        await hydrateUserNameMap(userMap, ids, async (chunk) => {
            calls.push(chunk);
            return chunk.map((id, index) => ({
                id,
                full_name: index % 2 === 0 ? `Nombre ${id}` : null,
                email: `correo-${id}@firplak.com`
            }));
        });
        expect(calls.length).toBe(Math.ceil(450 / USER_LOOKUP_CHUNK));
        expect(calls.every((chunk) => chunk.length <= USER_LOOKUP_CHUNK && chunk.length > 0)).toBe(true);
        expect(calls.flat()).not.toContain('me');
        expect(userMap.get('me')).toBe('Usuario Actual');
        expect(userMap.get('user-0')).toBe('Nombre user-0');
        expect(userMap.get('user-1')).toBe('correo-user-1@firplak.com');
        expect(userMap.get('user-449')).toBeTruthy();
    });

    it('no vuelve a pedir usuarios que ya están en el mapa', async () => {
        const userMap = new Map([['u1', 'Juan Pérez'], ['u2', 'Ana Gómez']]);
        let calls = 0;
        await hydrateUserNameMap(userMap, ['u1', 'u2', ''], async () => {
            calls += 1;
            return [];
        });
        expect(calls).toBe(0);
    });

    it('la columna ASIGNADO ACTIVIDAD va justo después de ESTADO ACTIVIDAD y el export carga user_id', () => {
        const src = readFileSync(path.join(process.cwd(), 'app', 'informes', 'page.tsx'), 'utf8');
        const estado = src.indexOf("header: 'ESTADO ACTIVIDAD'");
        const asignado = src.indexOf("header: 'ASIGNADO ACTIVIDAD'");
        const setter = src.indexOf("header: 'SETTER'");
        expect(estado).toBeGreaterThan(0);
        expect(asignado).toBeGreaterThan(estado);
        expect(setter).toBeGreaterThan(asignado);
        expect(src).toMatch(/actividades:CRM_Actividades\([^)]*\buser_id\b/);
        expect(src).toMatch(/fetchAllInChunks\(\s*supabase\.from\('CRM_Usuarios'\)/);
        expect(src).toMatch(/hydrateUserNameMap\(/);
        expect(src).toMatch(/collectActivityAssigneeIds\(/);
        expect(src).toMatch(/header: 'MIN\. A PRIMER CONTACTO'/);
        expect(src).not.toMatch(/header: 'FECHA DE CIERRE'/);
        expect(src).not.toMatch(/header: 'FECHA ENTREGA'/);
        expect(src).toMatch(/CRM_HistorialModificaciones/);
    });
});

describe('Exportación de Actividades a Excel', () => {
    const mockActivityLookups: ActivityFlattenLookups = {
        userMap: new Map([['u1', 'Juan Pérez']]),
        clasificacionMap: new Map([[10, 'Comercial']]),
        subclasificacionMap: new Map([[100, 'Visita']]),
        tipoActividadMap: new Map([[1, 'Reunión Presencial']])
    };

    it('extrae cuenta directa si existe en la actividad', () => {
        const item = {
            id: 'act-1',
            asunto: 'Reunión Inicial',
            cuenta: { nombre: 'Constructora Bolívar' },
            oportunidad: { nombre: 'Torre 1', amount: 1000000 },
            usuario: { full_name: 'Juan Pérez' }
        };

        const result = mapActivityReportRow(item, mockActivityLookups);
        expect(result.cuenta_nombre).toBe('Constructora Bolívar');
        expect(result.oportunidad_nombre).toBe('Torre 1');
    });

    it('usa la cuenta de la oportunidad como fallback si la actividad no tiene cuenta directa', () => {
        const item = {
            id: 'act-2',
            asunto: 'Llamada de seguimiento',
            cuenta: null,
            oportunidad: {
                nombre: 'Torre 2',
                amount: 2500000,
                cuenta: { nombre: 'Inversiones ABC' }
            },
            usuario: { full_name: 'Juan Pérez' }
        };

        const result = mapActivityReportRow(item, mockActivityLookups);
        expect(result.cuenta_nombre).toBe('Inversiones ABC');
        expect(result.oportunidad_nombre).toBe('Torre 2');
    });
});

describe('Descarga por lotes con fetchAllInChunks', () => {
    it('concatena múltiples lotes y reporta progreso acumulado', async () => {
        const fakeDb = Array.from({ length: 6500 }, (_, i) => ({ id: `row-${i + 1}` }));
        const rangesCalled: [number, number][] = [];
        const progressValues: number[] = [];

        const mockQuery = {
            range: async (from: number, to: number) => {
                rangesCalled.push([from, to]);
                const slice = fakeDb.slice(from, to + 1);
                return { data: slice, error: null };
            }
        };

        const result = await fetchAllInChunks(mockQuery, 2500, (total) => {
            progressValues.push(total);
        });

        expect(result.length).toBe(6500);
        expect(result[0].id).toBe('row-1');
        expect(result[6499].id).toBe('row-6500');
        // Los bloques se limitan a 1000 (max-rows de PostgREST)
        expect(rangesCalled.length).toBe(7);
        expect(rangesCalled[0]).toEqual([0, 999]);
        expect(rangesCalled[6]).toEqual([6000, 6999]);
        expect(progressValues).toEqual([1000, 2000, 3000, 4000, 5000, 6000, 6500]);
    });

    it('no se queda en 1000 filas cuando el servidor corta cada respuesta en 1000 (max-rows)', async () => {
        const fakeDb = Array.from({ length: 3456 }, (_, i) => ({ id: i }));
        const mockQuery = {
            // Simula PostgREST: aunque se pidan más filas, nunca devuelve más de 1000
            range: async (from: number, to: number) => ({ data: fakeDb.slice(from, Math.min(to + 1, from + 1000)), error: null })
        };
        const result = await fetchAllInChunks(mockQuery, 2500);
        expect(result.length).toBe(3456);
        expect(result[3455].id).toBe(3455);
    });

    it('con un total múltiplo exacto de 1000 hace una petición extra vacía y termina', async () => {
        const fakeDb = Array.from({ length: 2000 }, (_, i) => ({ id: i }));
        let calls = 0;
        const mockQuery = {
            range: async (from: number, to: number) => { calls++; return { data: fakeDb.slice(from, to + 1), error: null }; }
        };
        const result = await fetchAllInChunks(mockQuery);
        expect(result.length).toBe(2000);
        expect(calls).toBe(3);
    });

    it('maneja consultas sin datos retornando arreglo vacío sin error', async () => {
        const mockQuery = {
            range: async () => ({ data: [], error: null })
        };
        const result = await fetchAllInChunks(mockQuery, 2500);
        expect(result).toEqual([]);
    });

    it('propaga errores de Supabase si falla un lote', async () => {
        const mockQuery = {
            range: async () => ({ data: null, error: new Error('PostgREST error 57014') })
        };
        await expect(fetchAllInChunks(mockQuery, 2500)).rejects.toThrow('PostgREST error 57014');
    });
});

describe('Alcance de Exportación por Rol (resolveExportScope)', () => {
    it('para administradores permite filtrar por un asesor específico o dejar vacío para todos', () => {
        // ADMIN con asesor seleccionado
        expect(resolveExportScope(true, 'user-selected-id', 'admin-id')).toBe('user-selected-id');
        // ADMIN sin asesor seleccionado (todos los asesores)
        expect(resolveExportScope(true, '', 'admin-id')).toBe('');
    });

    it('para asesores (no admin) siempre bloquea el alcance a su propio ID', () => {
        // Asesor no puede ver datos de otro asesor aunque alguien pase un selectedUser
        expect(resolveExportScope(false, 'other-user-id', 'advisor-own-id')).toBe('advisor-own-id');
        // Asesor con selectedUser vacío
        expect(resolveExportScope(false, '', 'advisor-own-id')).toBe('advisor-own-id');
    });

    it('si no es admin y no hay ID de usuario autenticado devuelve cadena vacía', () => {
        expect(resolveExportScope(false, 'any-id', null)).toBe('');
        expect(resolveExportScope(false, '', undefined)).toBe('');
    });
});
