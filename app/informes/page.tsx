"use client";

import React, { useState, useMemo } from 'react';
import { getPhaseOutcomeByName, splitPhaseIdsByOutcome, type PhaseOutcome } from '@/lib/opportunityPhase';
import { useCurrentUser } from '@/lib/hooks/useCurrentUser';
import { useUsers } from '@/lib/hooks/useUsers';
import { supabase } from '@/lib/supabase';
import { downloadExcel, downloadCSV, downloadSopExcel, ExportColumn, SopRow, mapOpportunityReportRow, mapActivityReportRow, fetchAllInChunks, resolveExportScope, buildUserNameMap, collectActivityAssigneeIds, hydrateUserNameMap, loadOpportunityContactLookups, type OpportunityContactLookups } from '@/lib/utils/informes';
import { attachPrimerContactoMinutes, fetchPhaseChangeHistory } from '@/lib/primerContactoMinutes';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { FileSpreadsheet, Loader2, Download, TableProperties, Users, Briefcase, Building2, Calendar as CalendarIcon, Filter, RotateCcw, DollarSign, MapPin, Tag } from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { MiInformeCard } from '@/components/informes/MiInformeCard';
import { toBogotaEndOfDayISO, toBogotaStartOfDayISO } from '@/lib/dateFilterHelpers';

// Constantes para filtros
const ENTIDADES = [
    { id: 'oportunidades', label: 'Oportunidades', icon: Briefcase, table: 'CRM_Oportunidades' },
    { id: 'cuentas', label: 'Cuentas', icon: Building2, table: 'CRM_Cuentas' },
    { id: 'contactos', label: 'Contactos', icon: Users, table: 'CRM_Contactos' },
    { id: 'cotizaciones', label: 'Cotizaciones', icon: TableProperties, table: 'CRM_Cotizaciones' },
    { id: 'actividades', label: 'Actividades', icon: CalendarIcon, table: 'CRM_Actividades' },
    { id: 'sop', label: 'Proyección S&OP', icon: FileSpreadsheet, table: 'CRM_Oportunidades' },
] as const;

type EntidadType = typeof ENTIDADES[number]['id'];

// Resultado de la oportunidad: se calcula SOLO por la fase (el estado ya no se usa ni se muestra).
const RESULTADOS_OPORTUNIDAD: Array<{ label: string; value: PhaseOutcome }> = [
    { label: 'Abierta', value: 'open' },
    { label: 'Cerrada ganada', value: 'won' },
    { label: 'Cerrada perdida', value: 'lost' },
];
const ESTADOS_COTIZACION = ['DRAFT', 'SENT', 'WINNER', 'REJECTED', 'EXPIRED'];
const MESES_ES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const SELECT_TRIGGER_CLASS = "w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-left text-slate-800 text-sm font-normal hover:bg-white focus:bg-white transition-all justify-between flex items-center";

export default function InformesPage() {
    const { role, user, isLoading: isLoadingUser } = useCurrentUser();
    const isAdmin = role === 'ADMIN';
    const { users } = useUsers();

    const [selectedEntidad, setSelectedEntidad] = useState<EntidadType>('oportunidades');
    const [isExporting, setIsExporting] = useState(false);
    const [exportProgress, setExportProgress] = useState<string>('');

    // Filtros Generales
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [closeDateFrom, setCloseDateFrom] = useState('');
    const [closeDateTo, setCloseDateTo] = useState('');
    const [dueDateFrom, setDueDateFrom] = useState('');
    const [dueDateTo, setDueDateTo] = useState('');
    const [selectedUser, setSelectedUser] = useState('');
    const [selectedCanal, setSelectedCanal] = useState('');
    const [selectedEstado, setSelectedEstado] = useState('');

    // Filtros de Oportunidades & Cotizaciones
    const [selectedFase, setSelectedFase] = useState('');
    const [minAmount, setMinAmount] = useState('');
    const [maxAmount, setMaxAmount] = useState('');
    const [selectedOrigen, setSelectedOrigen] = useState('');
    const [selectedSegmento, setSelectedSegmento] = useState('');
    const [selectedDept, setSelectedDept] = useState('');
    const [selectedCiudad, setSelectedCiudad] = useState('');

    // Filtros de Cuentas & Contactos
    const [selectedEsPremium, setSelectedEsPremium] = useState('');
    const [selectedCargo, setSelectedCargo] = useState('');
    const [selectedEstadoCotizacion, setSelectedEstadoCotizacion] = useState('');

    // Filtros de Actividades
    const [selectedTipoActividad, setSelectedTipoActividad] = useState('');
    const [selectedClasificacion, setSelectedClasificacion] = useState('');
    const [selectedSubclasificacion, setSelectedSubclasificacion] = useState('');
    const [selectedEstadoCumplimiento, setSelectedEstadoCumplimiento] = useState('');

    // Filtros de S&OP
    const [selectedPlanta, setSelectedPlanta] = useState('');
    const [selectedSopAnio, setSelectedSopAnio] = useState('');
    const [selectedSopMes, setSelectedSopMes] = useState('');
    const [selectedFamilia, setSelectedFamilia] = useState('');
    const [minProbabilidad, setMinProbabilidad] = useState('');
    const [selectedQuincena, setSelectedQuincena] = useState('');
    const [selectedTipoSop, setSelectedTipoSop] = useState('');

    // Estado de Catálogos
    const [catalogs, setCatalogs] = useState<{
        canales: { id: string, nombre: string }[];
        fases: { id: number, nombre: string, canal_id: string }[];
        segmentos: { id: number, nombre: string }[];
        depts: { id: number, nombre: string }[];
        ciudades: { id: number, nombre: string, departamento_id: number }[];
        tiposActividad: { id: number, nombre: string }[];
        clasificaciones: { id: number, nombre: string }[];
        subclasificaciones: { id: number, nombre: string, clasificacion_id: number }[];
        familias: string[];
    }>({
        canales: [],
        fases: [],
        segmentos: [],
        depts: [],
        ciudades: [],
        tiposActividad: [],
        clasificaciones: [],
        subclasificaciones: [],
        familias: []
    });

    // Cargar catálogos
    React.useEffect(() => {
        const fetchCatalogs = async () => {
            const [
                { data: canales },
                { data: fases },
                { data: segmentos },
                { data: depts },
                { data: ciudades },
                { data: tiposActidad },
                { data: clasificaciones },
                { data: subclasificaciones },
                { data: productos }
            ] = await Promise.all([
                supabase.from('CRM_Canales').select('id, nombre').order('nombre'),
                supabase.from('CRM_FasesOportunidad').select('id, nombre, canal_id').order('nombre'),
                supabase.from('CRM_Segmentos').select('id, nombre').order('nombre'),
                supabase.from('CRM_Departamentos').select('id, nombre').order('nombre'),
                supabase.from('CRM_Ciudades').select('id, nombre, departamento_id').order('nombre'),
                supabase.from('CRM_TiposActividad').select('id, nombre').order('nombre'),
                supabase.from('CRM_Activity_Clasificacion').select('id, nombre').order('nombre'),
                supabase.from('CRM_Activity_Subclasificacion').select('id, nombre, clasificacion_id').order('nombre'),
                supabase.from('CRM_ListaDePrecios').select('familia').not('familia', 'is', null)
            ]);

            const familias = Array.from(new Set(productos?.map(p => p.familia).filter(Boolean))).sort() as string[];

            setCatalogs({
                canales: canales || [],
                fases: fases || [],
                segmentos: segmentos || [],
                depts: depts || [],
                ciudades: ciudades || [],
                tiposActividad: tiposActidad || [],
                clasificaciones: clasificaciones || [],
                subclasificaciones: subclasificaciones || [],
                familias: familias || []
            });
        };
        fetchCatalogs();
    }, []);

    // Limpiar Filtros
    const handleResetFilters = () => {
        setDateFrom('');
        setDateTo('');
        setCloseDateFrom('');
        setCloseDateTo('');
        setDueDateFrom('');
        setDueDateTo('');
        setSelectedUser('');
        setSelectedCanal('');
        setSelectedEstado('');
        setSelectedFase('');
        setMinAmount('');
        setMaxAmount('');
        setSelectedOrigen('');
        setSelectedSegmento('');
        setSelectedDept('');
        setSelectedCiudad('');
        setSelectedEsPremium('');
        setSelectedCargo('');
        setSelectedEstadoCotizacion('');
        setSelectedTipoActividad('');
        setSelectedClasificacion('');
        setSelectedSubclasificacion('');
        setSelectedEstadoCumplimiento('');
        setSelectedPlanta('');
        setSelectedSopAnio('');
        setSelectedSopMes('');
        setSelectedFamilia('');
        setMinProbabilidad('');
        setSelectedQuincena('');
        setSelectedTipoSop('');
    };

    // Nombres únicos de Fases filtradas por Canal
    const uniqueFaseNombres = useMemo(() => {
        const list = selectedCanal
            ? catalogs.fases.filter(f => f.canal_id === selectedCanal)
            : catalogs.fases;
        return Array.from(new Set(list.map(f => f.nombre))).sort();
    }, [catalogs.fases, selectedCanal]);

    // Ciudades filtradas por Departamento
    const filteredCiudades = useMemo(() => {
        if (!selectedDept) return catalogs.ciudades;
        return catalogs.ciudades.filter(c => c.departamento_id === Number(selectedDept));
    }, [catalogs.ciudades, selectedDept]);

    // Subclasificaciones de Actividad filtradas por Clasificación
    const filteredSubclasificaciones = useMemo(() => {
        if (!selectedClasificacion) return catalogs.subclasificaciones;
        return catalogs.subclasificaciones.filter(s => s.clasificacion_id === Number(selectedClasificacion));
    }, [catalogs.subclasificaciones, selectedClasificacion]);

    // Opciones para SearchableSelect
    const asesorOptions = useMemo(() => [
        { label: 'Todos los asesores', value: '' },
        ...(users?.map(u => ({ label: u.full_name || u.email || 'Sin nombre', value: u.id })) || [])
    ], [users]);

    const canalOptions = useMemo(() => [
        { label: 'Todos los canales', value: '' },
        ...catalogs.canales.map(c => ({ label: c.nombre, value: c.id }))
    ], [catalogs.canales]);

    const estadoOppOptions = useMemo(() => [
        { label: 'Todos', value: '' },
        ...RESULTADOS_OPORTUNIDAD
    ], []);

    const faseOptions = useMemo(() => [
        { label: 'Todas las fases', value: '' },
        ...uniqueFaseNombres.map(n => ({ label: n, value: n }))
    ], [uniqueFaseNombres]);

    const segmentoOptions = useMemo(() => [
        { label: 'Todos los segmentos', value: '' },
        ...catalogs.segmentos.map(s => ({ label: s.nombre, value: String(s.id) }))
    ], [catalogs.segmentos]);

    const deptOptions = useMemo(() => [
        { label: 'Todos los departamentos', value: '' },
        ...catalogs.depts.map(d => ({ label: d.nombre, value: String(d.id) }))
    ], [catalogs.depts]);

    const ciudadOptions = useMemo(() => [
        { label: 'Todas las ciudades', value: '' },
        ...filteredCiudades.map(c => ({ label: c.nombre, value: String(c.id) }))
    ], [filteredCiudades]);

    const premiumOptions = useMemo(() => [
        { label: 'Todos los clientes', value: '' },
        { label: 'Solo Clientes Premium (VIP)', value: 'true' },
        { label: 'Solo Clientes Estándar', value: 'false' }
    ], []);

    const estadoCotizacionOptions = useMemo(() => [
        { label: 'Todos los estados', value: '' },
        ...ESTADOS_COTIZACION.map(st => ({ label: st, value: st }))
    ], []);

    const cumplimientoActividadOptions = useMemo(() => [
        { label: 'Todas las actividades', value: '' },
        { label: 'Solo Completadas', value: 'completadas' },
        { label: 'Solo Pendientes / En Progreso', value: 'pendientes' }
    ], []);

    const tipoActividadOptions = useMemo(() => [
        { label: 'Todos los tipos', value: '' },
        ...catalogs.tiposActividad.map(t => ({ label: t.nombre, value: String(t.id) }))
    ], [catalogs.tiposActividad]);

    const clasificacionActividadOptions = useMemo(() => [
        { label: 'Todas las clasificaciones', value: '' },
        ...catalogs.clasificaciones.map(c => ({ label: c.nombre, value: String(c.id) }))
    ], [catalogs.clasificaciones]);

    const subclasificacionActividadOptions = useMemo(() => [
        { label: 'Todas las subclasificaciones', value: '' },
        ...filteredSubclasificaciones.map(s => ({ label: s.nombre, value: String(s.id) }))
    ], [filteredSubclasificaciones]);

    const sopAnioOptions = useMemo(() => [
        { label: 'Todos los años', value: '' },
        { label: '2025', value: '2025' },
        { label: '2026', value: '2026' },
        { label: '2027', value: '2027' }
    ], []);

    const sopMesOptions = useMemo(() => [
        { label: 'Todos los meses', value: '' },
        ...MESES_ES.map(m => ({ label: m, value: m }))
    ], []);

    const sopPlantaOptions = useMemo(() => [
        { label: 'Todas las plantas', value: '' },
        { label: 'PC', value: 'PC' },
        { label: 'ALM', value: 'ALM' },
        { label: 'FVH', value: 'FVH' }
    ], []);

    const sopFamiliaOptions = useMemo(() => [
        { label: 'Todas las familias', value: '' },
        ...catalogs.familias.map(f => ({ label: f, value: f }))
    ], [catalogs.familias]);

    const sopQuincenaOptions = useMemo(() => [
        { label: 'Todas las quincenas', value: '' },
        { label: '1ª Quincena (Días 1-15)', value: '1' },
        { label: '2ª Quincena (Días 16-fin)', value: '2' }
    ], []);

    const sopTipoRegistroOptions = useMemo(() => [
        { label: 'Todos los registros', value: '' },
        { label: 'Solo Pedidos Confirmados', value: 'pedidos' },
        { label: 'Solo Oportunidades Proyectadas', value: 'proyectado' }
    ], []);

    if (isLoadingUser) {
        return (
            <div className="flex h-screen items-center justify-center bg-slate-50">
                <Loader2 className="w-8 h-8 animate-spin text-[#254153]" />
            </div>
        );
    }

    // Handlers
    const handleExport = async (format: 'excel' | 'csv') => {
        setIsExporting(true);
        try {
            const entidadDef = ENTIDADES.find(e => e.id === selectedEntidad);
            if (!entidadDef) throw new Error("Entidad no válida");

            // El administrador puede elegir un asesor. El resto siempre descarga solo lo suyo.
            const scopeUserId = resolveExportScope(isAdmin, selectedUser, user?.id);
            if (!isAdmin && !scopeUserId) {
                alert('No se pudo identificar tu usuario. Vuelve a iniciar sesión.');
                setIsExporting(false);
                return;
            }

            // 1. Cargar Catálogos para Mapeo (Lookups)
            const [
                users,
                { data: segments },
                { data: lossReasons },
                { data: departments },
                { data: cities },
                { data: canales },
                { data: clasificaciones },
                { data: subclasificaciones },
                { data: tiposActividad },
                { data: countries }
            ] = await Promise.all([
                // Catálogo completo (PostgREST corta en 1000). El nombre del asignado
                // sale de aquí, no de una consulta por fila.
                fetchAllInChunks(
                    supabase.from('CRM_Usuarios').select('id, full_name, email').order('id', { ascending: true })
                ),
                supabase.from('CRM_Segmentos').select('id, nombre'),
                supabase.from('CRM_RazonesPerdida').select('id, descripcion'),
                supabase.from('CRM_Departamentos').select('id, nombre'),
                supabase.from('CRM_Ciudades').select('id, nombre'),
                supabase.from('CRM_Canales').select('id, nombre'),
                supabase.from('CRM_Activity_Clasificacion').select('id, nombre'),
                supabase.from('CRM_Activity_Subclasificacion').select('id, nombre'),
                supabase.from('CRM_TiposActividad').select('id, nombre'),
                supabase.from('CRM_Paises').select('id, nombre')
            ]);

            const getJoinedSingle = (rel: any) => Array.isArray(rel) ? rel[0] : rel;

            const userMap = buildUserNameMap(users);

            const segmentMap = new Map<number, string>();
            segments?.forEach(s => segmentMap.set(s.id, s.nombre));

            const lossReasonMap = new Map<number, string>();
            lossReasons?.forEach(l => lossReasonMap.set(l.id, l.descripcion));

            const deptMap = new Map<number, string>();
            departments?.forEach(d => deptMap.set(d.id, d.nombre));

            const cityMap = new Map<number, string>();
            cities?.forEach(c => cityMap.set(c.id, c.nombre));

            const canalMap = new Map<string, string>();
            canales?.forEach(c => canalMap.set(c.id, c.nombre));

            const clasificacionMap = new Map<number, string>();
            clasificaciones?.forEach(c => clasificacionMap.set(c.id, c.nombre));

            const subclasificacionMap = new Map<number, string>();
            subclasificaciones?.forEach(s => subclasificacionMap.set(s.id, s.nombre));

            const tipoActividadMap = new Map<number, string>();
            tiposActividad?.forEach(t => tipoActividadMap.set(t.id, t.nombre));

            const countryMap = new Map<number | string, string>();
            countries?.forEach(c => {
                countryMap.set(c.id, c.nombre);
                countryMap.set(String(c.id), c.nombre);
                if (typeof c.id === 'string' && !isNaN(Number(c.id))) {
                    countryMap.set(Number(c.id), c.nombre);
                }
            });

            // Configuración de columnas y joins por entidad
            let selectStr = '*';
            let columns: ExportColumn<any>[] = [];
            let flattenFn = (item: any) => item;

            if (selectedEntidad === 'sop') {
                const { data: dbProducts, error: prodErr } = await supabase
                    .from('CRM_ListaDePrecios')
                    .select('id, numero_articulo, descripcion, planta, familia');
                if (prodErr) throw prodErr;

                const prodMap = new Map<string, { sku: string, descripcion: string, planta: string, familia: string }>();
                dbProducts?.forEach(p => prodMap.set(p.id, {
                    sku: p.numero_articulo || '-',
                    descripcion: p.descripcion || '-',
                    planta: p.planta || '-',
                    familia: p.familia || '-'
                }));

                let oppQuery = supabase
                    .from('CRM_Oportunidades')
                    .select(`
                        id,
                        nombre,
                        amount,
                        probabilidad,
                        probability,
                        fecha_cierre_estimada,
                        fecha_entrega,
                        created_at,
                        owner_user_id,
                        account_id,
                        fase_id,
                        cuenta:CRM_Cuentas(nombre, canal_id, subclasificacion_id),
                        fase:CRM_FasesOportunidad(nombre, canal_id)
                    `)
                    .eq('is_deleted', false);

                if (scopeUserId) oppQuery = oppQuery.eq('owner_user_id', scopeUserId);
                if (dateFrom) {
                    const startISO = toBogotaStartOfDayISO(dateFrom);
                    if (startISO) oppQuery = oppQuery.gte('created_at', startISO);
                }
                if (dateTo) {
                    const endISO = toBogotaEndOfDayISO(dateTo);
                    if (endISO) oppQuery = oppQuery.lte('created_at', endISO);
                }
                if (closeDateFrom) oppQuery = oppQuery.gte('fecha_cierre_estimada', closeDateFrom);
                if (closeDateTo) oppQuery = oppQuery.lte('fecha_cierre_estimada', closeDateTo);

                oppQuery = oppQuery.order('created_at', { ascending: false }).order('id', { ascending: false });
                const opps = await fetchAllInChunks(oppQuery, 1000, (total) => {
                    setExportProgress(`Cargando oportunidades (${total.toLocaleString()})...`);
                });



                if (!opps || opps.length === 0) {
                    alert("No se encontraron oportunidades con los filtros seleccionados.");
                    setIsExporting(false);
                    return;
                }

                const oppIdsSet = new Set(opps.map(o => o.id));

                let validPeds: any[] = [];
                if (selectedTipoSop !== 'proyectado') {
                    const { data: peds, error: pedsError } = await supabase
                        .from('CRM_Pedidos')
                        .select(`
                            id,
                            uuid_generado,
                            opportunity_id,
                            cotizacion_id,
                            "EXTRA_Fecha de facturación",
                            "EXTRA_Fecha mínima requerida por comercial/cliente",
                            expectedCloseDate,
                            closeDate,
                            estado_pedido,
                            is_deleted,
                            items:CRM_PedidoItems(
                                id,
                                producto_id,
                                cantidad,
                                precio_unitario
                            )
                        `)
                        .eq('is_deleted', false);
                    if (pedsError) throw pedsError;
                    validPeds = (peds || []).filter(p => p.opportunity_id && oppIdsSet.has(p.opportunity_id));
                }

                const oppsWithPedidos = new Set(validPeds.map(p => p.opportunity_id));
                const oppsWithoutPedidosIds = Array.from(oppIdsSet).filter(id => !oppsWithPedidos.has(id));

                let quotesData: any[] = [];
                if (selectedTipoSop !== 'pedidos' && oppsWithoutPedidosIds.length > 0) {
                    const { data: qts, error: qtsError } = await supabase
                        .from('CRM_Cotizaciones')
                        .select(`
                            id,
                            opportunity_id,
                            status,
                            items:CRM_CotizacionItems(
                                id,
                                producto_id,
                                cantidad,
                                precio_unitario
                            )
                        `);
                    if (qtsError) throw qtsError;
                    const oppsWithoutPedidosSet = new Set(oppsWithoutPedidosIds);
                    quotesData = (qts || []).filter(q => q.opportunity_id && oppsWithoutPedidosSet.has(q.opportunity_id));
                }

                const sopRows: SopRow[] = [];

                const getYearAndMonth = (dateStr: string | null | undefined) => {
                    if (!dateStr || dateStr === '-') return { year: new Date().getFullYear(), monthName: 'Sin fecha', day: 1 };
                    if (typeof dateStr === 'string' && dateStr.includes('/')) {
                        const parts = dateStr.split('/');
                        if (parts.length >= 3) {
                            const day = parseInt(parts[0], 10);
                            const monthIdx = parseInt(parts[1], 10) - 1;
                            const year = parseInt(parts[2], 10);
                            if (!isNaN(year) && !isNaN(monthIdx) && !isNaN(day)) {
                                return { year: year < 100 ? 2000 + year : year, monthName: MESES_ES[monthIdx] || 'Sin fecha', day };
                            }
                        }
                    }
                    if (typeof dateStr === 'string' && dateStr.includes('-')) {
                        const parts = dateStr.split('T')[0].split('-');
                        if (parts.length >= 3) {
                            const year = parseInt(parts[0], 10);
                            const monthIdx = parseInt(parts[1], 10) - 1;
                            const day = parseInt(parts[2], 10);
                            if (!isNaN(year) && !isNaN(monthIdx) && !isNaN(day)) {
                                return { year, monthName: MESES_ES[monthIdx] || 'Sin fecha', day };
                            }
                        }
                    }
                    const date = new Date(dateStr);
                    if (!isNaN(date.getTime())) {
                        return { year: date.getFullYear(), monthName: MESES_ES[date.getMonth()] || 'Sin fecha', day: date.getDate() };
                    }
                    return { year: new Date().getFullYear(), monthName: 'Sin fecha', day: 1 };
                };

                if (selectedTipoSop !== 'proyectado') {
                    validPeds.forEach(ped => {
                        const opp = opps.find(o => o.id === ped.opportunity_id);
                        if (!opp) return;

                        const cuentaObj = getJoinedSingle(opp.cuenta);
                        const faseObj = getJoinedSingle(opp.fase);

                        const canalId = cuentaObj?.canal_id;
                        const subcanalId = cuentaObj?.subclasificacion_id;

                        if (selectedCanal && canalId !== selectedCanal) return;
                        if (selectedEstado && getPhaseOutcomeByName(faseObj?.nombre) !== selectedEstado) return;

                        const fechaFact = (ped as any)['EXTRA_Fecha de facturación'] || ped.closeDate || ped.expectedCloseDate;
                        const fechaEntr = (ped as any)['EXTRA_Fecha mínima requerida por comercial/cliente'] || ped.expectedCloseDate || ped.closeDate;

                        const dtComercial = getYearAndMonth(fechaFact || fechaEntr);
                        const dtPlanta = getYearAndMonth(fechaEntr || fechaFact);

                        const anioFact = dtComercial.year;
                        const mesComercial = dtComercial.monthName;
                        const mesPlanta = dtPlanta.monthName;
                        const quincena = dtComercial.day <= 15 ? 1 : 2;

                        if (selectedSopAnio && String(anioFact) !== selectedSopAnio) return;
                        if (selectedSopMes && mesComercial !== selectedSopMes) return;
                        if (selectedQuincena && String(quincena) !== selectedQuincena) return;

                        ped.items?.forEach((item: any) => {
                            const prod = prodMap.get(item.producto_id) || { sku: '-', descripcion: 'Producto no especificado', planta: '-', familia: '-' };

                            if (selectedPlanta && prod.planta !== selectedPlanta) return;
                            if (selectedFamilia && prod.familia !== selectedFamilia) return;

                            sopRows.push({
                                anio_fact: anioFact,
                                mes_planta: mesPlanta,
                                mes_comercial: mesComercial,
                                estado: 'Pedido (' + (ped.estado_pedido || 'Planeado') + ')',
                                asesor: userMap.get(opp.owner_user_id) || '-',
                                grupo_cliente: canalMap.get(canalId) || '-',
                                subgrupo_cliente: subclasificacionMap.get(subcanalId) || '-',
                                cliente: cuentaObj?.nombre || '-',
                                codigo_articulo: prod.sku,
                                descripcion_articulo: prod.descripcion,
                                planta: prod.planta,
                                familia: prod.familia,
                                valor_unit: Number(item.precio_unitario || 0),
                                cantidad_total: Number(item.cantidad || 0),
                                valor_total: Number(item.precio_unitario || 0) * Number(item.cantidad || 0),
                                probabilidad: 100,
                                quincena: quincena
                            });
                        });
                    });
                }

                if (selectedTipoSop !== 'pedidos') {
                    oppsWithoutPedidosIds.forEach(oppId => {
                        const opp = opps.find(o => o.id === oppId);
                        if (!opp) return;

                        const cuentaObj = getJoinedSingle(opp.cuenta);
                        const faseObj = getJoinedSingle(opp.fase);

                        const canalId = cuentaObj?.canal_id;
                        const subcanalId = cuentaObj?.subclasificacion_id;
                        const oppProb = Number(opp.probabilidad || opp.probability || 0);

                        if (selectedCanal && canalId !== selectedCanal) return;
                        if (selectedEstado && getPhaseOutcomeByName(faseObj?.nombre) !== selectedEstado) return;
                        if (minProbabilidad && oppProb < Number(minProbabilidad)) return;

                        const quote = quotesData.find(q => q.opportunity_id === oppId && q.status === 'WINNER')
                            || quotesData.find(q => q.opportunity_id === oppId);

                        if (!quote || !quote.items || quote.items.length === 0) return;

                        // Mes planta y mes comercial salen solo de la fecha de entrega de la oportunidad.
                        // Si no hay fecha_entrega, año/mes/quincena se muestran como "Sin fecha"
                        // (ya no se usa fecha_cierre_estimada como respaldo).
                        const fechaOpp = opp.fecha_entrega;
                        const dtComercial = getYearAndMonth(fechaOpp);
                        const dtPlanta = getYearAndMonth(fechaOpp);
                        const sinFechaEntrega = !fechaOpp || fechaOpp === '-' || dtComercial.monthName === 'Sin fecha';

                        const anioFact = sinFechaEntrega ? 'Sin fecha' : dtComercial.year;
                        const mesComercial = sinFechaEntrega ? 'Sin fecha' : dtComercial.monthName;
                        const mesPlanta = sinFechaEntrega ? 'Sin fecha' : dtPlanta.monthName;
                        const quincena = sinFechaEntrega ? 'Sin fecha' : (dtComercial.day <= 15 ? 1 : 2);

                        if (selectedSopAnio && String(anioFact) !== selectedSopAnio) return;
                        if (selectedSopMes && mesComercial !== selectedSopMes) return;
                        if (selectedQuincena && String(quincena) !== selectedQuincena) return;

                        quote.items.forEach((item: any) => {
                            const prod = prodMap.get(item.producto_id) || { sku: '-', descripcion: 'Producto no especificado', planta: '-', familia: '-' };

                            if (selectedPlanta && prod.planta !== selectedPlanta) return;
                            if (selectedFamilia && prod.familia !== selectedFamilia) return;

                            sopRows.push({
                                anio_fact: anioFact,
                                mes_planta: mesPlanta,
                                mes_comercial: mesComercial,
                                estado: faseObj?.nombre ? `Proyectado (${faseObj.nombre})` : 'Proyectado',
                                asesor: userMap.get(opp.owner_user_id) || '-',
                                grupo_cliente: canalMap.get(canalId) || '-',
                                subgrupo_cliente: subclasificacionMap.get(subcanalId) || '-',
                                cliente: cuentaObj?.nombre || '-',
                                codigo_articulo: prod.sku,
                                descripcion_articulo: prod.descripcion,
                                planta: prod.planta,
                                familia: prod.familia,
                                valor_unit: Number(item.precio_unitario || 0),
                                cantidad_total: Number(item.cantidad || 0),
                                valor_total: Number(item.precio_unitario || 0) * Number(item.cantidad || 0),
                                probabilidad: oppProb,
                                quincena: quincena
                            });
                        });
                    });
                }

                if (sopRows.length === 0) {
                    alert("No se encontraron registros de S&OP con los filtros seleccionados.");
                    setIsExporting(false);
                    return;
                }

                // Las filas sin fecha de entrega quedan al final, sin reordenar el resto.
                sopRows.sort((a, b) => {
                    const aSin = a.anio_fact === 'Sin fecha' || a.mes_comercial === 'Sin fecha' ? 1 : 0;
                    const bSin = b.anio_fact === 'Sin fecha' || b.mes_comercial === 'Sin fecha' ? 1 : 0;
                    return aSin - bSin;
                });

                const currentDateTime = new Date().toISOString().replace(/:/g, '-').split('.')[0];
                const fileName = `Informe_SOP_${currentDateTime}`;

                if (format === 'excel') {
                    await downloadSopExcel(sopRows, fileName);
                } else {
                    const columnsSopCsv = [
                        { header: 'Año fact', key: 'anio_fact' },
                        { header: 'Mes Planta', key: 'mes_planta' },
                        { header: 'Mes Comercial', key: 'mes_comercial' },
                        { header: 'Pedido / Proyectado', key: 'estado' },
                        { header: 'Asesor', key: 'asesor' },
                        { header: 'Grupo Cliente', key: 'grupo_cliente' },
                        { header: 'Subgrupo Cliente', key: 'subgrupo_cliente' },
                        { header: 'Cliente', key: 'cliente' },
                        { header: 'Código del Artículo', key: 'codigo_articulo' },
                        { header: 'Descripción del Artículo', key: 'descripcion_articulo' },
                        { header: 'Planta', key: 'planta' },
                        { header: 'Familia', key: 'familia' },
                        { header: 'Valor Unit', key: 'valor_unit' },
                        { header: 'Cantidad Total', key: 'cantidad_total' },
                        { header: 'Valor Total', key: 'valor_total' },
                        { header: '% de Probabilidad', key: 'probabilidad' },
                        { header: 'Quincena', key: 'quincena' }
                    ];
                    downloadCSV(sopRows, columnsSopCsv, fileName);
                }

                setIsExporting(false);
                return;
            }

            selectStr = '*';
            columns = [];
            flattenFn = (item: any) => item;
            let opportunityContactLookups: OpportunityContactLookups = {
                byId: new Map(),
                primaryByAccountId: new Map()
            };

            if (selectedEntidad === 'oportunidades') {
                selectStr = `
                    *,
                    cuenta:CRM_Cuentas(nombre, canal_id, pais_id, email, telefono),
                    fase:CRM_FasesOportunidad(nombre, canal_id),
                    segmento:CRM_Segmentos(nombre),
                    actividades:CRM_Actividades(id, user_id, fecha_inicio, fecha_fin, is_completed, created_at, is_deleted)
                `;
                columns = [
                    { header: 'ID', key: 'id' },
                    { header: 'FECHA CREACIÓN', key: 'created_at', width: 20 },
                    { header: 'NOMBRE OPORTUNIDAD', key: 'nombre', width: 35 },
                    { header: 'CUENTA', key: 'cuenta_nombre', width: 35 },
                    { header: 'CORREO', key: 'correo', width: 32 },
                    { header: 'CELULAR', key: 'celular', width: 20 },
                    { header: 'CATEGORÍAS DE INTERÉS', key: 'categorias_interes', width: 30 },
                    { header: 'PAÍS', key: 'pais_nombre', width: 20 },
                    { header: 'CANAL', key: 'canal_nombre' },
                    { header: 'SEGMENTO', key: 'segmento_nombre', width: 25 },
                    { header: 'VENDEDOR', key: 'vendedor_nombre', width: 25 },
                    { header: 'FASE ACTUAL', key: 'fase_nombre', width: 20 },
                    { header: 'VALOR', key: 'amount', width: 15 },
                    { header: 'MONEDA', key: 'currency_id', width: 10 },
                    { header: 'PROBABILIDAD (%)', key: 'probabilidad', width: 15 },
                    { header: 'FECHA ESTIMADA', key: 'fecha_estimada', width: 18 },
                    // Minutos hábiles hasta salir de Primer contacto (fase inicial) o hasta llegar a ella si nació sin fase. "-" si el historial no da ese momento y no hay ans_vtiger_min.
                    { header: 'MIN. A PRIMER CONTACTO', key: 'min_primer_contacto', width: 24 },
                    { header: 'FECHA ACTIVIDAD', key: 'fecha_actividad', width: 20 },
                    { header: 'ESTADO ACTIVIDAD', key: 'estado_actividad', width: 18 },
                    { header: 'ASIGNADO ACTIVIDAD', key: 'asignado_actividad', width: 25 },
                    { header: 'SETTER', key: 'setter', width: 15 },
                    { header: 'ORIGEN', key: 'origen_oportunidad', width: 20 },
                    { header: 'DEPARTAMENTO', key: 'departamento_nombre', width: 20 },
                    { header: 'CIUDAD', key: 'ciudad_nombre', width: 20 },
                    { header: 'RAZÓN PÉRDIDA', key: 'razon_perdida_label', width: 30 },
                    { header: 'COMENTARIOS PÉRDIDA', key: 'comentarios_perdida', width: 40 },
                    { header: 'CREADO POR', key: 'creador_nombre', width: 25 },
                    // URL de origen del lead (CRM_Oportunidades.url_origen). Vacía si no hay dato.
                    { header: 'URL origen', key: 'url_origen_informe', width: 60 }
                ];
                flattenFn = (item: any) => mapOpportunityReportRow(item, {
                    userMap,
                    segmentMap,
                    lossReasonMap,
                    deptMap,
                    cityMap,
                    canalMap,
                    countryMap,
                    contactLookups: opportunityContactLookups
                });
            } else if (selectedEntidad === 'cuentas') {
                selectStr = '*';
                columns = [
                    { header: 'ID', key: 'id' },
                    { header: 'NIT', key: 'nit' },
                    { header: 'NOMBRE CUENTA', key: 'nombre', width: 40 },
                    { header: 'CANAL', key: 'canal_nombre' },
                    { header: 'TELÉFONO', key: 'telefono' },
                    { header: 'EMAIL', key: 'email', width: 30 },
                    { header: 'CIUDAD', key: 'ciudad_nombre' },
                    { header: 'DEPARTAMENTO', key: 'departamento_nombre', width: 20 },
                    { header: 'ES PREMIUM', key: 'premium_label', width: 15 },
                    { header: 'VENDEDOR ASIGNADO', key: 'vendedor_nombre', width: 25 },
                    { header: 'CREADO EL', key: 'created_at' }
                ];
                flattenFn = (item: any) => ({
                    ...item,
                    nit: item.nit || (item.nit_base ? `${item.nit_base}${item.nit_sufijo ? '-' + item.nit_sufijo : ''}` : '-'),
                    canal_nombre: canalMap.get(item.canal_id) || '-',
                    premium_label: item.es_premium ? 'Sí' : 'No',
                    vendedor_nombre: userMap.get(item.owner_user_id) || '-',
                    departamento_nombre: deptMap.get(item.departamento_id) || '-',
                    ciudad_nombre: cityMap.get(item.ciudad_id) || item.ciudad || '-'
                });
            } else if (selectedEntidad === 'contactos') {
                selectStr = `
                    *,
                    cuenta:CRM_Cuentas(nombre)
                `;
                columns = [
                    { header: 'ID', key: 'id' },
                    { header: 'NOMBRE COMPLETO', key: 'nombre_completo', width: 30 },
                    { header: 'CARGO', key: 'cargo' },
                    { header: 'EMAIL', key: 'email', width: 30 },
                    { header: 'TELÉFONO', key: 'telefono' },
                    { header: 'CUENTA', key: 'cuenta_nombre', width: 30 },
                    { header: 'VENDEDOR', key: 'vendedor_nombre', width: 25 },
                    { header: 'CREADO EL', key: 'created_at' }
                ];
                flattenFn = (item: any) => {
                    const cuentaObj = getJoinedSingle(item.cuenta);
                    return {
                        ...item,
                        nombre_completo: item.nombre || `${item.nombres || ''} ${item.apellidos || ''}`.trim() || '-',
                        cuenta_nombre: cuentaObj?.nombre || '-',
                        vendedor_nombre: userMap.get(item.user_id || item.created_by) || '-'
                    };
                };
            } else if (selectedEntidad === 'cotizaciones') {
                selectStr = `
                    *,
                    oportunidad:CRM_Oportunidades(nombre)
                `;
                columns = [
                    { header: 'CÓDIGO', key: 'codigo' },
                    { header: 'TÍTULO', key: 'titulo', width: 30 },
                    { header: 'OPORTUNIDAD', key: 'oportunidad_nombre', width: 30 },
                    { header: 'SUBTOTAL', key: 'subtotal' },
                    { header: 'TOTAL', key: 'total_final' },
                    { header: 'ESTADO', key: 'estado' },
                    { header: 'VENDEDOR', key: 'vendedor_nombre', width: 25 },
                    { header: 'FECHA COTIZACIÓN', key: 'created_at' }
                ];
                flattenFn = (item: any) => {
                    const oppObj = getJoinedSingle(item.oportunidad);
                    return {
                        ...item,
                        codigo: item.numero_cotizacion || item.codigo || item.id,
                        titulo: item.titulo || oppObj?.nombre || '-',
                        oportunidad_nombre: oppObj?.nombre || '-',
                        subtotal: item.subtotal || item.total_amount || 0,
                        total_final: item.total_amount || item.total_final || 0,
                        estado: item.status || item.estado || '-',
                        vendedor_nombre: userMap.get(item.user_id || item.created_by) || '-'
                    };
                };
            } else if (selectedEntidad === 'actividades') {
                selectStr = `
                    id,
                    asunto,
                    fecha_inicio,
                    fecha_fin,
                    created_at,
                    is_completed,
                    descripcion,
                    user_id,
                    tipo_actividad,
                    tipo_actividad_id,
                    clasificacion_id,
                    subclasificacion_id,
                    account_id,
                    opportunity_id,
                    cuenta:CRM_Cuentas(nombre, canal_id),
                    oportunidad:CRM_Oportunidades(nombre, amount, cuenta:CRM_Cuentas(nombre, canal_id), fase:CRM_FasesOportunidad(canal_id)),
                    usuario:CRM_Usuarios(full_name),
                    clasificacion:CRM_Activity_Clasificacion(nombre),
                    subclasificacion:CRM_Activity_Subclasificacion(nombre),
                    tipo_act_info:CRM_TiposActividad(nombre)
                `;
                columns = [
                    { header: 'ASUNTO', key: 'asunto', width: 35 },
                    { header: 'CANAL DE VENTA', key: 'canal_nombre', width: 25 },
                    { header: 'CLASIFICACIÓN', key: 'clasificacion_nombre', width: 25 },
                    { header: 'SUBCLASIFICACIÓN', key: 'subclasificacion_nombre', width: 25 },
                    { header: 'CUENTA', key: 'cuenta_nombre', width: 35 },
                    { header: 'OPORTUNIDAD', key: 'oportunidad_nombre', width: 35 },
                    { header: 'MONTO OPORTUNIDAD', key: 'oportunidad_monto', width: 20 },
                    { header: 'VENDEDOR', key: 'vendedor_nombre', width: 25 },
                    { header: 'FECHA CREACIÓN', key: 'created_at', width: 20 },
                    { header: 'FECHA VENCIMIENTO', key: 'fecha_fin', width: 20 },
                    { header: 'ESTADO', key: 'estado_nombre', width: 15 },
                    { header: 'TIPO', key: 'tipo_nombre', width: 20 },
                    { header: 'NOTAS', key: 'descripcion', width: 50 }
                ];
                flattenFn = (item: any) => mapActivityReportRow(item, {
                    userMap,
                    clasificacionMap,
                    subclasificacionMap,
                    tipoActividadMap,
                    canalMap
                });
            }

            // Filtro de canal en oportunidades: por el canal de la CUENTA (igual que la app).
            // Se usa join !inner para poder filtrar por cuenta.canal_id en el servidor.
            if (selectedCanal && selectedEntidad === 'oportunidades') {
                selectStr = selectStr.replace('cuenta:CRM_Cuentas(', 'cuenta:CRM_Cuentas!inner(');
            }
            if (scopeUserId && selectedEntidad === 'contactos') {
                selectStr = selectStr.replace('cuenta:CRM_Cuentas(', 'cuenta:CRM_Cuentas!inner(');
            }
            if (scopeUserId && selectedEntidad === 'cotizaciones') {
                selectStr = selectStr.replace('oportunidad:CRM_Oportunidades(', 'oportunidad:CRM_Oportunidades!inner(');
            }

            let query = supabase.from(entidadDef.table).select(selectStr);

            // Borrado lógico de CRM_Oportunidades: el informe de Oportunidades (Excel/CSV y el conteo de descarga) solo incluye filas vivas.
            if (selectedEntidad === 'oportunidades') {
                query = query.eq('is_deleted', false);
            }

            if (dateFrom) {
                const startISO = toBogotaStartOfDayISO(dateFrom);
                if (startISO) query = query.gte('created_at', startISO);
            }
            if (dateTo) {
                const endISO = toBogotaEndOfDayISO(dateTo);
                if (endISO) query = query.lte('created_at', endISO);
            }
            if (selectedEntidad === 'oportunidades' && closeDateFrom) {
                query = query.gte('fecha_cierre_estimada', closeDateFrom);
            }
            if (selectedEntidad === 'oportunidades' && closeDateTo) {
                query = query.lte('fecha_cierre_estimada', closeDateTo);
            }

            if (selectedEntidad === 'actividades') {
                if (dueDateFrom) query = query.gte('fecha_fin', `${dueDateFrom}T00:00:00Z`);
                if (dueDateTo) query = query.lte('fecha_fin', `${dueDateTo}T23:59:59Z`);
            }

            if (scopeUserId) {
                if (selectedEntidad === 'oportunidades' || selectedEntidad === 'cuentas') {
                    query = query.eq('owner_user_id', scopeUserId);
                } else if (selectedEntidad === 'actividades') {
                    query = query.or(`user_id.eq.${scopeUserId},created_by.eq.${scopeUserId}`);
                } else if (selectedEntidad === 'contactos') {
                    query = query.eq('cuenta.owner_user_id', scopeUserId);
                } else if (selectedEntidad === 'cotizaciones') {
                    query = query.eq('oportunidad.owner_user_id', scopeUserId);
                }
            }

            if (selectedCanal) {
                if (selectedEntidad === 'cuentas') {
                    query = query.eq('canal_id', selectedCanal);
                } else if (selectedEntidad === 'oportunidades') {
                    query = query.eq('cuenta.canal_id', selectedCanal);
                }
            }

            if (selectedEstado && selectedEntidad === 'oportunidades') {
                // Resultado por FASE: ganada / perdida = fases "Cerrada ...", abierta = el resto o sin fase.
                const { won, lost, closed } = splitPhaseIdsByOutcome(catalogs.fases);
                if (selectedEstado === 'won') query = query.in('fase_id', won.length ? won : [-1]);
                else if (selectedEstado === 'lost') query = query.in('fase_id', lost.length ? lost : [-1]);
                else if (selectedEstado === 'open' && closed.length) query = query.or(`fase_id.is.null,fase_id.not.in.(${closed.join(',')})`);
            }

            if (selectedFase && selectedEntidad === 'oportunidades') {
                let matchingFases = catalogs.fases.filter(f => f.nombre === selectedFase);
                if (selectedCanal) {
                    matchingFases = matchingFases.filter(f => f.canal_id === selectedCanal);
                }
                const faseIds = matchingFases.map(f => f.id);
                if (faseIds.length > 0) {
                    query = query.in('fase_id', faseIds);
                }
            }

            if (selectedSegmento && selectedEntidad === 'oportunidades') {
                query = query.eq('segmento_id', Number(selectedSegmento));
            }

            if (selectedOrigen && selectedEntidad === 'oportunidades') {
                query = query.ilike('origen_oportunidad', `%${selectedOrigen.trim()}%`);
            }

            if (selectedEntidad === 'oportunidades') {
                if (minAmount) query = query.gte('amount', Number(minAmount));
                if (maxAmount) query = query.lte('amount', Number(maxAmount));
            }

            if (selectedEntidad === 'cotizaciones') {
                if (minAmount) query = query.gte('total_amount', Number(minAmount));
                if (maxAmount) query = query.lte('total_amount', Number(maxAmount));
                if (selectedEstadoCotizacion) query = query.eq('status', selectedEstadoCotizacion);
            }

            if (selectedEntidad === 'oportunidades' || selectedEntidad === 'cuentas') {
                if (selectedDept) query = query.eq('departamento_id', Number(selectedDept));
                if (selectedCiudad) query = query.eq('ciudad_id', Number(selectedCiudad));
            }

            if (selectedEntidad === 'cuentas' && selectedEsPremium !== '') {
                query = query.eq('es_premium', selectedEsPremium === 'true');
            }

            if (selectedEntidad === 'contactos' && selectedCargo) {
                query = query.ilike('cargo', `%${selectedCargo.trim()}%`);
            }

            if (selectedEntidad === 'actividades') {
                if (selectedTipoActividad) query = query.eq('tipo_actividad_id', Number(selectedTipoActividad));
                if (selectedClasificacion) query = query.eq('clasificacion_id', Number(selectedClasificacion));
                if (selectedSubclasificacion) query = query.eq('subclasificacion_id', Number(selectedSubclasificacion));
                if (selectedEstadoCumplimiento === 'completadas') query = query.eq('is_completed', true);
                if (selectedEstadoCumplimiento === 'pendientes') query = query.eq('is_completed', false);
            }

            query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
            const data = await fetchAllInChunks(query, 1000, (total) => {
                setExportProgress(`Descargando registros (${total.toLocaleString()})...`);
            });



            if (!data || data.length === 0) {
                alert("No se encontraron registros con los filtros seleccionados.");
                setIsExporting(false);
                return;
            }

            let exportRows = data;
            if (selectedEntidad === 'oportunidades') {
                // Correo/celular: contactos de contactos_ids en lotes; si no hay, el principal
                // de la cuenta. La cuenta ya trae email y telefono en el join. Misma sesión/RLS.
                setExportProgress('Cargando correos y celulares...');
                opportunityContactLookups = await loadOpportunityContactLookups(data, {
                    fetchContactsByIds: async (ids) => {
                        const { data: rows, error } = await supabase
                            .from('CRM_Contactos')
                            .select('id, account_id, email, telefono, es_principal, is_deleted')
                            .in('id', ids);
                        if (error) throw error;
                        return rows || [];
                    },
                    fetchPrimaryContactsByAccountIds: async (accountIds) => {
                        const { data: rows, error } = await supabase
                            .from('CRM_Contactos')
                            .select('id, account_id, email, telefono, es_principal, is_deleted')
                            .in('account_id', accountIds)
                            .eq('es_principal', true)
                            .eq('is_deleted', false);
                        if (error) throw error;
                        return rows || [];
                    }
                });

                // Los asignados pueden ser otros asesores, no solo el usuario de la sesión.
                // Se piden en lotes por id; el mapa ya trae el catálogo paginado.
                await hydrateUserNameMap(userMap, collectActivityAssigneeIds(data), async (ids) => {
                    const { data: rows, error } = await supabase
                        .from('CRM_Usuarios')
                        .select('id, full_name, email')
                        .in('id', ids);
                    if (error) throw error;
                    return rows || [];
                });

                const phases = await fetchAllInChunks(
                    supabase.from('CRM_FasesOportunidad').select('id, nombre, orden, canal_id').order('id', { ascending: true })
                );
                const history = await fetchPhaseChangeHistory(
                    data.map((row: { id?: string }) => String(row.id || '')),
                    async (ids, from, to) => {
                        const { data: rows, error } = await supabase
                            .from('CRM_HistorialModificaciones')
                            .select('id, entity_id, old_value, new_value, changed_at')
                            .eq('entity_type', 'OPORTUNIDAD')
                            .eq('field_name', 'fase_id')
                            .in('entity_id', ids)
                            .order('changed_at', { ascending: true })
                            .order('id', { ascending: true })
                            .range(from, to);
                        if (error) throw error;
                        return rows || [];
                    }
                );
                exportRows = attachPrimerContactoMinutes(data, history, phases);
            }

            const flattenedData = exportRows.map(flattenFn);

            if (columns.length === 0) {
                const headerKeys = Object.keys(flattenedData[0]);
                columns = headerKeys.map(key => ({
                    header: key.toUpperCase().replace(/_/g, ' '),
                    key: key,
                    width: 25
                }));
            }

            const currentDateTime = new Date().toISOString().replace(/:/g, '-').split('.')[0];
            const fileName = `Informe_${entidadDef.label}_${currentDateTime}`;

            if (format === 'excel') {
                await downloadExcel(flattenedData, columns, fileName, entidadDef.label);
            } else {
                downloadCSV(flattenedData, columns, fileName);
            }

        } catch (error: any) {
            console.error("Export Error:", error);
            const detailMsg = error?.message || error?.details || error?.hint || (typeof error === 'string' ? error : JSON.stringify(error));
            alert(`Ocurrió un error al exportar: ${detailMsg || 'Desconocido'}`);
        } finally {
            setIsExporting(false);
            setExportProgress('');
        }
    };

    return (
        <div className="flex-1 w-full bg-slate-50 min-h-screen pb-safe">
            <header className="bg-white border-b border-slate-200/60 sticky top-0 z-30 shadow-[0_1px_8px_rgba(0,0,0,0.02)]">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-linear-to-br from-blue-500/20 to-blue-600/10 flex items-center justify-center">
                            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold text-slate-800 tracking-tight leading-tight">Informes y Exportaciones</h1>
                            <p className="text-sm text-slate-500 font-medium mt-0.5">
                                {isAdmin
                                    ? 'Exportaciones generales (administradores) y tu informe personal'
                                    : 'Cada informe incluye únicamente tu información'}
                            </p>
                        </div>
                    </div>
                </div>
            </header>

            <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
                <MiInformeCard compact />

                {/* Entidad Selection Grid */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {ENTIDADES.map(ent => (
                        <button
                            key={ent.id}
                            onClick={() => setSelectedEntidad(ent.id)}
                            className={cn(
                                "relative flex flex-col items-center justify-center p-6 rounded-2xl border-2 transition-all duration-200 gap-3 group text-left",
                                selectedEntidad === ent.id
                                    ? "bg-blue-50 border-blue-500/50 shadow-md shadow-blue-500/10"
                                    : "bg-white border-transparent shadow-sm hover:shadow-md hover:border-slate-200"
                            )}
                        >
                            <div className={cn(
                                "w-12 h-12 rounded-full flex items-center justify-center transition-colors",
                                selectedEntidad === ent.id ? "bg-blue-600 text-white shadow-inner" : "bg-slate-100 text-slate-600 group-hover:bg-slate-200"
                            )}>
                                <ent.icon className="w-6 h-6" />
                            </div>
                            <span className={cn(
                                "font-semibold text-sm",
                                selectedEntidad === ent.id ? "text-blue-900" : "text-slate-700"
                            )}>
                                {ent.label}
                            </span>
                            {selectedEntidad === ent.id && (
                                <div className="absolute top-2 right-2 w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                            )}
                        </button>
                    ))}
                </div>

                {/* Filtros Card */}
                <Card className="border-0 shadow-xl shadow-slate-200/40 rounded-2xl overflow-hidden ring-1 ring-slate-200">
                    <CardHeader className="bg-white border-b border-slate-100 px-6 py-5 flex flex-row items-center justify-between">
                        <div className="flex items-center gap-2 text-[#254153]">
                            <Filter className="w-5 h-5" />
                            <CardTitle className="text-lg">Filtros del Informe: <span className="text-blue-600 ml-1">{ENTIDADES.find(e => e.id === selectedEntidad)?.label}</span></CardTitle>
                        </div>
                        <button
                            onClick={handleResetFilters}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 rounded-lg transition-all"
                        >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Limpiar Filtros
                        </button>
                    </CardHeader>

                    <CardContent className="p-6 bg-white grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">

                        {/* Rango de Fechas (Creación) */}
                        <div className="space-y-3 col-span-1 lg:col-span-2">
                            <label className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                <CalendarIcon className="w-4 h-4 text-slate-400" />
                                Fecha de creación
                            </label>
                            <div className="grid grid-cols-2 gap-3">
                                <div className="relative">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-medium">Desde</span>
                                    <input
                                        type="date"
                                        value={dateFrom}
                                        onChange={e => setDateFrom(e.target.value)}
                                        className="w-full pl-12 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white transition-all text-sm"
                                    />
                                </div>
                                <div className="relative">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-medium">Hasta</span>
                                    <input
                                        type="date"
                                        value={dateTo}
                                        onChange={e => setDateTo(e.target.value)}
                                        className="w-full pl-12 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white transition-all text-sm"
                                    />
                                </div>
                            </div>
                        </div>

                        {(selectedEntidad === 'oportunidades' || selectedEntidad === 'sop') && (
                            <div className="space-y-3 col-span-1 lg:col-span-2">
                                <label className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                    <CalendarIcon className="w-4 h-4 text-slate-400" />
                                    Fecha de cierre
                                </label>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-medium">Desde</span>
                                        <input
                                            type="date"
                                            value={closeDateFrom}
                                            onChange={e => setCloseDateFrom(e.target.value)}
                                            className="w-full pl-12 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white transition-all text-sm"
                                        />
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-medium">Hasta</span>
                                        <input
                                            type="date"
                                            value={closeDateTo}
                                            onChange={e => setCloseDateTo(e.target.value)}
                                            className="w-full pl-12 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white transition-all text-sm"
                                        />
                                    </div>
                                </div>
                                <p className="text-[11px] text-slate-400">Usa la fecha estimada de cierre. El día «hasta» queda incluido.</p>
                            </div>
                        )}

                        {/* Rango de Fechas (Vencimiento) - Solo para Actividades */}
                        {selectedEntidad === 'actividades' && (
                            <div className="space-y-3 col-span-1 lg:col-span-2">
                                <label className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                    <CalendarIcon className="w-4 h-4 text-amber-500" />
                                    Rango de Fechas (Vencimiento)
                                </label>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-medium">Desde</span>
                                        <input
                                            type="date"
                                            value={dueDateFrom}
                                            onChange={e => setDueDateFrom(e.target.value)}
                                            className="w-full pl-12 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-amber-500 focus:border-amber-500 focus:bg-white transition-all text-sm"
                                        />
                                    </div>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 font-medium">Hasta</span>
                                        <input
                                            type="date"
                                            value={dueDateTo}
                                            onChange={e => setDueDateTo(e.target.value)}
                                            className="w-full pl-12 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-amber-500 focus:border-amber-500 focus:bg-white transition-all text-sm"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Asesor Comercial: el administrador elige; el asesor queda fijo en su propia información */}
                        {isAdmin ? (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Asesor Comercial</label>
                                <SearchableSelect
                                    options={asesorOptions}
                                    value={selectedUser}
                                    onChange={setSelectedUser}
                                    placeholder="Todos los asesores"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        ) : (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Asesor Comercial</label>
                                <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-700 flex items-center justify-between">
                                    <span className="font-medium truncate">{user?.full_name || user?.email || 'Mi usuario'}</span>
                                    <span className="text-xs bg-blue-100 text-blue-700 font-semibold px-2 py-0.5 rounded-full shrink-0 ml-2">Solo tu información</span>
                                </div>
                            </div>
                        )}

                        {/* Canal */}
                        {(selectedEntidad === 'oportunidades' || selectedEntidad === 'cuentas' || selectedEntidad === 'sop') && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Canal de Venta</label>
                                <SearchableSelect
                                    options={canalOptions}
                                    value={selectedCanal}
                                    onChange={setSelectedCanal}
                                    placeholder="Todos los canales"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        )}

                        {/* Resultado de la oportunidad (por fase) */}
                        {(selectedEntidad === 'oportunidades' || selectedEntidad === 'sop') && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Resultado (por fase)</label>
                                <SearchableSelect
                                    options={estadoOppOptions}
                                    value={selectedEstado}
                                    onChange={setSelectedEstado}
                                    placeholder="Todos"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        )}

                        {/* Fase de Oportunidad */}
                        {selectedEntidad === 'oportunidades' && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Fase de Oportunidad</label>
                                <SearchableSelect
                                    options={faseOptions}
                                    value={selectedFase}
                                    onChange={setSelectedFase}
                                    placeholder="Todas las fases"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        )}

                        {/* Segmento */}
                        {selectedEntidad === 'oportunidades' && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Segmento de Mercado</label>
                                <SearchableSelect
                                    options={segmentoOptions}
                                    value={selectedSegmento}
                                    onChange={setSelectedSegmento}
                                    placeholder="Todos los segmentos"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        )}

                        {/* Origen de Oportunidad */}
                        {selectedEntidad === 'oportunidades' && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Origen de Oportunidad</label>
                                <input
                                    type="text"
                                    placeholder="Ej. Web, Feria, Referido"
                                    value={selectedOrigen}
                                    onChange={e => setSelectedOrigen(e.target.value)}
                                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all text-sm"
                                />
                            </div>
                        )}

                        {/* Montos Min y Max (Oportunidades & Cotizaciones) */}
                        {(selectedEntidad === 'oportunidades' || selectedEntidad === 'cotizaciones') && (
                            <div className="space-y-3 col-span-1 lg:col-span-2">
                                <label className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                    <DollarSign className="w-4 h-4 text-emerald-600" />
                                    Rango de Valor ($)
                                </label>
                                <div className="grid grid-cols-2 gap-3">
                                    <input
                                        type="number"
                                        placeholder="Monto Mínimo"
                                        value={minAmount}
                                        onChange={e => setMinAmount(e.target.value)}
                                        className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all text-sm"
                                    />
                                    <input
                                        type="number"
                                        placeholder="Monto Máximo"
                                        value={maxAmount}
                                        onChange={e => setMaxAmount(e.target.value)}
                                        className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all text-sm"
                                    />
                                </div>
                            </div>
                        )}

                        {/* Ubicación (Departamento y Ciudad) */}
                        {(selectedEntidad === 'oportunidades' || selectedEntidad === 'cuentas') && (
                            <>
                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                                        <MapPin className="w-4 h-4 text-slate-400" />
                                        Departamento
                                    </label>
                                    <SearchableSelect
                                        options={deptOptions}
                                        value={selectedDept}
                                        onChange={val => { setSelectedDept(val); setSelectedCiudad(''); }}
                                        placeholder="Todos los departamentos"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Ciudad</label>
                                    <SearchableSelect
                                        options={ciudadOptions}
                                        value={selectedCiudad}
                                        onChange={setSelectedCiudad}
                                        placeholder="Todas las ciudades"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>
                            </>
                        )}

                        {/* Cuentas - Es Premium */}
                        {selectedEntidad === 'cuentas' && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Tipo de Cliente (Premium)</label>
                                <SearchableSelect
                                    options={premiumOptions}
                                    value={selectedEsPremium}
                                    onChange={setSelectedEsPremium}
                                    placeholder="Todos los clientes"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        )}

                        {/* Contactos - Cargo */}
                        {selectedEntidad === 'contactos' && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Cargo / Rol de Decisión</label>
                                <input
                                    type="text"
                                    placeholder="Ej. Gerente, Director de Obra, Comprador"
                                    value={selectedCargo}
                                    onChange={e => setSelectedCargo(e.target.value)}
                                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all text-sm"
                                />
                            </div>
                        )}

                        {/* Cotizaciones - Estado */}
                        {selectedEntidad === 'cotizaciones' && (
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-slate-700">Estado de Cotización</label>
                                <SearchableSelect
                                    options={estadoCotizacionOptions}
                                    value={selectedEstadoCotizacion}
                                    onChange={setSelectedEstadoCotizacion}
                                    placeholder="Todos los estados"
                                    triggerClassName={SELECT_TRIGGER_CLASS}
                                />
                            </div>
                        )}

                        {/* Actividades - Tipo, Clasificación, Subclasificación, Estado Cumplimiento */}
                        {selectedEntidad === 'actividades' && (
                            <>
                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Estado de Cumplimiento</label>
                                    <SearchableSelect
                                        options={cumplimientoActividadOptions}
                                        value={selectedEstadoCumplimiento}
                                        onChange={setSelectedEstadoCumplimiento}
                                        placeholder="Todas las actividades"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Tipo de Actividad</label>
                                    <SearchableSelect
                                        options={tipoActividadOptions}
                                        value={selectedTipoActividad}
                                        onChange={setSelectedTipoActividad}
                                        placeholder="Todos los tipos"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Clasificación</label>
                                    <SearchableSelect
                                        options={clasificacionActividadOptions}
                                        value={selectedClasificacion}
                                        onChange={val => { setSelectedClasificacion(val); setSelectedSubclasificacion(''); }}
                                        placeholder="Todas las clasificaciones"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Subclasificación</label>
                                    <SearchableSelect
                                        options={subclasificacionActividadOptions}
                                        value={selectedSubclasificacion}
                                        onChange={setSelectedSubclasificacion}
                                        placeholder="Todas las subclasificaciones"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>
                            </>
                        )}

                        {/* Proyección S&OP */}
                        {selectedEntidad === 'sop' && (
                            <>
                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Año Facturación (S&OP)</label>
                                    <SearchableSelect
                                        options={sopAnioOptions}
                                        value={selectedSopAnio}
                                        onChange={setSelectedSopAnio}
                                        placeholder="Todos los años"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Mes Comercial (S&OP)</label>
                                    <SearchableSelect
                                        options={sopMesOptions}
                                        value={selectedSopMes}
                                        onChange={setSelectedSopMes}
                                        placeholder="Todos los meses"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Planta</label>
                                    <SearchableSelect
                                        options={sopPlantaOptions}
                                        value={selectedPlanta}
                                        onChange={setSelectedPlanta}
                                        placeholder="Todas las plantas"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Familia de Producto</label>
                                    <SearchableSelect
                                        options={sopFamiliaOptions}
                                        value={selectedFamilia}
                                        onChange={setSelectedFamilia}
                                        placeholder="Todas las familias"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Probabilidad Mínima (%)</label>
                                    <input
                                        type="number"
                                        placeholder="Ej. 70"
                                        value={minProbabilidad}
                                        onChange={e => setMinProbabilidad(e.target.value)}
                                        className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all text-sm"
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Quincena</label>
                                    <SearchableSelect
                                        options={sopQuincenaOptions}
                                        value={selectedQuincena}
                                        onChange={setSelectedQuincena}
                                        placeholder="Todas las quincenas"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <label className="text-sm font-semibold text-slate-700">Tipo de Registro</label>
                                    <SearchableSelect
                                        options={sopTipoRegistroOptions}
                                        value={selectedTipoSop}
                                        onChange={setSelectedTipoSop}
                                        placeholder="Todos los registros"
                                        triggerClassName={SELECT_TRIGGER_CLASS}
                                    />
                                </div>
                            </>
                        )}

                    </CardContent>

                    {/* Botones de acción inferior */}
                    <div className="bg-slate-50/80 px-6 py-5 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                        <div className="text-sm font-medium text-slate-600">
                            {isExporting && exportProgress && (
                                <span className="flex items-center gap-2 text-blue-600 font-semibold animate-pulse">
                                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                                    {exportProgress}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                        <button
                            onClick={() => handleExport('csv')}
                            disabled={isExporting}
                            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-all shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-50"
                        >
                            Descargar CSV
                        </button>
                        <button
                            onClick={() => handleExport('excel')}
                            disabled={isExporting}
                            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-[#254153] text-white hover:bg-[#1a2f3d] transition-all shadow-md focus:outline-none focus:ring-2 focus:ring-[#254153] focus:ring-offset-2 disabled:opacity-50"
                        >
                            {isExporting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                            {isExporting ? 'Generando...' : 'Descargar Excel'}
                        </button>
                        </div>
                    </div>
                </Card>

            </main>
        </div>
    );
}
