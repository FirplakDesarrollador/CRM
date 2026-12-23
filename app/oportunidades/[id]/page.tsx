"use client";

import { useOpportunities, useQuotes, useQuoteItems } from "@/lib/hooks/useOpportunities";
import { DetailHeader } from "@/components/ui/DetailHeader";
import { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { FileText, Plus, AlertCircle, Check, Trash2, Loader2, Truck, Package, Building, ChevronRight, ChevronDown, TrendingUp, User, Users, Copy, Tag, MessageSquare } from "lucide-react";
import { ExpandableTextarea } from "@/components/ui/ExpandableTextarea";
import Link from "next/link";
import { cn, formatNumberCO, formatOpportunityAmount } from "@/lib/utils";
import { db, LocalCuenta } from "@/lib/db";
import { ProbabilityDonut } from "@/components/ui/ProbabilityDonut";
import { hydrateActivityCatalogsFromSupabase, hydrateOpportunityDetailFromSupabase, refreshLossReasonsFromSupabase } from "@/lib/supabaseDirect";
import { filterLossReasonsForChannel, lossReasonOptionLabel, selectLossReasonsForPicker, type LossReasonCatalogItem } from "@/lib/lossReasonCatalog";
import { useLiveQuery } from "dexie-react-hooks";
import { formatColombiaDate, formatColombiaDateTime, isDateOverdue, toInputDate } from "@/lib/date-utils";
import {
    Calendar as CalendarIcon,
    CheckCircle2,
    Circle,
    Clock,
    ListTodo,
} from "lucide-react";
import { useActivities, LocalActivity } from "@/lib/hooks/useActivities";
import { activitiesVisibleToViewer, canViewAllAccountsContactsOpportunities } from "@/lib/sellerVisibility";
import { isTiendaUser } from "@/lib/tiendaVisibility";
import { hydrateOpportunityActivities } from "@/lib/serverHydration";
import { CreateActivityModal } from "@/components/activities/CreateActivityModal";
import { useActivityFollowUp } from "@/components/activities/ActivityFollowUp";
import { supabase } from "@/lib/supabase";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { resolveActiveQuote } from "@/lib/opportunityQuoteSync";
import { getPriceClarification } from "@/lib/salesChannels";
import { handleEntityLinkClick } from "@/lib/utils/navigation";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { LossReasonModal } from "@/components/oportunidades/LossReasonModal";
import { CollaboratorsTab } from "@/components/oportunidades/CollaboratorsTab";
import { AssignedTab } from "@/components/oportunidades/AssignedTab";
import { DollarSign } from "lucide-react";
import { useSyncStore } from "@/lib/stores/useSyncStore";
import { useOpportunityOrigins } from "@/lib/hooks/useOpportunityOrigins";
import { MultiSelect } from "@/components/ui/MultiSelect";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { OPPORTUNITY_CATEGORIES, parseOpportunityCategories, formatOpportunityCategories } from "@/lib/opportunityCategories";
import { isB2COpportunity, userHasB2CAccess } from "@/lib/b2c";
import { StoreReassignCard } from "@/components/oportunidades/StoreReassignCard";
import type { StoreReassignChanges } from "@/lib/storeReassign";
import { AccountModal } from "@/components/cuentas/AccountModal";
import { AccountNivelBadge } from "@/components/cuentas/AccountNivelBadge";
import { EntityAuditHistoryTab } from "@/components/shared/EntityAuditHistoryTab";
import { History } from "lucide-react";
import { getPhaseOutcomeByName, ESTADO_ID_ABIERTA, ESTADO_ID_GANADA, ESTADO_ID_PERDIDA } from "@/lib/opportunityPhase";
import { phaseLabelForId, resolveShownPhaseId, selectPhasesForPicker } from "@/lib/opportunityPhaseCatalog";
import { buildClosedLostPhaseUpdate, planLossReasonSelection, WON_TO_LOST_CONFIRM_MESSAGE } from "@/lib/opportunityLossClose";
import { readFullPhaseCatalog } from "@/lib/phaseCatalogStore";

export default function OpportunityDetailPage() {
    const params = useParams();
    const router = useRouter();
    const id = params.id as string;
    const { opportunities, deleteOpportunity, updateOpportunity } = useOpportunities();
    const { user: currentUser, role: userRole, isAdmin } = useCurrentUser();
    const setIsLoadingData = useSyncStore(state => state.setIsLoadingData);
    const phases = useLiveQuery(() => readFullPhaseCatalog());

    const opportunity = opportunities?.find(o => o.id === id);
    const accountCanalId = useLiveQuery(async () => {
        if (!opportunity?.account_id) return null;
        const account = await db.accounts.get(opportunity.account_id);
        return account?.canal_id ?? null;
    }, [opportunity?.account_id]);
    const [serverOpportunity, setServerOpportunity] = useState<any>(null);
    const [isFetchingServer, setIsFetchingServer] = useState(false);

    // Direct Supabase load for opportunity detail, account, contacts, collaborators, quotes and items
    useEffect(() => {
        if (!id) return;
        let cancelled = false;

        const fetchFromServer = async () => {
            if (!navigator.onLine) {
                if (!opportunity) setServerOpportunity('NOT_FOUND');
                return;
            }
            setIsFetchingServer(true);
            setIsLoadingData(true);
            try {
                const { oppData, collaborators, forbidden } = await hydrateOpportunityDetailFromSupabase(
                    id,
                    isTiendaUser(currentUser) && currentUser?.id ? { requireOwnerId: currentUser.id } : undefined
                );
                if (cancelled) return;

                if (forbidden) {
                    await db.opportunities.delete(id);
                    setServerOpportunity('UNAUTHORIZED');
                    return;
                }

                if (oppData) {
                    const isCollab = collaborators.some(
                        (c) => c.usuario_id === currentUser?.id && !c.is_deleted
                    );
                    if (userRole === 'VENDEDOR' && currentUser?.id && !canViewAllAccountsContactsOpportunities(currentUser)) {
                        const isOwner = oppData.owner_user_id === currentUser.id;
                        if (!isOwner && !isCollab) {
                            setServerOpportunity('UNAUTHORIZED');
                            return;
                        }
                    }
                    setServerOpportunity('FOUND_AND_SAVED');
                } else if (!opportunity) {
                    setServerOpportunity('NOT_FOUND');
                }
            } catch (err) {
                console.error('[OpportunityDetail] Error fetching opportunity:', err);
                if (!cancelled && !opportunity) setServerOpportunity('NOT_FOUND');
            } finally {
                if (!cancelled) {
                    setIsFetchingServer(false);
                    setIsLoadingData(false);
                }
            }
        };

        void fetchFromServer();
        return () => {
            cancelled = true;
        };
    }, [id, currentUser, userRole]);

    const searchParams = useSearchParams();
    const initialTab = searchParams.get('tab') as any;
    const [activeTab, setActiveTab] = useState<'resumen' | 'colaboradores' | 'cotizaciones' | 'productos' | 'actividades' | 'asignado' | 'historial'>(initialTab || 'resumen');
    const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);

    // Sincronizar pestaña con parámetro de URL si cambia
    useEffect(() => {
        const tab = searchParams.get('tab');
        if (tab && ['resumen', 'colaboradores', 'cotizaciones', 'productos', 'actividades', 'asignado', 'historial'].includes(tab)) {
            setActiveTab(tab as any);
        }
    }, [searchParams]);
    
    // Save state for cross-module restoration
    useEffect(() => {
        if (id) {
            // We only save the ID part, the list page will handle the rest.
            // We need to preserve existing filters if possible, but at minimum the ID.
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            const params = new URLSearchParams(saved || '');
            params.set('id', id);
            sessionStorage.setItem('crm_oportunidades_state', params.toString());
        }
    }, [id]);

    // Modal state for delete confirmation
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);

    const handleDelete = async () => {
        setIsDeleting(true);
        try {
            await deleteOpportunity(id);
            setIsDeleteModalOpen(false); // Close modal before navigation
            router.push("/oportunidades?view=list");
        } catch (error) {
            console.error("Error deleting opportunity:", error);
            setIsDeleting(false);
            setIsDeleteModalOpen(false);
            alert(error instanceof Error ? error.message : "No se pudo eliminar la oportunidad");
        }
    };

    // Note: Splash screen removed to allow non-blocking navigation.
    // Progress is now shown via the global LoadingOverlay.

    // Eliminar (borrado lógico): administradores y coordinadores cualquier oportunidad;
    // el asesor solo las suyas (dueño o creador). El hook valida lo mismo antes de borrar.
    const isOpportunityOwner = !!currentUser?.id && !!opportunity &&
        (opportunity.owner_user_id === currentUser.id || opportunity.created_by === currentUser.id);
    const canDeleteOpportunity = userRole === 'ADMIN' || isAdmin || userRole === 'COORDINADOR' || isOpportunityOwner;

    if (!opportunity) {
        if (serverOpportunity === 'NOT_FOUND') {
            return (
                <div className="min-h-screen bg-slate-50 flex items-center justify-center flex-col gap-4">
                    <AlertCircle className="w-12 h-12 text-slate-300" />
                    <p className="text-slate-500 font-medium text-lg">Oportunidad no encontrada</p>
                    <button onClick={() => router.push("/oportunidades")} className="text-blue-600 font-bold hover:underline">
                        Volver al listado
                    </button>
                </div>
            );
        }
        if (serverOpportunity === 'UNAUTHORIZED') {
            return (
                <div className="min-h-screen bg-slate-50 flex items-center justify-center flex-col gap-4">
                    <AlertCircle className="w-12 h-12 text-slate-300" />
                    <p className="text-slate-500 font-medium text-lg">Acceso Denegado</p>
                    <p className="text-slate-400 text-sm">No tienes permisos para ver esta oportunidad.</p>
                    <button onClick={() => router.push("/oportunidades")} className="text-blue-600 font-bold hover:underline">
                        Volver al listado
                    </button>
                </div>
            );
        }
        return (
            <div className="min-h-screen bg-slate-50 flex items-center justify-center">
                <div className="flex flex-col items-center gap-2">
                    <Loader2 className="w-6 h-6 text-slate-300 animate-spin" />
                    <p className="text-slate-400">Cargando oportunidad...</p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-slate-50">
            <DetailHeader
                title={opportunity.nombre}
                subtitle={formatOpportunityAmount(opportunity.amount, opportunity.currency_id || 'COP')}
                status={
                    // Misma fase que el stepper (activa equivalente). El estado no se muestra.
                    phaseLabelForId(
                        resolveShownPhaseId(opportunity.fase_id, phases, accountCanalId, opportunity.fase),
                        phases,
                        opportunity.fase || 'Prospecto',
                    )
                }
                backHref="/oportunidades?view=list"
                onTitleSave={async (nombre) => {
                    await updateOpportunity(opportunity.id, { nombre });
                }}
                titleEditLabel="Editar nombre de la oportunidad"
                actions={[
                    ...(canDeleteOpportunity ? [{
                        label: "Eliminar Oportunidad",
                        icon: Trash2,
                        variant: 'danger' as const,
                        onClick: () => setIsDeleteModalOpen(true)
                    }] : [])
                ]}
            />

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">

                {/* Sub-Tabs Nav */}
                <div className="flex space-x-2 border-b border-slate-200 mb-6 w-full overflow-x-auto">
                    {[
                        { id: 'resumen', label: 'Resumen', icon: TrendingUp },
                        { id: 'colaboradores', label: 'Colaboradores', icon: Users },
                        { id: 'cotizaciones', label: 'Cotizaciones', icon: FileText },
                        { id: 'productos', label: 'Productos', icon: Package },
                        { id: 'actividades', label: 'Actividades', icon: ListTodo },
                        ...(userRole === 'ADMIN' || userRole === 'COORDINADOR' ? [{ id: 'asignado', label: 'Asignado', icon: User }] : []),
                        { id: 'historial', label: 'Historial', icon: History }
                    ].map((tab, idx) => (
                        <button
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id as any)}
                            className={cn(
                                "flex items-center gap-1.5 px-2.5 pb-3 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap",
                                activeTab === tab.id
                                    ? "border-blue-600 text-blue-600"
                                    : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300"
                            )}
                        >
                            <tab.icon size={14} />
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* Content */}
                {activeTab === 'cotizaciones' && (
                    <QuotesTab opportunityId={id} currency={opportunity.currency_id || 'COP'} />
                )}

                {activeTab === 'colaboradores' && (
                    <CollaboratorsTab opportunityId={id} />
                )}

                {activeTab === 'productos' && (
                    <ProductsTab opportunityId={id} />
                )}

                {activeTab === 'resumen' && (
                    <SummaryTab opportunity={opportunity} />
                )}

                {activeTab === 'actividades' && (
                    <ActivitiesTab opportunityId={id} accountId={opportunity?.account_id} />
                )}

                {(userRole === 'ADMIN' || userRole === 'COORDINADOR') && activeTab === 'asignado' && (
                    <AssignedTab opportunityId={id} currentOwnerId={opportunity.owner_user_id || null} />
                )}

                {activeTab === 'historial' && (
                    <EntityAuditHistoryTab 
                        entityType="OPORTUNIDAD" 
                        entityId={id} 
                        entityName={opportunity.nombre} 
                    />
                )}
            </div>

            <ConfirmationModal
                isOpen={isDeleteModalOpen}
                onClose={() => setIsDeleteModalOpen(false)}
                onConfirm={handleDelete}
                title="Eliminar Oportunidad"
                message={`¿Eliminar la oportunidad "${opportunity.nombre}"? Dejará de verse en el CRM junto con sus cotizaciones y actividades. El registro no se borra físicamente (queda marcado como eliminado), así que se puede recuperar si fue un error.`}
                confirmLabel="Eliminar Oportunidad"
                variant="danger"
                isLoading={isDeleting}
            />

        </div>
    );
}

function SummaryTab({ opportunity }: { opportunity: any }) {
    const { updateOpportunity } = useOpportunities();
    // Usuario logueado: lo usa isB2COpportunity en handlePhaseChange.
    // Sin esta línea, `user` no existe y cambiar de fase lanza ReferenceError.
    const { user } = useCurrentUser();
    const { origins: opportunityOrigins } = useOpportunityOrigins();
    const { quotes } = useQuotes(opportunity.id);
    const [localAmount, setLocalAmount] = useState(opportunity.amount || 0);

    useEffect(() => {
        setLocalAmount(opportunity?.amount || 0);
    }, [opportunity?.amount]);
    const [localClosingDate, setLocalClosingDate] = useState(toInputDate(opportunity.fecha_cierre_estimada));
    const [localDeliveryDate, setLocalDeliveryDate] = useState(toInputDate(opportunity.fecha_entrega));
    const [localOrigen, setLocalOrigen] = useState(opportunity.origen_oportunidad || "");
    const [localUrlOrigen, setLocalUrlOrigen] = useState(opportunity.url_origen || "");
    const [localFuente, setLocalFuente] = useState(opportunity.fuente_conversion || "");
    const [localCategoriaOportunidad, setLocalCategoriaOportunidad] = useState(opportunity.categoria_oportunidad || "");
    const [localContactosIds, setLocalContactosIds] = useState<string[]>(opportunity.contactos_ids || []);
    const [localClientesAtendidos, setLocalClientesAtendidos] = useState<number>(opportunity.clientes_atendidos || 0);
    const [isSaving, setIsSaving] = useState(false);
    const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
    const [isSavingDate, setIsSavingDate] = useState(false);
    const [isSavingDeliveryDate, setIsSavingDeliveryDate] = useState(false);
    const [isSavingOrigen, setIsSavingOrigen] = useState(false);
    const [isSavingUrl, setIsSavingUrl] = useState(false);
    const [isSavingFuente, setIsSavingFuente] = useState(false);
    const [isSavingCategoria, setIsSavingCategoria] = useState(false);
    const [isSavingContactos, setIsSavingContactos] = useState(false);
    const [isSavingClientesAtendidos, setIsSavingClientesAtendidos] = useState(false);

    // Loss reasons come from CRM_RazonesPerdida (active rows only). The remote
    // read runs every time this tab mounts, so a reason added in Supabase shows
    // up after a refresh without a code change. Dexie is the offline fallback.
    const cachedLossReasons = useLiveQuery(() => db.lossReasons.toArray(), []);
    const [remoteLossReasons, setRemoteLossReasons] = useState<LossReasonCatalogItem[] | null>(null);
    useEffect(() => {
        let cancelled = false;
        void refreshLossReasonsFromSupabase().then(rows => {
            if (!cancelled && rows && rows.length > 0) setRemoteLossReasons(rows);
        });
        return () => {
            cancelled = true;
        };
    }, []);
    // Todas las activas; el filtro por canal (B2C) se aplica más abajo, cuando ya se conoce la cuenta.
    const lossReasonCatalogOptions = useMemo(
        () => selectLossReasonsForPicker(remoteLossReasons ?? cachedLossReasons ?? []),
        [remoteLossReasons, cachedLossReasons],
    );

    // Loss reason inline fields
    const [localRazonPerdida, setLocalRazonPerdida] = useState(opportunity.razon_perdida || "");
    const [localComentariosPerdida, setLocalComentariosPerdida] = useState(opportunity.comentarios_perdida || "");
    const [isSavingLossReason, setIsSavingLossReason] = useState(false);
    const [isSavingComentarios, setIsSavingComentarios] = useState(false);
    const [localComentarios, setLocalComentarios] = useState(opportunity.comentarios || "");
    const [isSavingComentariosMain, setIsSavingComentariosMain] = useState(false);
    const [localDireccion, setLocalDireccion] = useState(opportunity.direccion_entrega || "");
    const [isSavingDireccion, setIsSavingDireccion] = useState(false);

    // Modal state (kept for backward compat but no longer used for blocking)
    const [isLossReasonModalOpen, setIsLossReasonModalOpen] = useState(false);
    const [pendingPhaseId, setPendingPhaseId] = useState<number | null>(null);
    const [ownerSellerName, setOwnerSellerName] = useState<string | null>(null);
    const [reporterName, setReporterName] = useState<string | null>(null);

    useEffect(() => {
        if (opportunity?.owner_user_id) {
            supabase
                .from('CRM_Usuarios')
                .select('full_name')
                .eq('id', opportunity.owner_user_id)
                .single()
                .then(({ data }) => {
                    if (data?.full_name) setOwnerSellerName(data.full_name);
                });
        }
        if (opportunity?.created_by) {
            supabase
                .from('CRM_Usuarios')
                .select('full_name')
                .eq('id', opportunity.created_by)
                .single()
                .then(({ data }) => {
                    if (data?.full_name) setReporterName(data.full_name);
                });
        }
    }, [opportunity?.owner_user_id, opportunity?.created_by]);

    // Segments Logic
    const [segments, setSegments] = useState<any[]>([]);
    const [localSegmentId, setLocalSegmentId] = useState<string>(opportunity.segmento_id ? String(opportunity.segmento_id) : "");
    const [isSavingSegment, setIsSavingSegment] = useState(false);

    // Setter Logic
    const [localSetter, setLocalSetter] = useState<string>((opportunity as any).setter || "");
    const [isSavingSetter, setIsSavingSetter] = useState(false);
    const [isSetterOpen, setIsSetterOpen] = useState(false);
    const setterRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (setterRef.current && !setterRef.current.contains(event.target as Node)) {
                setIsSetterOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    // Sync local state when prop updates
    useEffect(() => {
        setLocalSegmentId(opportunity.segmento_id ? String(opportunity.segmento_id) : "");
        setLocalClosingDate(toInputDate(opportunity.fecha_cierre_estimada));
        setLocalDeliveryDate(toInputDate(opportunity.fecha_entrega));
        setLocalOrigen(opportunity.origen_oportunidad || "");
        setLocalUrlOrigen(opportunity.url_origen || "");
        setLocalFuente(opportunity.fuente_conversion || "");
        setLocalRazonPerdida(opportunity.razon_perdida || "");
        setLocalComentariosPerdida(opportunity.comentarios_perdida || "");
        setLocalComentarios(opportunity.comentarios || "");
        setLocalDireccion(opportunity.direccion_entrega || "");
        setLocalCategoriaOportunidad(opportunity.categoria_oportunidad || "");
        setLocalContactosIds(opportunity.contactos_ids || []);
        setLocalClientesAtendidos(opportunity.clientes_atendidos || 0);
        setLocalSetter((opportunity as any).setter || "");
    }, [opportunity.segmento_id, opportunity.fecha_cierre_estimada, opportunity.fecha_entrega, opportunity.origen_oportunidad, opportunity.url_origen, opportunity.fuente_conversion, opportunity.razon_perdida, opportunity.comentarios_perdida, opportunity.comentarios, opportunity.direccion_entrega, opportunity.categoria_oportunidad, opportunity.contactos_ids, opportunity.clientes_atendidos, (opportunity as any).setter]);

    useEffect(() => {
        const fetchSegments = async () => {
            const { data } = await supabase.from('CRM_Segmentos').select('*');
            if (data) setSegments(data);
        };
        fetchSegments();
    }, []);

    const handleSegmentChange = async (newId: string) => {
        setLocalSegmentId(newId);
        setIsSavingSegment(true);
        try {
            await updateOpportunity(opportunity.id, { segmento_id: newId ? Number(newId) : null });
        } finally {
            setIsSavingSegment(false);
        }
    };

    const handleSetterChange = async (newVal: string) => {
        setLocalSetter(newVal);
        setIsSavingSetter(true);
        try {
            await updateOpportunity(opportunity.id, { setter: newVal ? newVal : null });
        } finally {
            setIsSavingSetter(false);
        }
    };

    // Primero el servidor: updateOpportunity no avisa si Supabase rechaza el cambio, y aquí
    // el asesor creería que entregó un lead que sigue a su nombre.
    const handleStoreReassign = async (changes: StoreReassignChanges) => {
        const saved = { ...changes, updated_at: new Date().toISOString(), updated_by: user?.id };
        const { error } = await supabase
            .from('CRM_Oportunidades')
            .update(saved)
            .eq('id', opportunity.id)
            .select('id')
            .single();
        if (error) throw error;
        await db.opportunities.update(opportunity.id, saved);
    };


    // Fetch Account
    const account = useLiveQuery(
        () => db.accounts.get(opportunity.account_id),
        [opportunity.account_id]
    );

    const [isFetchingAccount, setIsFetchingAccount] = useState(false);
    const [isOfflineAccount, setIsOfflineAccount] = useState(false);

    // Rollback for Account (JIT Sync)
    useEffect(() => {
        const fetchAccountFromServer = async () => {
            if (opportunity.account_id && !account && !isFetchingAccount && !isOfflineAccount) {
                if (!navigator.onLine) {
                    setIsOfflineAccount(true);
                    return;
                }
                console.log(`[JIT Sync] Account ${opportunity.account_id} not found locally. Fetching from server...`);
                setIsFetchingAccount(true);
                try {
                    const { data, error } = await supabase
                        .from('CRM_Cuentas')
                        .select('*')
                        .eq('id', opportunity.account_id)
                        .single();

                    if (data && !error) {
                        console.log(`[JIT Sync] Found account on server. Saving locally...`);
                        await db.accounts.put(data);
                    } else if (error) {
                        console.warn(`[JIT Sync] Error fetching account from server:`, error);
                    }
                } catch (err) {
                    console.error("Error fetching account from server", err);
                } finally {
                    setIsFetchingAccount(false);
                    // Keep isFetchingServer clean if we inadvertently mutated it in other flows, but actually we shouldn't touch it here
                }
            }
        };
        fetchAccountFromServer();
    }, [opportunity.account_id, account, isFetchingAccount, isOfflineAccount]);

    const effectiveAccount = account || (isOfflineAccount ? {
        id: opportunity.account_id,
        nombre: "Cliente Offline (Datos Parciales)",
        canal_id: null,
        subclasificacion_id: null,
        nit: "",
        telefono: "",
        direccion: "",
        ciudad: ""
    } : null);

    // B2C (Canal Propio) solo ve sus razones de pérdida (prefijos N-, INT-, RED-); el resto ve todas.
    // La razón ya guardada sigue apareciendo aunque no esté en la lista (ver el <select>).
    const isB2CForLossReasons = isB2COpportunity(effectiveAccount, opportunity, user);
    const lossReasonOptions = useMemo(
        () => filterLossReasonsForChannel(lossReasonCatalogOptions, isB2CForLossReasons),
        [lossReasonCatalogOptions, isB2CForLossReasons],
    );

    // Catálogo completo (incluye inactivas) para el nombre; el stepper solo ofrece activas.
    const phaseCatalog = useLiveQuery(() => readFullPhaseCatalog(), [effectiveAccount?.canal_id]);
    const phases = useMemo(
        () => effectiveAccount?.canal_id ? selectPhasesForPicker(phaseCatalog ?? [], effectiveAccount.canal_id) : [],
        [phaseCatalog, effectiveAccount?.canal_id]
    );
    const highlightedPhaseId = resolveShownPhaseId(
        opportunity.fase_id,
        phaseCatalog ?? [],
        effectiveAccount?.canal_id,
        opportunity.fase,
    );

    // Fetch contacts for account to allow linking contacts to opportunity
    const localAccountContacts = useLiveQuery(
        () => effectiveAccount?.id ? db.contacts.where('account_id').equals(effectiveAccount.id).filter(c => !c.is_deleted).toArray() : [],
        [effectiveAccount?.id]
    ) || [];

    const contactOptions = useMemo(() => {
        return localAccountContacts.map(c => ({
            value: c.id,
            label: `${c.nombre}${c.cargo ? ` (${c.cargo})` : ''}${c.telefono ? ` - ${c.telefono}` : ''}`
        }));
    }, [localAccountContacts]);

    // Computed: both loss reason fields are filled
    const lossFieldsComplete = localRazonPerdida.trim() !== "" && localComentariosPerdida.trim() !== "";

    // Resultado actual (abierta / ganada / perdida) de la misma fase que pintan el badge y el stepper.
    const currentPhaseOutcome = getPhaseOutcomeByName(
        phaseLabelForId(highlightedPhaseId, phaseCatalog ?? [], opportunity.fase || ''),
    );

    const persistClosedLost = async (phaseId: number, reason: string) => {
        const lostPhase = (phaseCatalog ?? []).find(phase => Number(phase.id) === Number(phaseId))
            ?? phases?.find(phase => Number(phase.id) === Number(phaseId));
        const isB2C = isB2COpportunity(effectiveAccount, opportunity, user, lostPhase);
        const updates = buildClosedLostPhaseUpdate({
            phaseId,
            probability: lostPhase?.probability,
            razonPerdida: reason,
            comentariosPerdida: localComentariosPerdida,
            isB2C,
            today: toInputDate(new Date()),
        });
        if (updates.fecha_cierre_estimada) setLocalClosingDate(updates.fecha_cierre_estimada);
        await updateOpportunity(opportunity.id, updates);
    };

    const handlePhaseChange = async (phaseId: number) => {
        const targetPhase = phases?.find(p => p.id === phaseId);

        // Check if target is "Cerrada Perdida" or "Cerrada Ganada" (solo por la fase)
        const targetOutcome = getPhaseOutcomeByName(targetPhase?.nombre);
        const isClosedWon = targetOutcome === 'won';
        const isClosedLost = targetOutcome === 'lost';

        // B2C / Canal Propio / Ecommerce check
        const isB2C = isB2COpportunity(effectiveAccount, opportunity, user, targetPhase);
        const todayStr = toInputDate(new Date());

        if (isClosedLost) {
            // El botón sigue exigiendo razón y comentarios. El guardado es el mismo que la razón.
            if (!lossFieldsComplete) return;
            await persistClosedLost(phaseId, localRazonPerdida);
            return;
        }

        // Check if target is "Cerrada Ganada"
        if (isClosedWon) {
            const updates: any = {
                fase_id: phaseId,
                estado_id: ESTADO_ID_GANADA, // Por dentro: dispara trg_opp_devengada (comisiones). No se muestra.
                probability: targetPhase?.probability ?? 100 // Propagate phase probability
            };

            if (isB2C) {
                updates.fecha_cierre_estimada = todayStr;
                setLocalClosingDate(todayStr);
            }

            await updateOpportunity(opportunity.id, updates);
            return;
        }

        // Default: just update phase; estado_id (oculto) vuelve a Abierta
        await updateOpportunity(opportunity.id, {
            fase_id: phaseId,
            estado_id: ESTADO_ID_ABIERTA, // Por dentro, para triggers/integraciones. No se muestra.
            probability: targetPhase?.probability ?? 0 // Propagate phase probability
        });
    };

    // Legacy: kept for backward compat, no longer used
    const confirmLossReason = async (reasonId: number) => {
        if (pendingPhaseId) {
            const lostPhase = phases?.find(p => p.id === pendingPhaseId);
            await updateOpportunity(opportunity.id, {
                fase_id: pendingPhaseId,
                razon_perdida_id: reasonId,
                estado_id: ESTADO_ID_PERDIDA,
                probability: lostPhase?.probability ?? 0
            });
            setIsLossReasonModalOpen(false);
            setPendingPhaseId(null);
        }
    };

    if (!effectiveAccount) {
        return (
            <div className="p-12 text-center bg-white rounded-2xl border border-slate-200">
                <Loader2 className="w-6 h-6 text-blue-600 animate-spin mx-auto mb-4" />
                <p className="text-slate-500 font-medium">Cargando datos del cliente...</p>
                {isFetchingAccount && <p className="text-xs text-slate-400 mt-1">Buscando en el servidor...</p>}
            </div>
        );
    }

    const currentPhaseIndex = phases?.findIndex(p => Number(p.id) === Number(highlightedPhaseId)) ?? -1;

    return (
        <div className="space-y-6 animate-in fade-in duration-500">

            {/* Timeline Card */}
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <h3 className="font-bold text-slate-900 mb-10">Fases de Venta</h3>

                {!phases || phases.length === 0 ? (
                    <div className="text-center text-slate-400 text-sm py-4">
                        No hay fases definidas para el canal {effectiveAccount.canal_id || 'seleccionado'}.
                    </div>
                ) : (
                    <div className="overflow-x-auto pb-16">
                        <div className="relative pt-16 min-w-[800px] px-2">
                            {/* Connecting Line - Extends to the start of the bifurcation */}
                            <div
                                className="absolute top-19 left-0 h-1 bg-slate-100 rounded-full z-0"
                                style={{ width: 'calc(100% - 292px)' }}
                            />

                            <div className="flex justify-between items-start relative z-10 w-full">
                                {phases.map((phase, index) => {
                                    const normalizedPhaseName = phase.nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                                    const isFinal = normalizedPhaseName.includes('cerrada') || normalizedPhaseName.includes('ganada') || normalizedPhaseName.includes('perdida');
                                    if (isFinal) return null; // Skip final phases in main loop

                                    const isCompleted = currentPhaseIndex > index;
                                    const isCurrent = currentPhaseIndex === index;
                                    const isPending = currentPhaseIndex < index;

                                    return (
                                        <button
                                            key={phase.id}
                                            onClick={() => handlePhaseChange(phase.id)}
                                            data-testid={`opportunity-phase-btn-${phase.id}`}
                                            data-phase-id={phase.id}
                                            className="flex flex-col items-center group w-24 focus:outline-none relative z-10"
                                        >
                                            <div className={cn(
                                                "w-8 h-8 rounded-full flex items-center justify-center border-4 transition-all duration-300",
                                                isCompleted ? "bg-blue-600 border-blue-600 text-white" :
                                                    isCurrent ? "bg-white border-blue-600 scale-125 shadow-md" :
                                                        "bg-white border-slate-200 text-slate-300 group-hover:border-blue-200"
                                            )}>
                                                {isCompleted && <Check className="w-4 h-4" />}
                                                {isCurrent && <div className="w-2.5 h-2.5 bg-blue-600 rounded-full animate-pulse" />}
                                                {isPending && <span className="text-[10px] font-bold text-slate-400">{index + 1}</span>}
                                            </div>
                                            <span className={cn(
                                                "mt-3 text-[10px] font-bold text-center uppercase tracking-wide transition-colors duration-300",
                                                isCurrent ? "text-blue-700" :
                                                    isCompleted ? "text-blue-600" : "text-slate-400 group-hover:text-slate-600"
                                            )}>
                                                {phase.nombre}
                                            </span>
                                        </button>
                                    );
                                })}

                                {/* Bifurcation for Final Phases */}
                                <div className="relative h-28 w-[292px] shrink-0" style={{ marginTop: '-34px' }}>
                                    {/* Curved SVG Lines for Bifurcation */}
                                    <svg className="absolute left-0 top-0 w-full h-full pointer-events-none z-0">
                                        {/* Main path splitting - Y=48 aligns with horizontal line (top-19 = 76px, container at 64px - 32px margin = 32px, so 76-32=44 → use 48 for visual alignment) */}
                                        <path
                                            d="M 0 48 C 30 48, 50 16, 90 16"
                                            fill="none"
                                            stroke="#f1f5f9"
                                            strokeWidth="4"
                                            strokeLinecap="round"
                                        />
                                        <path
                                            d="M 0 48 C 30 48, 50 96, 90 96"
                                            fill="none"
                                            stroke="#f1f5f9"
                                            strokeWidth="4"
                                            strokeLinecap="round"
                                        />
                                    </svg>

                                    {phases.filter(p => {
                                        const normalized = p.nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                                        return normalized.includes('cerrada') || normalized.includes('ganada') || normalized.includes('perdida');
                                    }).map((phase) => {
                                        const isWon = phase.nombre.toLowerCase().includes('ganada');
                                        const isActive = Number(highlightedPhaseId) === Number(phase.id);

                                        const isLostPhase = phase.nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes('perdida');
                                        const isBlocked = isLostPhase && !lossFieldsComplete;

                                        return (
                                            <button
                                                key={phase.id}
                                                onClick={() => !isBlocked && handlePhaseChange(phase.id)}
                                                data-testid={`opportunity-phase-btn-${phase.id}`}
                                                data-phase-id={phase.id}
                                                title={isBlocked ? "Completa los campos de pérdida en la tarjeta Información de Negocio" : undefined}
                                                disabled={isBlocked}
                                                // Align buttons with the ends of the SVG paths (Y=16 and Y=96)
                                                style={{ top: isWon ? '16px' : '96px', transform: 'translateY(-50%)' }}
                                                className={cn(
                                                    "absolute left-[88px] flex items-center gap-2 px-3 py-2 rounded-full text-[10px] font-bold uppercase tracking-wider border transition-all z-10 whitespace-nowrap",
                                                    isBlocked
                                                        ? "bg-slate-50 border-slate-200 text-slate-300 cursor-not-allowed opacity-60"
                                                        : isActive
                                                            ? (isWon ? "bg-green-100 text-green-700 border-green-200 shadow-sm ring-2 ring-green-500/20" : "bg-red-100 text-red-700 border-red-200 shadow-sm ring-2 ring-red-500/20")
                                                            : "bg-white border-slate-200 text-slate-400 hover:border-slate-300 hover:bg-slate-50"
                                                )}
                                            >
                                                <div className={cn(
                                                    "w-2 h-2 rounded-full",
                                                    isBlocked ? "bg-slate-300" : isActive ? (isWon ? "bg-green-500" : "bg-red-500") : "bg-slate-300"
                                                )} />
                                                {phase.nombre}
                                                {isBlocked && <span className="ml-0.5 text-[8px] opacity-70">🔒</span>}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Commission Badge - Only shown for Won opportunities (fase "Cerrada ganada") */}
            {currentPhaseOutcome === 'won' && (
                <CommissionBadge opportunityId={opportunity.id} />
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Business Info Card */}
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all flex flex-col">
                    <div className="flex items-center gap-3 mb-6">
                        <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg">
                            <TrendingUp className="w-6 h-6" />
                        </div>
                        <div>
                            <h3 className="font-bold text-slate-900 text-lg">Información de Negocio</h3>
                            <p className="text-xs text-slate-500">Valor y métricas financieras</p>
                        </div>
                    </div>

                    <div className="space-y-4 flex-1">
                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                ID Oportunidad
                            </label>
                            <div className="flex items-center gap-2">
                                <div className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-100 rounded-lg text-slate-500 font-mono text-[11px] truncate">
                                    {opportunity.id}
                                </div>
                                <button
                                    onClick={() => {
                                        navigator.clipboard.writeText(opportunity.id);
                                        // Simple alert or toast if available, but here we don't have a toast system visible
                                        // We can use a local state for "Copied!" feedback if desired
                                    }}
                                    className="p-1.5 hover:bg-slate-100 rounded-md text-slate-400 hover:text-blue-600 transition-colors"
                                    title="Copiar ID"
                                >
                                    <Copy size={14} />
                                </button>
                            </div>
                        </div>

                        {/* Probability Donut - Always derived from current phase */}
                        <div
                            className="flex items-center justify-between bg-slate-50 p-4 rounded-xl border border-slate-100 mb-4"
                            data-testid="opportunity-probability-section"
                        >
                            <div>
                                <h4 className="font-bold text-slate-700 text-sm">Probabilidad de Éxito</h4>
                                <p className="text-xs text-slate-400 mt-1">Calculado según fase actual</p>
                            </div>
                            <ProbabilityDonut
                                percentage={
                                    currentPhaseOutcome === 'won' ? 100 : // Cerrada Ganada = 100%
                                        currentPhaseOutcome === 'lost' ? 0 :   // Cerrada Perdida = 0%
                                            // Always re-derive from current phase for accuracy;
                                            // fall back to stored probability only if phase not found locally
                                            (opportunity?.fase_id ? (phases?.find(p => p.id === opportunity.fase_id)?.probability ?? opportunity?.probability) : opportunity?.probability) ?? 0
                                }
                                size={64}
                                strokeWidth={6}
                            />
                        </div>

                        {/* Categorías de Interés */}
                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                Categorías de Interés
                            </label>
                            <div className="relative group">
                                <MultiSelect
                                    options={OPPORTUNITY_CATEGORIES}
                                    selected={parseOpportunityCategories(localCategoriaOportunidad)}
                                    onChange={async (selected) => {
                                        const formatted = formatOpportunityCategories(selected);
                                        setLocalCategoriaOportunidad(formatted);
                                        if (formatted !== (opportunity.categoria_oportunidad || "")) {
                                            setIsSavingCategoria(true);
                                            await updateOpportunity(opportunity.id, { categoria_oportunidad: formatted });
                                            setIsSavingCategoria(false);
                                        }
                                    }}
                                    placeholder="Seleccionar categorías..."
                                    className="bg-slate-50 border-slate-200 text-sm"
                                />
                                {isSavingCategoria && (
                                    <div className="absolute right-8 top-1/2 -translate-y-1/2">
                                        <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                    </div>
                                )}
                            </div>
                        </div>

                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                Valor de la Oportunidad (Importe)
                            </label>
                            {(!quotes || quotes.length === 0) ? (
                                <div className="space-y-2">
                                    <div className="relative group">
                                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                                        <input
                                            type="number"
                                            value={localAmount}
                                            onChange={(e) => setLocalAmount(Number(e.target.value))}
                                            onBlur={async () => {
                                                if (localAmount !== opportunity.amount) {
                                                    setIsSaving(true);
                                                    await updateOpportunity(opportunity.id, { amount: localAmount });
                                                    setIsSaving(false);
                                                }
                                            }}
                                            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-bold focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none"
                                            placeholder="Ingrese el valor estimado"
                                        />
                                        {isSaving && (
                                            <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                                <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                                            </div>
                                        )}
                                    </div>
                                    <div className="text-xs font-medium text-slate-600 bg-slate-100/80 px-3 py-1.5 rounded-lg flex items-center justify-between border border-slate-200/60">
                                        <span className="text-slate-500 font-normal">Valor formateado:</span>
                                        <span className="text-blue-700 font-bold">
                                            $ {formatNumberCO(localAmount)} <span className="text-[10px] font-semibold text-blue-500">{opportunity.currency_id || 'COP'}</span>
                                        </span>
                                    </div>
                                    <p className="text-[10px] text-slate-400">
                                        No hay cotizaciones activas. Puede editar este valor manualmente.
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    <div className="p-3 bg-blue-50 border border-blue-100 rounded-xl">
                                        <div className="text-xl font-bold text-blue-700 flex items-center gap-1.5">
                                            <span className="text-blue-500 font-medium">$</span>
                                            {formatNumberCO(opportunity.amount)}
                                            <span className="ml-1 text-xs font-medium text-blue-500">{opportunity.currency_id}</span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[10px] font-bold text-blue-600 uppercase tracking-tight">
                                        <div className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                                        Valor vinculado a cotización activa
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Fecha Cierre Estimada</label>
                                <div className="relative group">
                                    <input
                                        type="date"
                                        value={localClosingDate}
                                        onChange={(e) => setLocalClosingDate(e.target.value)}
                                        onBlur={async () => {
                                            if (localClosingDate !== opportunity.fecha_cierre_estimada) {
                                                setIsSavingDate(true);
                                                await updateOpportunity(opportunity.id, { fecha_cierre_estimada: localClosingDate ? localClosingDate : null });
                                                setIsSavingDate(false);
                                            }
                                        }}
                                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-bold text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none"
                                    />
                                    {isSavingDate && (
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                            <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Fecha de Entrega</label>
                                <div className="relative group">
                                    <input
                                        type="date"
                                        value={localDeliveryDate}
                                        onChange={(e) => setLocalDeliveryDate(e.target.value)}
                                        onBlur={async () => {
                                            if (localDeliveryDate !== opportunity.fecha_entrega) {
                                                setIsSavingDeliveryDate(true);
                                                await updateOpportunity(opportunity.id, { fecha_entrega: localDeliveryDate ? localDeliveryDate : null });
                                                setIsSavingDeliveryDate(false);
                                            }
                                        }}
                                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-bold text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none"
                                    />
                                    {isSavingDeliveryDate && (
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                            <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Moneda</label>
                                <div className="px-3 py-1.5 bg-slate-50 rounded-lg text-slate-700 font-bold text-sm">
                                    {opportunity.currency_id}
                                </div>
                            </div>
                        </div>

                        {/* SEGMENTO SELECTOR */}
                        <div className="pt-4 border-t border-slate-100">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                Segmento (Subclasificación)
                            </label>
                            <div className="relative group">
                                <SearchableSelect
                                    compact
                                    value={localSegmentId}
                                    onChange={(val) => handleSegmentChange(val)}
                                    disabled={!effectiveAccount.subclasificacion_id || segments.length === 0}
                                    placeholder="Seleccione un segmento..."
                                    searchPlaceholder="Buscar segmento..."
                                    triggerClassName="bg-slate-50 border-slate-200 text-slate-700 font-bold"
                                    options={segments
                                        .filter(seg => effectiveAccount.subclasificacion_id && seg.subclasificacion_id === Number(effectiveAccount.subclasificacion_id))
                                        .map(seg => ({
                                            value: String(seg.id),
                                            label: seg.nombre,
                                        }))}
                                />
                                {isSavingSegment && (
                                    <div className="absolute right-8 top-1/2 -translate-y-1/2 pointer-events-none">
                                        <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                    </div>
                                )}
                                {!effectiveAccount.subclasificacion_id && (
                                    <p className="text-[10px] text-orange-500 mt-1">
                                        La cuenta no tiene subclasificación u origen offline.
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Dirección de entrega Section */}
                        <div className="pt-4 border-t border-slate-100">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Dirección de Entrega</label>
                            <div className="relative group">
                                <input
                                    type="text"
                                    value={localDireccion}
                                    onChange={(e) => setLocalDireccion(e.target.value)}
                                    onBlur={async () => {
                                        if (localDireccion !== (opportunity.direccion_entrega || "")) {
                                            setIsSavingDireccion(true);
                                            try {
                                                await updateOpportunity(opportunity.id, { direccion_entrega: localDireccion });
                                            } finally {
                                                setIsSavingDireccion(false);
                                            }
                                        }
                                    }}
                                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none placeholder:text-slate-400"
                                    placeholder="Dirección de despacho..."
                                />
                                {isSavingDireccion && (
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                        <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                    </div>
                                )}
                            </div>
                            <p className="text-[9px] text-slate-400 italic mt-1">Requerido por logística para el procesamiento del pedido.</p>
                        </div>

                        {/* Orígenes Section */}
                        <div className="pt-4 border-t border-slate-100 space-y-4">
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Origen de la Oportunidad</label>
                                <div className="relative group">
                                    <input
                                        type="text"
                                        list="opportunity-origin-options"
                                        value={localOrigen}
                                        onChange={(e) => setLocalOrigen(e.target.value)}
                                        onBlur={async () => {
                                            if (localOrigen !== opportunity.origen_oportunidad) {
                                                setIsSavingOrigen(true);
                                                await updateOpportunity(opportunity.id, { origen_oportunidad: localOrigen });
                                                setIsSavingOrigen(false);
                                            }
                                        }}
                                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none placeholder:text-slate-400"
                                        placeholder="Ej: Llamada, Evento..."
                                    />
                                    <datalist id="opportunity-origin-options">
                                        {opportunityOrigins.map(origin => <option key={origin.id} value={origin.codigo}>{origin.nombre}</option>)}
                                    </datalist>
                                    {isSavingOrigen && (
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                            <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">URL Origen</label>
                                <div className="relative group">
                                    <input
                                        type="text"
                                        value={localUrlOrigen}
                                        onChange={(e) => setLocalUrlOrigen(e.target.value)}
                                        onBlur={async () => {
                                            if (localUrlOrigen !== opportunity.url_origen) {
                                                setIsSavingUrl(true);
                                                await updateOpportunity(opportunity.id, { url_origen: localUrlOrigen });
                                                setIsSavingUrl(false);
                                            }
                                        }}
                                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none placeholder:text-slate-400"
                                        placeholder="https://..."
                                    />
                                    {isSavingUrl && (
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                            <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Fuente de Conversión</label>
                                <div className="relative group">
                                    <input
                                        type="text"
                                        value={localFuente}
                                        onChange={(e) => setLocalFuente(e.target.value)}
                                        onBlur={async () => {
                                            if (localFuente !== opportunity.fuente_conversion) {
                                                setIsSavingFuente(true);
                                                await updateOpportunity(opportunity.id, { fuente_conversion: localFuente });
                                                setIsSavingFuente(false);
                                            }
                                        }}
                                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none placeholder:text-slate-400"
                                        placeholder="Ej: Google Ads, Referido..."
                                    />
                                    {isSavingFuente && (
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                            <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Right Column: Account Card + Comentarios/Pérdida Card + Setter Card */}
                <div className="space-y-6 flex flex-col">
                    {/* Account Card */}
                    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all flex flex-col justify-between h-fit">
                        <div>
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                                    <Building className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-slate-900 text-lg">Información del Cliente</h3>
                                    <p className="text-xs text-slate-500">Datos principales de la cuenta</p>
                                </div>
                            </div>

                            <div className="space-y-3">
                                <div>
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Nombre / Razón Social</label>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <p className="text-slate-900 font-medium">{effectiveAccount.nombre}</p>
                                        {account ? <AccountNivelBadge nivel={account.nivel_premium} /> : null}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">NIT</label>
                                        <p className="text-slate-700">{(effectiveAccount as any).nit_base || effectiveAccount.nit || 'No registrado'}</p>
                                    </div>
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Teléfono</label>
                                        <p className="text-slate-700">{effectiveAccount.telefono || 'No registrado'}</p>
                                    </div>
                                </div>
                                {effectiveAccount.direccion && (
                                    <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Dirección</label>
                                        <p className="text-slate-700">{effectiveAccount.direccion} {effectiveAccount.ciudad && `• ${effectiveAccount.ciudad}`}</p>
                                    </div>
                                )}

                                {/* Fechas de creación (B2C: Canal Propio y admins) */}
                                {userHasB2CAccess(user) && (
                                    <div className="grid grid-cols-2 gap-4" data-testid="opp-creation-dates">
                                        <div>
                                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Fecha creación oportunidad</label>
                                            <p className="text-slate-700" data-testid="opp-created-at">{formatColombiaDateTime(opportunity.created_at, 'No registrada')}</p>
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Cuenta creada</label>
                                            <p className="text-slate-700" data-testid="account-created-at">{formatColombiaDateTime((effectiveAccount as { created_at?: string | null }).created_at, 'No registrada')}</p>
                                        </div>
                                    </div>
                                )}

                                {/* Contactos Vinculados */}
                                <div className="pt-3 border-t border-slate-100">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                        Contactos Vinculados ({localContactosIds.length})
                                    </label>
                                    {contactOptions.length > 0 ? (
                                        <div className="relative">
                                            <MultiSelect
                                                options={contactOptions}
                                                selected={localContactosIds}
                                                onChange={async (vals) => {
                                                    setLocalContactosIds(vals);
                                                    setIsSavingContactos(true);
                                                    try {
                                                        const autoCount = vals.length;
                                                        setLocalClientesAtendidos(autoCount);
                                                        await updateOpportunity(opportunity.id, {
                                                            contactos_ids: vals,
                                                            clientes_atendidos: autoCount
                                                        });
                                                    } finally {
                                                        setIsSavingContactos(false);
                                                    }
                                                }}
                                                placeholder="Seleccionar contactos..."
                                                className="bg-slate-50 border-slate-200 text-sm"
                                            />
                                            {isSavingContactos && (
                                                <div className="absolute right-8 top-1/2 -translate-y-1/2">
                                                    <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <p className="text-xs text-slate-500 italic">No hay contactos registrados para esta cuenta.</p>
                                    )}
                                </div>

                                {/* Clientes Atendidos */}
                                <div className="pt-3 border-t border-slate-100">
                                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                        Clientes Atendidos
                                    </label>
                                    <div className="relative group flex items-center gap-2">
                                        <input
                                            type="number"
                                            min="0"
                                            value={localClientesAtendidos}
                                            onChange={(e) => setLocalClientesAtendidos(Number(e.target.value))}
                                            onBlur={async () => {
                                                if (Number(localClientesAtendidos) !== Number(opportunity.clientes_atendidos)) {
                                                    setIsSavingClientesAtendidos(true);
                                                    try {
                                                        await updateOpportunity(opportunity.id, {
                                                            clientes_atendidos: Number(localClientesAtendidos)
                                                        });
                                                    } finally {
                                                        setIsSavingClientesAtendidos(false);
                                                    }
                                                }
                                            }}
                                            className="w-28 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-bold text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none"
                                            placeholder="0"
                                        />
                                        <span className="text-xs text-slate-500">
                                            personas atendidas
                                        </span>
                                        {isSavingClientesAtendidos && (
                                            <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => setIsAccountModalOpen(true)}
                            className="mt-6 w-full py-2.5 bg-slate-50 hover:bg-blue-50 text-blue-600 hover:text-blue-700 text-sm font-bold rounded-xl border border-slate-200 hover:border-blue-200 text-center transition-all flex items-center justify-center gap-2 shadow-sm active:scale-[0.99]"
                        >
                            Ver detalles en Cuentas <ChevronRight className="w-4 h-4" />
                        </button>
                    </div>

                    {/* Reasignar a tienda (solo asesores de e-commerce) */}
                    <StoreReassignCard opportunity={opportunity} user={user} onSave={handleStoreReassign} />

                    {/* Comentarios y Pérdida Card */}
                    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all space-y-4" data-testid="comentarios-card">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
                                <MessageSquare className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="font-bold text-slate-900 text-lg">Comentarios</h3>
                                <p className="text-xs text-slate-500">Notas generales y razón de pérdida</p>
                            </div>
                        </div>

                        {/* Comentarios Section */}
                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Comentarios</label>
                            <div className="relative group">
                                <ExpandableTextarea
                                    value={localComentarios}
                                    onChange={(e) => setLocalComentarios(e.target.value)}
                                    onBlur={async () => {
                                        if (localComentarios !== (opportunity.comentarios || "")) {
                                            setIsSavingComentariosMain(true);
                                            try {
                                                await updateOpportunity(opportunity.id, { comentarios: localComentarios });
                                            } finally {
                                                setIsSavingComentariosMain(false);
                                            }
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault();
                                            (e.target as HTMLTextAreaElement).blur();
                                        }
                                    }}
                                    rows={3}
                                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium text-sm focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all outline-none placeholder:text-slate-400"
                                    placeholder="Agregue comentarios generales aquí..."
                                />
                                {isSavingComentariosMain && (
                                    <div className="absolute right-3 top-3">
                                        <Loader2 className="w-3 h-3 text-blue-600 animate-spin" />
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Loss Reason Section — Required for Cerrada Perdida */}
                        <div className="pt-4 border-t border-red-100 space-y-3" data-testid="loss-reason-section">
                            <div className="flex items-center gap-2 mb-1">
                                <div className="w-2 h-2 rounded-full bg-red-400" />
                                <span className="text-[10px] font-bold text-red-500 uppercase tracking-wider">Pérdida</span>
                                <span className="text-[10px] text-slate-400">(obligatorio para cerrar como perdida)</span>
                            </div>

                            {/* Razón de pérdida */}
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                    Razón de Pérdida
                                    {!localRazonPerdida && <span className="text-red-400 ml-1">*</span>}
                                </label>
                                <div className="relative group">
                                    <SearchableSelect
                                        compact
                                        dataTestId="razon-perdida-select"
                                        value={localRazonPerdida}
                                        onChange={async (nextReason) => {
                                            setLocalRazonPerdida(nextReason);
                                            setIsSavingLossReason(true);
                                            try {
                                                const plan = planLossReasonSelection({
                                                    nextReason,
                                                    faseId: opportunity.fase_id,
                                                    phases: phaseCatalog ?? [],
                                                    canalId: effectiveAccount?.canal_id,
                                                });
                                                if (plan.action === 'reason-only') {
                                                    await updateOpportunity(opportunity.id, { razon_perdida: plan.razonPerdida });
                                                    return;
                                                }
                                                if (plan.action === 'confirm-won') {
                                                    const accepted = window.confirm(WON_TO_LOST_CONFIRM_MESSAGE);
                                                    if (!accepted) {
                                                        setLocalRazonPerdida(opportunity.razon_perdida || '');
                                                        return;
                                                    }
                                                }
                                                await persistClosedLost(plan.faseId, plan.razonPerdida);
                                            } finally {
                                                setIsSavingLossReason(false);
                                            }
                                        }}
                                        placeholder="Seleccione una razón..."
                                        searchPlaceholder="Buscar razón de pérdida..."
                                        triggerClassName={cn(
                                            "bg-slate-50 text-slate-700 font-medium",
                                            localRazonPerdida ? "border-slate-200" : "border-red-200 bg-red-50"
                                        )}
                                        options={[
                                            ...(localRazonPerdida && !lossReasonOptions.some(reason => reason.descripcion === localRazonPerdida)
                                                ? [{ value: localRazonPerdida, label: lossReasonOptionLabel(localRazonPerdida) }]
                                                : []),
                                            ...lossReasonOptions.map(reason => ({
                                                value: reason.descripcion,
                                                label: lossReasonOptionLabel(reason.descripcion),
                                            })),
                                        ]}
                                    />
                                    {isSavingLossReason && (
                                        <div className="absolute right-8 top-1/2 -translate-y-1/2 pointer-events-none">
                                            <Loader2 className="w-3 h-3 text-red-400 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Comentarios de pérdida */}
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                    Comentarios de Pérdida
                                    {!localComentariosPerdida && <span className="text-red-400 ml-1">*</span>}
                                </label>
                                <div className="relative group">
                                    <ExpandableTextarea
                                        data-testid="comentarios-perdida-textarea"
                                        value={localComentariosPerdida}
                                        onChange={(e) => setLocalComentariosPerdida(e.target.value)}
                                        onBlur={async () => {
                                            if (localComentariosPerdida !== (opportunity.comentarios_perdida || "")) {
                                                setIsSavingComentarios(true);
                                                try {
                                                    await updateOpportunity(opportunity.id, { comentarios_perdida: localComentariosPerdida || null });
                                                } finally {
                                                    setIsSavingComentarios(false);
                                                }
                                            }
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.shiftKey) {
                                                e.preventDefault();
                                                (e.target as HTMLTextAreaElement).blur();
                                            }
                                        }}
                                        rows={3}
                                        placeholder="Describe el motivo de la pérdida..."
                                        className={cn(
                                            "w-full px-3 py-1.5 bg-slate-50 border rounded-lg text-slate-700 font-medium text-sm focus:ring-2 focus:ring-red-400 focus:bg-white transition-all outline-none placeholder:text-slate-400",
                                            localComentariosPerdida ? "border-slate-200" : "border-red-200 bg-red-50"
                                        )}
                                    />
                                    {isSavingComentarios && (
                                        <div className="absolute right-3 top-3">
                                            <Loader2 className="w-3 h-3 text-red-400 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            </div>

                            {!lossFieldsComplete && (
                                <p className="text-[10px] text-red-400 flex items-center gap-1">
                                    <span>🔒</span>
                                    Completa estos campos para poder marcar la oportunidad como <strong>Cerrada Perdida</strong>.
                                </p>
                            )}
                        </div>
                    </div>

                    {/* Setter Card */}
                    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all space-y-4">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-purple-50 text-purple-600 rounded-lg">
                                    <Tag className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-slate-900 text-lg">Setter</h3>
                                    <p className="text-xs text-slate-500">Clasificación de prospección comercial</p>
                                </div>
                            </div>
                            {localSetter && (
                                <span className={cn(
                                    "px-2.5 py-1 text-xs font-black rounded-lg border uppercase tracking-wider",
                                    localSetter === 'CO' ? "bg-blue-50 text-blue-700 border-blue-200" :
                                    localSetter === 'REC' ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                                    "bg-slate-50 text-slate-600 border-slate-200"
                                )}>
                                    {localSetter}
                                </span>
                            )}
                        </div>

                        <div className="relative" ref={setterRef}>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                                Asignación Setter
                            </label>
                            <button
                                type="button"
                                onClick={() => setIsSetterOpen(!isSetterOpen)}
                                className="w-full flex items-center justify-between px-4 py-3 bg-slate-50 hover:bg-slate-100/80 border border-slate-200 rounded-xl text-sm font-bold text-slate-800 transition-all shadow-xs active:scale-[0.99]"
                            >
                                <div className="flex items-center gap-2.5">
                                    <span className="text-slate-500 font-semibold text-xs uppercase tracking-wider">Setter:</span>
                                    <span className={cn(
                                        "px-2.5 py-0.5 rounded-lg text-xs font-black uppercase tracking-wider",
                                        localSetter === 'CO' ? "bg-blue-100 text-blue-700 border border-blue-200" :
                                        localSetter === 'REC' ? "bg-emerald-100 text-emerald-800 border border-emerald-200" :
                                        "bg-slate-200/70 text-slate-600"
                                    )}>
                                        {localSetter || 'Ninguna'}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    {isSavingSetter && <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />}
                                    <ChevronDown className={cn("w-4 h-4 text-slate-400 transition-transform", isSetterOpen && "rotate-180")} />
                                </div>
                            </button>

                            {isSetterOpen && (
                                <div className="absolute left-0 right-0 mt-1.5 z-20 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 space-y-1 animate-in fade-in zoom-in-95 duration-100">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleSetterChange("");
                                            setIsSetterOpen(false);
                                        }}
                                        className={cn(
                                            "w-full flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-lg transition-colors text-left",
                                            !localSetter ? "bg-slate-100 text-slate-900 font-bold" : "text-slate-600 hover:bg-slate-50"
                                        )}
                                    >
                                        <span>Ninguna</span>
                                        {!localSetter && <Check className="w-3.5 h-3.5 text-slate-600" />}
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleSetterChange("CO");
                                            setIsSetterOpen(false);
                                        }}
                                        className={cn(
                                            "w-full flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-lg transition-colors text-left",
                                            localSetter === 'CO' ? "bg-blue-50 text-blue-700 font-bold" : "text-slate-700 hover:bg-slate-50"
                                        )}
                                    >
                                        <div className="flex items-center gap-2">
                                            <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                                            <span>CO</span>
                                        </div>
                                        {localSetter === 'CO' && <Check className="w-3.5 h-3.5 text-blue-600" />}
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleSetterChange("REC");
                                            setIsSetterOpen(false);
                                        }}
                                        className={cn(
                                            "w-full flex items-center justify-between px-3 py-2 text-xs font-semibold rounded-lg transition-colors text-left",
                                            localSetter === 'REC' ? "bg-emerald-50 text-emerald-800 font-bold" : "text-slate-700 hover:bg-slate-50"
                                        )}
                                    >
                                        <div className="flex items-center gap-2">
                                            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                                            <span>REC</span>
                                        </div>
                                        {localSetter === 'REC' && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                                    </button>
                                </div>
                            )}

                            <p className="text-[10px] text-slate-400 mt-2">
                                Campo opcional. Se incluye automáticamente en el informe de oportunidades de Excel/CSV cuando está diligenciado.
                            </p>
                        </div>
                    </div>
                </div>

                {/* Seller Card (New) */}
                <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
                    {ownerSellerName && (
                        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 flex items-center gap-4">
                            <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-sm text-blue-600">
                                <User className="w-6 h-6" />
                            </div>
                            <div>
                                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Vendedor Asignado</p>
                                <p className="text-lg font-bold text-slate-900">{ownerSellerName}</p>
                            </div>
                        </div>
                    )}
                    {reporterName && (
                        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 flex items-center gap-4">
                            <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-sm text-emerald-600">
                                <User className="w-6 h-6" />
                            </div>
                            <div>
                                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Reportado por</p>
                                <p className="text-lg font-bold text-slate-900">{reporterName}</p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <LossReasonModal
                isOpen={isLossReasonModalOpen}
                onClose={() => {
                    setIsLossReasonModalOpen(false);
                    setPendingPhaseId(null);
                }}
                onConfirm={confirmLossReason}
                isB2C={isB2CForLossReasons}
            />

            {isAccountModalOpen && effectiveAccount && (
                <AccountModal
                    isOpen={isAccountModalOpen}
                    onClose={() => setIsAccountModalOpen(false)}
                    account={effectiveAccount as LocalCuenta}
                />
            )}
        </div>
    );
}

function ProductsTab({ opportunityId }: { opportunityId: string }) {
    const { opportunities, updateOpportunity } = useOpportunities();
    const opportunity = opportunities?.find(o => o.id === opportunityId);
    const { quotes, updateQuote } = useQuotes(opportunityId);
    const account = useLiveQuery(async () => opportunity?.account_id ? db.accounts.get(opportunity.account_id) : undefined, [opportunity?.account_id]);

    // 1. State for User Selection
    const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);

    // 2. Determine "Active" quote (Winner, Selected, Amount match, or Latest)
    const sortedQuotes = useMemo(() => {
        return [...(quotes || [])].sort((a, b) =>
            new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
        );
    }, [quotes]);

    const effectiveQuote = resolveActiveQuote(quotes, opportunity?.amount, selectedQuoteId);

    const { items: quoteItems } = useQuoteItems(effectiveQuote?.id);

    const itemsToShow = (quoteItems && quoteItems.length > 0)
        ? quoteItems
        : (opportunity?.items || []);

    // Effect: Synchronize opportunity amount with effective quote whenever quote changes
    useEffect(() => {
        if (effectiveQuote && opportunity && Math.abs((effectiveQuote.total_amount || 0) - (opportunity.amount || 0)) > 0.01) {
            updateOpportunity(opportunityId, { amount: effectiveQuote.total_amount });
        }
    }, [effectiveQuote?.id, effectiveQuote?.total_amount, opportunity?.id, opportunity?.amount, opportunityId, updateOpportunity]);

    if (!effectiveQuote && itemsToShow.length === 0) {
        return (
            <div className="text-center py-12 bg-white rounded-xl border border-slate-200 text-slate-400">
                No hay productos asociados. Agregue productos en el asistente o cree una cotización.
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                <div className="flex items-center gap-4">
                    <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                        <Package className="w-5 h-5" />
                    </div>
                    <div>
                        <h3 className="font-bold text-slate-800 leading-tight">
                            Productos
                        </h3>
                        <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-slate-500">Viendo cotización:</span>
                            {/* Quote Selector Dropdown */}
                            {quotes && quotes.length > 0 ? (
                                <div className="min-w-[210px] max-w-[300px]">
                                    <SearchableSelect
                                        compact
                                        allowClear={false}
                                        value={effectiveQuote?.id || ''}
                                        onChange={async (qId) => {
                                            if (!qId) return;
                                            setSelectedQuoteId(qId);
                                            const selected = quotes?.find(q => q.id === qId);
                                            if (selected && opportunity) {
                                                await updateOpportunity(opportunityId, { amount: selected.total_amount });
                                                await updateQuote(selected.id, { updated_at: new Date().toISOString() });
                                            }
                                        }}
                                        placeholder="Seleccionar cotización..."
                                        searchPlaceholder="Buscar cotización..."
                                        triggerClassName="min-h-0 h-7 text-xs font-bold text-blue-600 bg-blue-50 border-blue-100 rounded-md px-2 py-1"
                                        options={sortedQuotes.map(q => ({
                                            value: q.id,
                                            label: `${q.numero_cotizacion} ${q.status === 'WINNER' ? '(Ganadora)' : ''} - ${new Date(q.updated_at || 0).toLocaleDateString()}`.trim(),
                                        }))}
                                    />
                                </div>
                            ) : (
                                <span className="text-xs text-slate-400 font-medium">Borrador Original</span>
                            )}
                        </div>
                    </div>
                </div>

                {effectiveQuote && (
                    <Link
                        href={`/oportunidades/${opportunityId}/cotizaciones/${effectiveQuote.id}`}
                        className="text-sm bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700 transition-colors"
                    >
                        Editar en Cotizador
                    </Link>
                )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                        <tr>
                            <th className="px-4 py-3">Descripción</th>
                            <th className="px-4 py-3 text-center">Cant.</th>
                            <th className="px-4 py-3 text-right">Unitario</th>
                            <th className="px-4 py-3 text-center">Dcto. %</th>
                            <th className="px-4 py-3 text-right">Subtotal</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {itemsToShow.map((item: any) => {
                            const unitPrice = item.precio_unitario || item.precio || 0;
                            const discount = item.discount_pct || 0;
                            const effectiveSubtotal = item.subtotal || (item.cantidad * unitPrice * (1 - discount / 100));

                            return (
                                <tr key={item.id || item.product_id}>
                                    <td className="px-4 py-3 font-medium text-slate-900 min-w-[300px] max-w-sm">
                                        <div className="leading-snug break-words sm:line-clamp-2" title={item.descripcion_linea || item.nombre}>
                                            {item.descripcion_linea || item.nombre}
                                        </div>
                                    </td>
                                    <td className="px-4 py-3 text-center text-slate-600">{item.cantidad}</td>
                                    <td className="px-4 py-3 text-right text-slate-600">
                                        <div>${formatNumberCO(unitPrice)}</div>
                                        <div className="text-[10px] text-slate-400 font-medium">
                                            {getPriceClarification(account?.canal_id, effectiveQuote?.currency_id === 'USD', item.producto_id === null)}
                                        </div>
                                    </td>
                                    <td className="px-4 py-3 text-center text-slate-600 font-medium">
                                        {discount > 0 ? (
                                            <span className="text-emerald-600">-{discount}%</span>
                                        ) : (
                                            <span className="text-slate-400">0%</span>
                                        )}
                                    </td>
                                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                                        ${formatNumberCO(effectiveSubtotal)}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                    <tfoot className="bg-slate-50 font-bold border-t border-slate-200">
                        <tr>
                            <td colSpan={4} className="px-4 py-3 text-right text-slate-500">
                                <div>Total</div>
                                <div className="text-[10px] text-slate-400 font-normal">Subtotal neto (sin IVA)</div>
                            </td>
                            <td className="px-4 py-3 text-right text-blue-600 text-lg">
                                ${formatNumberCO(
                                    itemsToShow.reduce((acc: number, item: any) =>
                                        acc + (item.subtotal || (item.cantidad * (item.precio_unitario || item.precio || 0) * (1 - (item.discount_pct || 0) / 100))), 0
                                    )
                                )}
                            </td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>
    );
}

function QuotesTab({ opportunityId, currency }: { opportunityId: string, currency: string }) {
    const { quotes, createQuote, markAsWinner, deleteQuote } = useQuotes(opportunityId);
    const [isCreating, setIsCreating] = useState(false);
    const [processingId, setProcessingId] = useState<string | null>(null);

    // Modal State
    const [modalAction, setModalAction] = useState<{ type: 'GENERATE' | 'DELETE', data: any } | null>(null);
    const [isActionLoading, setIsActionLoading] = useState(false);

    const handleCreate = async () => {
        setIsCreating(true);
        try {
            const newId = await createQuote(opportunityId, { currency_id: currency });
            window.location.href = `/oportunidades/${opportunityId}/cotizaciones/${newId}`;
        } catch (e) {
            console.error(e);
            setIsCreating(false);
        }
    };

    const handleMarkWinner = (quote: any) => {
        setModalAction({ type: 'GENERATE', data: quote });
    };

    const handleDelete = (quote: any) => {
        setModalAction({ type: 'DELETE', data: quote });
    };

    const executeAction = async () => {
        if (!modalAction) return;
        setIsActionLoading(true);
        try {
            if (modalAction.type === 'GENERATE') {
                setProcessingId(modalAction.data.id);
                // @ts-ignore
                await markAsWinner(modalAction.data.id);
            } else if (modalAction.type === 'DELETE') {
                await deleteQuote(modalAction.data.id);
            }
            setModalAction(null);
        } catch (e) {
            console.error(e);
        } finally {
            setIsActionLoading(false);
            setProcessingId(null);
        }
    };

    const checkSapReady = (q: any) => {
        // Validation logic matching SapDataEditor
        return q.fecha_facturacion && q.tipo_facturacion && q.orden_compra;
    };

    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center bg-blue-50 p-4 rounded-lg border border-blue-100">
                <div>
                    <h3 className="font-bold text-blue-900">Cotizaciones</h3>
                    <p className="text-sm text-blue-700">Gestiona las propuestas comerciales para este negocio.</p>
                </div>
                <button
                    onClick={handleCreate}
                    disabled={isCreating}
                    className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 flex items-center gap-2"
                >
                    <Plus className="w-4 h-4" />
                    {isCreating ? "Creando..." : "Nueva Cotización"}
                </button>
            </div>

            {(!quotes || quotes.length === 0) ? (
                <div className="text-center py-12 text-slate-400">
                    No hay cotizaciones aún. Crea la primera.
                </div>
            ) : (
                <div className="grid gap-4">
                    {[...quotes].sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()).map(q => {
                        const isReady = checkSapReady(q);
                        const isProcessing = processingId === q.id;

                        return (
                            <div key={q.id} className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm hover:border-blue-400 flex justify-between group relative overflow-hidden">
                                <button
                                    onClick={(e) => {
                                        e.preventDefault();
                                        handleDelete(q);
                                    }}
                                    className="absolute top-2 right-2 p-1.5 text-slate-300 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all z-10 opacitiy-0 group-hover:opacity-100"
                                    title="Eliminar Cotización"
                                >
                                    <Trash2 className="w-4 h-4" />
                                </button>

                                <Link href={`/oportunidades/${opportunityId}/cotizaciones/${q.id}`} className="flex-1">
                                    <div className="flex items-center gap-3">
                                        <h4 className="font-bold text-slate-800 hover:text-blue-600 transition-colors">{q.numero_cotizacion}</h4>
                                        <span className={cn(
                                            "text-[10px] font-bold px-2 py-0.5 rounded-full uppercase",
                                            q.status === 'WINNER' ? "bg-green-100 text-green-700" :
                                                q.status === 'REJECTED' ? "bg-red-100 text-red-700" :
                                                    "bg-slate-100 text-slate-600"
                                        )}>
                                            {q.status === 'WINNER' ? 'Ganada / Pedido' : q.status}
                                        </span>
                                        {q.is_winner && <Check className="w-4 h-4 text-green-600" />}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        Creada el {formatColombiaDate(q.updated_at || new Date(), "dd/MM/yyyy")}
                                    </p>
                                </Link>

                                <div className="text-right flex flex-col items-end gap-2 pr-6">
                                    <p className="font-bold text-slate-900 text-lg">
                                        {q.currency_id} {formatNumberCO(q.total_amount)}
                                    </p>

                                    {q.status !== 'WINNER' && q.status !== 'REJECTED' && (
                                        <div className="flex items-center gap-2">
                                            {isReady ? (
                                                <button
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        handleMarkWinner(q);
                                                    }}
                                                    disabled={isProcessing}
                                                    className="bg-green-600 hover:bg-green-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 transition-colors disabled:opacity-50"
                                                >
                                                    {isProcessing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Truck className="w-3 h-3" />}
                                                    Generar Pedido
                                                </button>
                                            ) : (
                                                <div className="flex items-center gap-1 text-[10px] text-orange-500 bg-orange-50 px-2 py-1 rounded-md" title="Complete los campos en la pestaña Datos SAP">
                                                    <AlertCircle className="w-3 h-3" />
                                                    Incompleta para SAP
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <ConfirmationModal
                isOpen={!!modalAction}
                onClose={() => setModalAction(null)}
                onConfirm={executeAction}
                title={modalAction?.type === 'GENERATE' ? "Generar Pedido" : "Eliminar Cotización"}
                message={modalAction?.type === 'GENERATE'
                    ? `¿Confirmas que deseas generar el pedido para la cotización ${modalAction.data.numero_cotizacion}? Esto cerrará las demás cotizaciones.`
                    : `¿Confirmas que deseas eliminar la cotización ${modalAction?.data.numero_cotizacion}? Esta acción no se puede deshacer.`}
                confirmLabel={modalAction?.type === 'GENERATE' ? "Generar Pedido" : "Eliminar"}
                variant={modalAction?.type === 'GENERATE' ? 'info' : 'danger'}
                isLoading={isActionLoading}
            />
        </div>
    );
}

function ActivitiesTab({ opportunityId, accountId }: { opportunityId: string, accountId?: string }) {
    const { activities, createActivity, updateActivity, toggleComplete } = useActivities({ opportunity_id: opportunityId });
    const { user: viewerUser, role: viewerRole } = useCurrentUser();
    const viewerId = viewerUser?.id || null;
    const [isModalOpen, setIsModalOpen] = useState(false);

    // En línea: traer del servidor TODAS las actividades de esta oportunidad (la copia local solo
    // tiene las 3.000 más recientes). Sin conexión se muestra lo que haya en la copia local.
    useEffect(() => {
        if (!opportunityId || !viewerRole || typeof navigator === 'undefined' || !navigator.onLine) return;
        hydrateOpportunityActivities(opportunityId, { viewerId, viewerRole, esTienda: isTiendaUser(viewerUser) })
            .catch(err => console.warn('[ActivitiesTab] No se pudieron traer las actividades del servidor:', err));
    }, [opportunityId, viewerId, viewerRole, viewerUser?.es_tienda]);
    const [selectedActivity, setSelectedActivity] = useState<LocalActivity | null>(null);
    const { opportunities } = useOpportunities();

    // After completing an activity: open it in place ("Ver actividad") and/or schedule the next follow-up (B2C)
    const { requestFollowUp, resetFollowUp, followUpElement } = useActivityFollowUp({
        createActivity,
        onViewActivity: (act) => {
            const full = activities?.find(a => a.id === act.id) || (act as LocalActivity);
            setSelectedActivity(full);
            setIsModalOpen(true);
        }
    });
    const handleToggleComplete = async (act: LocalActivity) => {
        const willComplete = !act.is_completed;
        try {
            await toggleComplete(act.id, willComplete);
        } catch (error) {
            console.error('[Actividades] No se pudo cambiar el estado de la actividad:', error);
            alert(`No se pudo ${willComplete ? 'completar' : 'reabrir'} la actividad: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        if (willComplete) requestFollowUp(act);
        else resetFollowUp(act.id);
    };

    const visibleActivities = activitiesVisibleToViewer(activities, viewerRole, viewerId, viewerUser);
    const sortedActivities = visibleActivities.slice().sort((a, b) => new Date(b.fecha_inicio).getTime() - new Date(a.fecha_inicio).getTime());

    // Catalogs
    const classifications = useLiveQuery(() => db.activityClassifications.toArray().then(arr => arr.filter(c => !c.is_deleted)), []) || [];
    const subclassifications = useLiveQuery(() => db.activitySubclassifications.toArray().then(arr => arr.filter(s => !s.is_deleted)), []) || [];

    // PROACTIVE LOAD: If catalogs are empty, fetch them directly from Supabase
    useEffect(() => {
        if (classifications.length === 0 && navigator.onLine) {
            void hydrateActivityCatalogsFromSupabase();
        }
    }, [classifications.length]);

    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center bg-blue-50 p-4 rounded-lg border border-blue-100">
                <div>
                    <h3 className="font-bold text-blue-900">Actividades</h3>
                    <p className="text-sm text-blue-700">Gestiona tareas y eventos para esta oportunidad.</p>
                </div>
                <button
                    onClick={() => setIsModalOpen(true)}
                    className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 flex items-center gap-2"
                >
                    <Plus className="w-4 h-4" />
                    Nueva Actividad
                </button>
            </div>

            {(!sortedActivities || sortedActivities.length === 0) ? (
                <div className="text-center py-12 bg-white rounded-xl border border-slate-200 text-slate-400">
                    <div className="flex justify-center mb-3">
                        <CalendarIcon className="w-10 h-10 text-slate-200" />
                    </div>
                    No hay actividades programadas. <br />
                    Crea una tarea o evento para dar seguimiento.
                </div>
            ) : (
                <div className="grid gap-4">
                    {sortedActivities.map((act) => {
                        const isOverdue = isDateOverdue(act.fecha_inicio) && !act.is_completed;

                        // Resolve Names (Robust matching using String conversion for type-safety)
                        const clsName = classifications.find(c => String(c.id) === String(act.clasificacion_id))?.nombre;
                        const subName = subclassifications.find(s => String(s.id) === String(act.subclasificacion_id))?.nombre;

                        return (
                            <a
                                key={act.id}
                                href={`/actividades?id=${act.id}`}
                                onClick={(e) => handleEntityLinkClick(e, `/actividades?id=${act.id}`, () => {
                                    setSelectedActivity(act);
                                    setIsModalOpen(true);
                                })}
                                className={cn(
                                    "group p-4 bg-white rounded-2xl border transition-all hover:shadow-md cursor-pointer block no-underline text-inherit",
                                    act.is_completed
                                        ? "border-slate-100 opacity-75"
                                        : isOverdue
                                            ? "border-red-200 bg-red-50/30 hover:border-red-300 hover:shadow-red-100"
                                            : act.tipo_actividad === 'TAREA'
                                                ? "border-emerald-200 hover:border-emerald-300 hover:shadow-emerald-100"
                                                : "border-blue-200 hover:border-blue-300 hover:shadow-blue-100"
                                )}
                            >
                                <div className="flex items-start gap-4">
                                    <button
                                        onClick={(e) => {
                                            // El botón está dentro de un <a href>: sin preventDefault el navegador
                                            // sigue el enlace (recarga /actividades?id=...) y la actividad no queda completada.
                                            e.preventDefault();
                                            e.stopPropagation();
                                            handleToggleComplete(act);
                                        }}
                                        className="mt-1 transition-colors"
                                    >
                                        {act.is_completed ? (
                                            <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                                        ) : isOverdue ? (
                                            <AlertCircle className="w-6 h-6 text-red-500" />
                                        ) : (
                                            <Circle className="w-6 h-6 text-slate-300 hover:text-blue-400" />
                                        )}
                                    </button>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex flex-col sm:flex-row justify-between items-start gap-2">
                                            <div>
                                                <h4 className={cn(
                                                    "font-bold text-lg",
                                                    act.is_completed ? "text-slate-500 line-through" : isOverdue ? "text-red-700" : "text-slate-900"
                                                )}>
                                                    {act.asunto}
                                                </h4>
                                                <div className="flex flex-wrap gap-1 mt-1">
                                                        {clsName && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{clsName}</span>}
                                                        {subName && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200">{subName}</span>}
                                                        {act.prioridad && (
                                                            <span className={cn(
                                                                "text-[10px] font-bold px-1.5 py-0.5 rounded border",
                                                                act.prioridad === 'Alta' ? "bg-red-50 text-red-600 border-red-100" :
                                                                act.prioridad === 'Media' ? "bg-amber-50 text-amber-600 border-amber-100" :
                                                                "bg-blue-50 text-blue-600 border-blue-100"
                                                            )}>
                                                                {act.prioridad}
                                                            </span>
                                                        )}
                                                    </div>
                                                {/* DEBUG INDICATOR */}
                                                {act.clasificacion_id && !clsName && (
                                                    <div className="text-[10px] text-red-500 font-bold mt-1">Error L: {act.clasificacion_id}</div>
                                                )}
                                            </div>
                                            {act.tipo_actividad === 'EVENTO' ? (
                                                <div className={cn(
                                                    "flex items-center gap-2 text-xs font-medium px-2 py-1 rounded-lg",
                                                    isOverdue ? "text-red-600 bg-red-100" : "text-blue-600 bg-blue-50"
                                                )}>
                                                    <Clock className="w-3.5 h-3.5" />
                                                    {formatColombiaDate(act.fecha_inicio, "dd/MM/yyyy p")}
                                                </div>
                                            ) : (
                                                <div className={cn(
                                                    "flex items-center gap-2 text-xs font-medium px-2 py-1 rounded-lg",
                                                    isOverdue ? "text-red-600 bg-red-100" : "text-emerald-600 bg-emerald-50"
                                                )}>
                                                    {isOverdue ? <AlertCircle className="w-3.5 h-3.5" /> : <ListTodo className="w-3.5 h-3.5" />}
                                                    Tarea {act.fecha_inicio && `- ${formatColombiaDate(act.fecha_inicio, "dd/MM/yyyy")}`}
                                                </div>
                                            )}
                                        </div>

                                        {act.descripcion && (
                                            <p className="text-sm text-slate-500 mt-1 line-clamp-2">{act.descripcion}</p>
                                        )}
                                    </div>
                                </div>
                            </a>
                        );
                    })}
                </div>
            )}

            {isModalOpen && (
                <CreateActivityModal
                    onClose={() => {
                        setIsModalOpen(false);
                        setSelectedActivity(null);
                    }}
                    onSubmit={async (data: any) => {
                        console.log("[ActivitiesTab] Modal Submitted Data:", data);
                        if (selectedActivity) {
                            await updateActivity(selectedActivity.id, data);
                            if (data?.is_completed === true && !selectedActivity.is_completed) {
                                requestFollowUp(selectedActivity);
                            }
                        } else {
                            await createActivity(data);
                        }
                        setIsModalOpen(false);
                        setSelectedActivity(null);
                    }}
                    opportunities={opportunities}
                    initialOpportunityId={opportunityId}
                    initialAccountId={accountId}
                    initialData={selectedActivity}
                    onActivityCompleted={(act) => requestFollowUp(act)}
                />
            )}

            {followUpElement}
        </div>
    );
}

function CommissionBadge({ opportunityId }: { opportunityId: string }) {
    const [total, setTotal] = useState<number | null>(null);
    const [currency, setCurrency] = useState('COP');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchCommission = async () => {
            try {
                const { data, error } = await supabase
                    .from('CRM_ComisionLedger')
                    .select('monto_comision, currency_id, tipo_evento')
                    .eq('oportunidad_id', opportunityId);

                if (error || !data || data.length === 0) {
                    setLoading(false);
                    return;
                }

                let sum = 0;
                for (const entry of data) {
                    sum += Number(entry.monto_comision) || 0;
                }
                setTotal(sum);
                setCurrency(data[0].currency_id || 'COP');
            } catch {
                // silently fail
            } finally {
                setLoading(false);
            }
        };
        fetchCommission();
    }, [opportunityId]);

    if (loading || total === null) return null;

    const formatted = new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    }).format(total);

    return (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
                <div className="p-2 bg-emerald-100 text-emerald-600 rounded-xl">
                    <DollarSign className="w-5 h-5" />
                </div>
                <div>
                    <p className="text-xs font-bold text-emerald-600 uppercase tracking-wider">Comision Devengada</p>
                    <p className="text-lg font-bold text-emerald-800">{formatted}</p>
                </div>
            </div>
            <Link href="/comisiones/ledger" className="text-xs font-bold text-emerald-700 hover:underline">
                Ver detalle
            </Link>
        </div>
    );
}
