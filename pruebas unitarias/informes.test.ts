import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { mapOpportunityReportRow, OpportunityFlattenLookups, mapActivityReportRow, ActivityFlattenLookups, fetchAllInChunks, resolveExportScope, buildUserNameMap, collectActivityAssigneeIds, hydrateUserNameMap, USER_LOOKUP_CHUNK, resolveOpportunityContactChannels, loadOpportunityContactLookups, CONTACT_LOOKUP_CHUNK, type ReportContactChannel } from '@/lib/utils/informes';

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

    it('CORREO y CELULAR van justo después de CUENTA en el informe de oportunidades', () => {
        const src = readFileSync(path.join(process.cwd(), 'app', 'informes', 'page.tsx'), 'utf8');
        const nombre = src.indexOf("header: 'NOMBRE OPORTUNIDAD'");
        const cuenta = src.indexOf("header: 'CUENTA'", nombre);
        const correo = src.indexOf("header: 'CORREO'", nombre);
        const celular = src.indexOf("header: 'CELULAR'", nombre);
        const categorias = src.indexOf("header: 'CATEGORÍAS DE INTERÉS'", nombre);
        expect(nombre).toBeGreaterThan(0);
        expect(cuenta).toBeGreaterThan(nombre);
        expect(correo).toBeGreaterThan(cuenta);
        expect(celular).toBeGreaterThan(correo);
        expect(categorias).toBeGreaterThan(celular);
        expect(src).toMatch(/cuenta:CRM_Cuentas\([^)]*\bemail\b[^)]*\btelefono\b/);
        expect(src).toMatch(/loadOpportunityContactLookups\(/);
        expect(src).toMatch(/from\('CRM_Contactos'\)/);
        expect(src).toMatch(/es_principal/);
    });
});

describe('Correo y celular del informe de oportunidades', () => {
    const contacto = (partial: Partial<ReportContactChannel> & Pick<ReportContactChannel, 'id'>): ReportContactChannel => ({
        email: null,
        telefono: null,
        es_principal: false,
        is_deleted: false,
        account_id: 'acc-1',
        ...partial
    });

    it('toma correo y celular del contacto ligado a la oportunidad (contactos_ids)', () => {
        const lookups = {
            byId: new Map([
                ['c-1', contacto({ id: 'c-1', email: 'ana@cliente.com', telefono: '3001112233' })]
            ]),
            primaryByAccountId: new Map([
                ['acc-1', contacto({ id: 'c-pri', email: 'principal@cuenta.com', telefono: '3000000000', es_principal: true })]
            ])
        };
        const channels = resolveOpportunityContactChannels({
            account_id: 'acc-1',
            contactos_ids: ['c-1'],
            cuenta: { email: 'cuenta@firma.com', telefono: '6041234567' }
        }, lookups);
        expect(channels).toEqual({ correo: 'ana@cliente.com', celular: '3001112233' });

        const row = mapOpportunityReportRow({
            id: 'opp-1',
            account_id: 'acc-1',
            contactos_ids: ['c-1'],
            cuenta: { nombre: 'Cliente Uno', email: 'cuenta@firma.com', telefono: '6041234567' }
        }, { ...mockLookups(), contactLookups: lookups });
        expect(row.correo).toBe('ana@cliente.com');
        expect(row.celular).toBe('3001112233');
        expect(row.cuenta_nombre).toBe('Cliente Uno');
    });

    it('une varios contactos ligados y omite los borrados', () => {
        const lookups = {
            byId: new Map([
                ['c-1', contacto({ id: 'c-1', email: 'ana@cliente.com', telefono: '3001112233' })],
                ['c-2', contacto({ id: 'c-2', email: 'ana@cliente.com', telefono: '3019998877' })],
                ['c-del', contacto({ id: 'c-del', email: 'borrado@cliente.com', telefono: '3000000001', is_deleted: true })]
            ]),
            primaryByAccountId: new Map()
        };
        expect(resolveOpportunityContactChannels({
            contactos_ids: ['c-del', 'c-1', 'c-2']
        }, lookups)).toEqual({
            correo: 'ana@cliente.com',
            celular: '3001112233, 3019998877'
        });
    });

    it('si el contacto ligado no tiene correo, no lo rellena con el de la cuenta', () => {
        const lookups = {
            byId: new Map([
                ['c-1', contacto({ id: 'c-1', email: '-', telefono: '3001112233' })]
            ]),
            primaryByAccountId: new Map()
        };
        expect(resolveOpportunityContactChannels({
            account_id: 'acc-1',
            contactos_ids: ['c-1'],
            cuenta: { email: 'cuenta@firma.com', telefono: '6041234567' }
        }, lookups)).toEqual({ correo: '', celular: '3001112233' });
    });

    it('sin contacto en la oportunidad usa el contacto principal de la cuenta y, si falta un dato, el de la cuenta', () => {
        const lookups = {
            byId: new Map(),
            primaryByAccountId: new Map([
                ['acc-1', contacto({ id: 'c-pri', email: 'principal@cuenta.com', telefono: '', es_principal: true })]
            ])
        };
        expect(resolveOpportunityContactChannels({
            account_id: 'acc-1',
            contactos_ids: [],
            cuenta: [{ email: 'cuenta@firma.com', telefono: '6041234567' }]
        }, lookups)).toEqual({ correo: 'principal@cuenta.com', celular: '6041234567' });

        expect(resolveOpportunityContactChannels({
            account_id: 'acc-2',
            contactos_ids: null,
            cuenta: { email: 'solo-cuenta@firma.com', telefono: '-' }
        }, { byId: new Map(), primaryByAccountId: new Map() })).toEqual({
            correo: 'solo-cuenta@firma.com',
            celular: ''
        });
    });

    it('deja correo y celular en blanco si no hay contacto ni datos en la cuenta', () => {
        expect(resolveOpportunityContactChannels({
            account_id: 'acc-vacia',
            contactos_ids: '{c-fantasma}',
            cuenta: { email: null, telefono: null }
        }, { byId: new Map(), primaryByAccountId: new Map() })).toEqual({ correo: '', celular: '' });
    });

    it('carga contactos por lotes y el principal solo cuando la oportunidad no tiene contacto usable', async () => {
        const linked = Array.from({ length: 450 }, (_, i) => `c-${i}`);
        const rows = [
            ...linked.map((id, i) => ({ id: `opp-${i}`, account_id: 'acc-ligada', contactos_ids: [id] })),
            { id: 'opp-sin', account_id: 'acc-sin', contactos_ids: [] },
            { id: 'opp-borrada', account_id: 'acc-borrada', contactos_ids: ['c-borrada'] }
        ];
        const idCalls: string[][] = [];
        const primaryCalls: string[][] = [];
        const lookups = await loadOpportunityContactLookups(rows, {
            fetchContactsByIds: async (ids) => {
                idCalls.push(ids);
                return ids.map((id) => contacto({
                    id,
                    email: `${id}@cliente.com`,
                    telefono: '3000000000',
                    is_deleted: id === 'c-borrada'
                }));
            },
            fetchPrimaryContactsByAccountIds: async (accountIds) => {
                primaryCalls.push(accountIds);
                return accountIds.map((account_id) => contacto({
                    id: `pri-${account_id}`,
                    account_id,
                    email: `${account_id}@cuenta.com`,
                    telefono: '3110000000',
                    es_principal: true
                }));
            }
        });

        expect(idCalls.length).toBe(Math.ceil(451 / CONTACT_LOOKUP_CHUNK));
        expect(idCalls.every((chunk) => chunk.length > 0 && chunk.length <= CONTACT_LOOKUP_CHUNK)).toBe(true);
        expect(idCalls.flat()).toEqual([...linked, 'c-borrada']);
        expect(primaryCalls).toEqual([['acc-sin', 'acc-borrada']]);
        expect(lookups.byId.get('c-0')?.email).toBe('c-0@cliente.com');
        expect(lookups.primaryByAccountId.get('acc-sin')?.telefono).toBe('3110000000');
        expect(lookups.primaryByAccountId.has('acc-ligada')).toBe(false);
    });
});

function mockLookups(): OpportunityFlattenLookups {
    return {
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
}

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

describe('Columna "URL origen" del informe de Oportunidades', () => {
    const lookups: OpportunityFlattenLookups = {
        userMap: new Map(),
        segmentMap: new Map(),
        lossReasonMap: new Map(),
        deptMap: new Map(),
        cityMap: new Map(),
        canalMap: new Map(),
        countryMap: new Map()
    };

    it('expone la url_origen de la oportunidad', () => {
        const row = mapOpportunityReportRow({ url_origen: 'https://www.google.com/' }, lookups);
        expect(row.url_origen_informe).toBe('https://www.google.com/');
    });

    it('queda vacía cuando no hay dato', () => {
        expect(mapOpportunityReportRow({ url_origen: null }, lookups).url_origen_informe).toBe('');
        expect(mapOpportunityReportRow({}, lookups).url_origen_informe).toBe('');
        expect(mapOpportunityReportRow({ url_origen: '   ' }, lookups).url_origen_informe).toBe('');
    });

    it('la columna "URL origen" es la última del informe de oportunidades', () => {
        const page = readFileSync(path.resolve(__dirname, '../app/informes/page.tsx'), 'utf8');
        const start = page.indexOf("if (selectedEntidad === 'oportunidades') {", page.indexOf('let opportunityContactLookups'));
        const end = page.indexOf("} else if (selectedEntidad === 'cuentas')", start);
        const block = page.slice(start, end);
        const headers = [...block.matchAll(/\{ header: '([^']+)', key: '([^']+)'/g)].map(m => [m[1], m[2]]);
        expect(headers.at(-1)).toEqual(['URL origen', 'url_origen_informe']);
        expect(headers.at(-2)?.[0]).toBe('CREADO POR');
    });
});

describe('Informe de Oportunidades excluye oportunidades eliminadas', () => {
    it('la consulta de oportunidades filtra is_deleted y sigue paginando en lotes de 1000', () => {
        const page = readFileSync(path.resolve(__dirname, '../app/informes/page.tsx'), 'utf8');
        const queryStart = page.indexOf('let query = supabase.from(entidadDef.table).select(selectStr);');
        const fetchStart = page.indexOf('const data = await fetchAllInChunks(query, 1000', queryStart);
        expect(queryStart).toBeGreaterThan(0);
        expect(fetchStart).toBeGreaterThan(queryStart);
        const queryBlock = page.slice(queryStart, fetchStart);
        // S&OP ya filtra is_deleted; este bloque es el de Excel/CSV de las demás entidades.
        expect(queryBlock).toMatch(/if \(selectedEntidad === 'oportunidades'\) \{\s*query = query\.eq\('is_deleted', false\);/);
        expect(page.slice(fetchStart, fetchStart + 80)).toMatch(/fetchAllInChunks\(query, 1000/);
    });
});
