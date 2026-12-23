"use client";

import { Fragment, Suspense, useEffect, useState, useMemo, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useActivities, LocalActivity } from '@/lib/hooks/useActivities';
import { useInfiniteScroll } from '@/lib/hooks/useInfiniteScroll';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getActiveLocalUserId, useActiveDatabaseVersion } from '@/lib/db';
import { useCurrentUser } from '@/lib/hooks/useCurrentUser';
import { hasPermission } from '@/lib/permissions';
import { canViewAllAccountsContactsOpportunities } from '@/lib/sellerVisibility';
import { isTiendaUser } from '@/lib/tiendaVisibility';
import {
    Calendar as CalendarIcon,
    ChevronLeft,
    ChevronRight,
    Plus,
    Clock,
    CheckCircle2,
    Circle,
    Building2,
    ListTodo,
    Filter,
    Loader2,
    Search,
    Zap,
    Briefcase,
    User as UserIcon,
    X,
    CheckCircle,
    AlertTriangle,
    Tag
} from 'lucide-react';
import { handleEntityLinkClick } from '@/lib/utils/navigation';

import { cn } from '@/components/ui/utils';
import { CreateActivityModal } from '@/components/activities/CreateActivityModal';
import { useActivityFollowUp } from '@/components/activities/ActivityFollowUp';
import { isB2COnlyActivityClassification, userHasB2CAccess } from '@/lib/b2c';
import { getCellphoneSearchDigits, findPhoneMatchesLocal, findPhoneMatchesServer, opportunityMatchesPhone, PhoneSearchMatches } from '@/lib/phoneSearch';
import { supabase } from '@/lib/supabase';
import { hydrateActivitiesForSearch, hydrateActivityById, hydrateAdvisorActivities } from '@/lib/serverHydration';
import { countScopedOverdueActivities } from '@/lib/activityOverdue';
import { activityListHref, activityModalUrlDecision, mergeActivityListSearchParams, type ActivityListUrlState } from '@/lib/activityListParams';
import { sortActivities, splitUpToDateSections } from '@/lib/activityAgendaSections';
import { matchesSearchTokens } from '@/lib/utils';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { UserPickerFilter } from '@/components/cuentas/UserPickerFilter';
import { buildOpportunityCategoryMatcher, collectOpportunityCategoryOptions } from '@/lib/activityOpportunityCategory';

type ActivityView = 'agenda' | 'month' | 'all';
type ActivityStatus = 'all' | 'completed' | 'pending' | 'overdue';

async function loadDeepLinkedActivity(
    id: string,
    viewer: { viewerId: string | null; viewerRole: string | null; esTienda?: boolean }
): Promise<LocalActivity | null> {
    try {
        const local = await db.activities.get(id);
        if (local) {
            if (viewer.esTienda && viewer.viewerId && local.user_id !== viewer.viewerId) return null;
            return local;
        }
    } catch (error) {
        console.warn('[ActivitiesPage] local DB fetch failed', error);
    }
    if (!viewer.viewerRole) return null;
    try {
        await hydrateActivityById(id, { viewerId: viewer.viewerId, viewerRole: viewer.viewerRole, esTienda: viewer.esTienda });
        return (await db.activities.get(id)) || null;
    } catch (error) {
        console.warn('[ActivitiesPage] no se pudo traer la actividad del servidor', error);
        return null;
    }
}

function ActivitiesContent() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const { activities, createActivity, updateActivity, toggleComplete } = useActivities();
    const { user, role } = useCurrentUser();
    const tiendaScoped = isTiendaUser(user);
    const canViewAll = (hasPermission(role, 'view_all_activities') || canViewAllAccountsContactsOpportunities(user)) && !tiendaScoped;
    const { requestFollowUp, resetFollowUp, followUpElement } = useActivityFollowUp({ createActivity });

    // Completing an activity: offer to schedule the next follow-up (B2C) right away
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

    // Keep active user id and db version across quick session/token revalidations to prevent calendar flickers
    const activeUserId = user?.id || getActiveLocalUserId();
    const dbVersion = useActiveDatabaseVersion();

    // Load collaborators to know which opportunities the user collaborates in
    const userCollaborations = useLiveQuery(
        () => activeUserId ? db.opportunityCollaborators.where('usuario_id').equals(activeUserId).toArray() : [],
        [activeUserId, dbVersion]
    ) || [];

    const collaborativeOppIds = useMemo(() => {
        return new Set(userCollaborations.map(c => c.oportunidad_id));
    }, [userCollaborations]);



    // Catalogs
    const classifications = useLiveQuery(() => db.activityClassifications.toArray().then(arr => arr.filter(c => !c.is_deleted)), [activeUserId, dbVersion]) || [];
    const subclassifications = useLiveQuery(() => db.activitySubclassifications.toArray().then(arr => arr.filter(s => !s.is_deleted)), [activeUserId, dbVersion]) || [];

// Catalogs are managed by global sync

    const [selectedDate, setSelectedDate] = useState(new Date());
    const [view, setView] = useState<ActivityView>(() => {
        const fromUrl = searchParams.get('view');
        if (fromUrl) return fromUrl as ActivityView;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return (new URLSearchParams(saved).get('view') as ActivityView | null) || 'agenda';
        }
        return 'agenda';
    });
    const [agendaDateMode, setAgendaDateMode] = useState<'up_to' | 'exact'>(() => {
        const fromUrl = searchParams.get('dateMode');
        if (fromUrl === 'exact' || fromUrl === 'up_to') return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) {
                const val = new URLSearchParams(saved).get('dateMode');
                if (val === 'exact' || val === 'up_to') return val;
            }
        }
        return 'up_to';
    });
    const [omitCompleted, setOmitCompleted] = useState<boolean>(() => {
        const fromUrl = searchParams.get('omitCompleted');
        if (fromUrl !== null) return fromUrl === 'true';
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) {
                const val = new URLSearchParams(saved).get('omitCompleted');
                if (val !== null) return val === 'true';
            }
        }
        return true;
    });
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [selectedActivity, setSelectedActivity] = useState<LocalActivity | null>(null);

    // Filters
    const [searchQuery, setSearchQuery] = useState(() => {
        const fromUrl = searchParams.get('search');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('search') || "";
        }
        return "";
    });
    const debouncedSearchQuery = useDebounce(searchQuery, 400);
    const [filterType, setFilterType] = useState<string>(() => {
        const fromUrl = searchParams.get('type');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('type') || "";
        }
        return "";
    });
    const [filterClassification, setFilterClassification] = useState<string>(() => {
        const fromUrl = searchParams.get('classification');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('classification') || "";
        }
        return "";
    });
    const [filterSubclassification, setFilterSubclassification] = useState<string>(() => {
        const fromUrl = searchParams.get('subclassification');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('subclassification') || "";
        }
        return "";
    });

    // NEW Filters
    const [filterUser, setFilterUser] = useState<string>(() => {
        const fromUrl = searchParams.get('user');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('user') || "";
        }
        return "";
    });
    // Responsable: dueño de la oportunidad (o de la cuenta, si no hay oportunidad) de la actividad
    const [filterOwner, setFilterOwner] = useState<string>(() => {
        const fromUrl = searchParams.get('owner');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('owner') || "";
        }
        return "";
    });
    // Ambos filtros admiten varios asesores: se guardan como ids separados por coma (en la URL, ?user=a,b)
    const filterUserIds = useMemo(() => filterUser.split(',').filter(Boolean), [filterUser]);
    const filterOwnerIds = useMemo(() => filterOwner.split(',').filter(Boolean), [filterOwner]);
    const [filterStatus, setFilterStatus] = useState<ActivityStatus>(() => {
        const fromUrl = searchParams.get('status');
        if (fromUrl) return (fromUrl as any);
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return (new URLSearchParams(saved).get('status') as any) || 'all';
        }
        return 'all';
    });
    const [filterChannel, setFilterChannel] = useState<string>(() => {
        const fromUrl = searchParams.get('channel');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('channel') || "";
        }
        return "";
    });
    // Categoría de la oportunidad vinculada. Vacío = todas.
    const [filterCategory, setFilterCategory] = useState<string>(() => {
        const fromUrl = searchParams.get('category');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('category') || "";
        }
        return "";
    });

    const [filterDateFrom, setFilterDateFrom] = useState<string>(() => {
        const fromUrl = searchParams.get('dateFrom');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('dateFrom') || "";
        }
        return "";
    });
    const [filterDateTo, setFilterDateTo] = useState<string>(() => {
        const fromUrl = searchParams.get('dateTo');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_actividades_state');
            if (saved) return new URLSearchParams(saved).get('dateTo') || "";
        }
        return "";
    });
    const [sortOrder, setSortOrder] = useState<'soonest' | 'latest' | 'title' | 'title_desc'>(() => {
        const fromUrl = searchParams.get('order');
        if (fromUrl === 'latest' || fromUrl === 'title' || fromUrl === 'title_desc' || fromUrl === 'soonest') return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = new URLSearchParams(sessionStorage.getItem('crm_actividades_state') || '').get('order');
            if (saved === 'latest' || saved === 'title' || saved === 'title_desc' || saved === 'soonest') return saved;
        }
        return 'soonest';
    });
    // Restore state from sessionStorage if navigating from sidebar (empty query)
    useEffect(() => {
        if (typeof window !== 'undefined' && searchParams.toString() === '') {
            const savedState = sessionStorage.getItem('crm_actividades_state');
            if (savedState) {
                const savedParams = new URLSearchParams(savedState);
                savedParams.delete('id');
                const restored = savedParams.toString();
                if (restored) {
                    router.replace(`/actividades?${restored}`, { scroll: false });
                }
            }
        }
    }, [searchParams, router]);

    // Synchronize URL or sessionStorage parameters to state
    useEffect(() => {
        const saved = new URLSearchParams(typeof window !== 'undefined' ? sessionStorage.getItem('crm_actividades_state') || '' : '');
        const user = searchParams.get('user') || saved.get('user') || '';
        const owner = searchParams.get('owner') || saved.get('owner') || '';
        const search = searchParams.get('search') || saved.get('search') || '';
        const type = searchParams.get('type') || saved.get('type') || '';
        const classification = searchParams.get('classification') || saved.get('classification') || '';
        const subclassification = searchParams.get('subclassification') || saved.get('subclassification') || '';
        const status = (searchParams.get('status') || saved.get('status') || 'all') as ActivityStatus;
        const channel = searchParams.get('channel') || saved.get('channel') || '';
        const category = searchParams.get('category') || saved.get('category') || '';
        const dateFrom = searchParams.get('dateFrom') || saved.get('dateFrom') || '';
        const dateTo = searchParams.get('dateTo') || saved.get('dateTo') || '';
        const viewUrl = (searchParams.get('view') || saved.get('view') || 'agenda') as ActivityView;
        const dateMode = (searchParams.get('dateMode') || saved.get('dateMode') || 'up_to') as 'up_to' | 'exact';
        const omit = searchParams.get('omitCompleted') ?? saved.get('omitCompleted');

        setFilterUser(user);
        setFilterOwner(owner);
        setSearchQuery(search);
        setFilterType(type);
        setFilterClassification(classification);
        setFilterSubclassification(subclassification);
        setFilterStatus(status);
        setFilterChannel(channel);
        setFilterCategory(category);
        setFilterDateFrom(dateFrom);
        setFilterDateTo(dateTo);
        setView(viewUrl);
        setAgendaDateMode(dateMode);
        if (omit !== null) {
            setOmitCompleted(omit === 'true');
        }
    }, [searchParams]);

    const listUrlState = useMemo<ActivityListUrlState>(() => ({
        view,
        searchQuery,
        filterType,
        filterClassification,
        filterSubclassification,
        filterUser,
        filterOwner,
        filterStatus,
        filterChannel,
        filterCategory,
        filterDateFrom,
        filterDateTo,
        sortOrder,
        agendaDateMode,
        omitCompleted,
    }), [view, searchQuery, filterType, filterClassification, filterSubclassification, filterUser, filterOwner, filterStatus, filterChannel, filterCategory, filterDateFrom, filterDateTo, sortOrder, agendaDateMode, omitCompleted]);

    const listSearch = useMemo(() => {
        const merged = mergeActivityListSearchParams(new URLSearchParams(searchParams.toString()), listUrlState, undefined);
        merged.delete('id');
        return merged.toString();
    }, [searchParams, listUrlState]);

    const pinnedUrlActivityIdRef = useRef<string | null | undefined>(undefined);
    const ignoreStaleUrlIdRef = useRef(false);
    const deepLinkTaskRef = useRef<{ id: string; promise: Promise<LocalActivity | null> } | null>(null);

    // Sync all filters to URL to persist across "back" navigations.
    // Lee la URL viva y el id fijado por el modal: un replace atrasado no puede
    // borrar ?id= ni los filtros (user, estado, etc.).
    useEffect(() => {
        const timer = setTimeout(() => {
            const live = new URLSearchParams(window.location.search);
            const params = mergeActivityListSearchParams(live, listUrlState, pinnedUrlActivityIdRef.current);

            const storageParams = new URLSearchParams(params);
            storageParams.delete('id');
            const storageQuery = storageParams.toString();
            if (storageQuery) {
                sessionStorage.setItem('crm_actividades_state', storageQuery);
            } else if (live.toString() !== '') {
                sessionStorage.removeItem('crm_actividades_state');
            }

            const normalize = (value: URLSearchParams) => {
                const copy = new URLSearchParams(value);
                copy.sort();
                return copy.toString();
            };

            if (normalize(live) !== normalize(params)) {
                const queryString = params.toString();
                const query = queryString ? `?${queryString}` : window.location.pathname;
                router.replace(query.startsWith('?') ? `${window.location.pathname}${query}` : query, { scroll: false });
            }
        }, 500);
        return () => clearTimeout(timer);
    }, [listUrlState, searchParams, router]);

    // Performance: Display limit for pagination
    const [displayLimit, setDisplayLimit] = useState(20);

    // Hook data for filters
    const accounts = useLiveQuery(() => db.accounts.toArray(), [activeUserId, dbVersion]) || [];
    const opportunities = useLiveQuery(() => db.opportunities.toArray(), [activeUserId, dbVersion]) || [];
    const contacts = useLiveQuery(() => db.contacts.toArray(), [activeUserId, dbVersion]) || [];
    const opportunityCategoryOptions = collectOpportunityCategoryOptions(opportunities);

    // Búsqueda por celular: la copia local no trae todos los contactos, así que en línea también se
    // consulta en Supabase (con la sesión del usuario, respeta RLS) qué cuentas/contactos tienen ese celular.
    const [serverPhoneMatches, setServerPhoneMatches] = useState<{ digits: string; matches: PhoneSearchMatches } | null>(null);
    useEffect(() => {
        const digits = getCellphoneSearchDigits(debouncedSearchQuery);
        if (!digits || typeof navigator === 'undefined' || !navigator.onLine) return;
        let cancelled = false;
        findPhoneMatchesServer(supabase, digits)
            .then(matches => { if (!cancelled) setServerPhoneMatches({ digits, matches }); })
            .catch(err => console.warn('[ActivitiesPage] phone lookup failed', err));
        return () => { cancelled = true; };
    }, [debouncedSearchQuery]);

    // Búsqueda por texto (nombre, POT, cuenta, asunto): en línea también se busca en Supabase, porque la
    // copia local solo tiene las 3.000 actividades más recientes. Lo encontrado se guarda localmente y
    // los filtros de la pantalla (canal, estado, fechas, permisos) se aplican igual que siempre.
    const [isSearchingServer, setIsSearchingServer] = useState(false);
    useEffect(() => {
        const text = debouncedSearchQuery.trim();
        if (text.length < 3 || !role || typeof navigator === 'undefined' || !navigator.onLine) return;
        let cancelled = false;
        Promise.resolve()
            .then(() => {
                if (cancelled) return 0;
                setIsSearchingServer(true);
                return hydrateActivitiesForSearch(text, { viewerId: user?.id || null, viewerRole: role, esTienda: tiendaScoped });
            })
            .catch(err => console.warn('[ActivitiesPage] server search failed', err))
            .finally(() => { if (!cancelled) setIsSearchingServer(false); });
        return () => { cancelled = true; };
    }, [debouncedSearchQuery, role, user?.id, tiendaScoped]);


    const lastProcessedUrlIdRef = useRef<string | null>(null);

    const activityHref = (activityId: string) => activityListHref(activityId, listSearch);

    const openActivityModal = (act: LocalActivity) => {
        ignoreStaleUrlIdRef.current = false;
        pinnedUrlActivityIdRef.current = act.id;
        lastProcessedUrlIdRef.current = act.id;
        setSelectedActivity(act);
        setIsModalOpen(true);
        const params = new URLSearchParams(window.location.search);
        params.set('id', act.id);
        const query = params.toString();
        router.replace(query ? `${window.location.pathname}?${query}` : window.location.pathname, { scroll: false });
    };

    const closeActivityModal = () => {
        ignoreStaleUrlIdRef.current = true;
        pinnedUrlActivityIdRef.current = null;
        lastProcessedUrlIdRef.current = null;
        setIsModalOpen(false);
        setSelectedActivity(null);
        const params = new URLSearchParams(window.location.search);
        params.delete('id');
        const query = params.toString();
        router.replace(query ? `${window.location.pathname}?${query}` : window.location.pathname, { scroll: false });
    };

    useEffect(() => {
        const onPopState = () => {
            const id = new URLSearchParams(window.location.search).get('id');
            ignoreStaleUrlIdRef.current = false;
            if (!id) {
                pinnedUrlActivityIdRef.current = null;
                lastProcessedUrlIdRef.current = null;
                setIsModalOpen(false);
                setSelectedActivity(null);
                return;
            }
            pinnedUrlActivityIdRef.current = id;
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, []);




    // Reset display limit when search or filters change to improve perceived performance
    useEffect(() => {
        setDisplayLimit(20);
    }, [debouncedSearchQuery, filterType, filterClassification, filterSubclassification, filterUser, filterOwner, filterStatus, filterChannel, filterCategory, filterDateFrom, filterDateTo]);

    const handlePrev = () => {
        const newDate = new Date(selectedDate);
        if (view === 'month') {
            newDate.setDate(1);
            newDate.setMonth(newDate.getMonth() - 1);
        } else {
            newDate.setDate(newDate.getDate() - 1);
        }
        setSelectedDate(newDate);
    };

    const handleNext = () => {
        const newDate = new Date(selectedDate);
        if (view === 'month') {
            newDate.setDate(1);
            newDate.setMonth(newDate.getMonth() + 1);
        } else {
            newDate.setDate(newDate.getDate() + 1);
        }
        setSelectedDate(newDate);
    };

    // Filter Options Logic
    const canSeeB2CClassifications = userHasB2CAccess(user);
    const availableClassifications = useMemo(() => {
        // 'SETTER' / 'Cliente frecuente' are B2C-only classifications
        const visible = canSeeB2CClassifications
            ? classifications
            : classifications.filter(c => !isB2COnlyActivityClassification(c.nombre) || String(c.id) === String(filterClassification));
        if (!filterType) return visible;
        return visible.filter(c => c.tipo_actividad === filterType);
    }, [classifications, filterType, canSeeB2CClassifications, filterClassification]);

    const availableSubclassifications = useMemo(() => {
        if (!filterClassification) return [];
        return subclassifications.filter(s => s.clasificacion_id === Number(filterClassification));
    }, [subclassifications, filterClassification]);

    // PERF FIX: Apply global filters once, then derive views from the result
    const globallyFilteredActivities = useMemo(() => {
        const sourceActivities = activities || [];
        if (sourceActivities.length === 0) return [];
        // Búsqueda por celular: cuentas y contactos cuyo teléfono coincide (solo el número, sin indicativo)
        const queryDigits = getCellphoneSearchDigits(debouncedSearchQuery);
        let phoneMatches: PhoneSearchMatches | null = null;
        if (queryDigits) {
            phoneMatches = findPhoneMatchesLocal(contacts, accounts, queryDigits);
            if (serverPhoneMatches?.digits === queryDigits) {
                serverPhoneMatches.matches.accountIds.forEach(id => phoneMatches!.accountIds.add(id));
                serverPhoneMatches.matches.contactIds.forEach(id => phoneMatches!.contactIds.add(id));
            }
        }

        // Optimize lookup for search matches (O(1) instead of O(N))
        const oppMap = new Map(opportunities.map(o => [o.id, o]));
        const accMap = new Map(accounts.map(a => [a.id, a]));
        const matchesOpportunityCategory = buildOpportunityCategoryMatcher(opportunities, filterCategory);

        const filtered = sourceActivities.filter(act => {
            if (act.is_deleted) return false;

            // Apply role-based filtering: VENDEDOR and similar roles only see their own activities (setter or other users' activities are never shown to the advisor)
            if (!canViewAll) {
                if (!activeUserId) return false; // Prevent leak if identity is genuinely unknown
                if (act.user_id !== activeUserId) {
                    return false;
                }
            }

            // 1. Search Query (Extended to Accounts and Opportunities)
            if (debouncedSearchQuery) {
                const opp = act.opportunity_id ? oppMap.get(act.opportunity_id) : null;
                const acc = act.account_id ? accMap.get(act.account_id) : (opp?.account_id ? accMap.get(opp.account_id) : null);

                // Búsqueda por celular: la cuenta de la actividad (o de su oportunidad) tiene ese celular
                // o alguno de sus contactos; o la oportunidad tiene ligado un contacto con ese celular
                let phoneMatch = false;
                if (phoneMatches) {
                    phoneMatch =
                        (act.account_id ? phoneMatches.accountIds.has(act.account_id) : false) ||
                        (acc ? phoneMatches.accountIds.has(acc.id) : false) ||
                        (opp ? opportunityMatchesPhone(opp, phoneMatches) : false);
                }

                // Por palabras y sin depender de tildes (igual que la búsqueda en el servidor):
                // "pot42202 joswal" o "olga perez" encuentran "POT42202 - Joswal..." / "Olga Pérez".
                const searchMatch =
                    matchesSearchTokens([act.asunto, act.descripcion, acc?.nombre, opp?.nombre], debouncedSearchQuery) ||
                    phoneMatch;

                if (!searchMatch) return false;
            }

            // 2. Type/Classification/Subclassification
            if (filterType && act.tipo_actividad !== filterType) return false;
            if (filterClassification && act.clasificacion_id != filterClassification) return false;
            if (filterSubclassification && act.subclasificacion_id != filterSubclassification) return false;

            // 3. Asignado a (usuario de la actividad)
            if (filterUserIds.length > 0 && !(act.user_id && filterUserIds.includes(act.user_id))) return false;

            // 3b. Responsable: dueño de la oportunidad; si no tiene oportunidad, dueño de la cuenta
            if (filterOwnerIds.length > 0) {
                const opp = act.opportunity_id ? oppMap.get(act.opportunity_id) : null;
                const acc = act.account_id ? accMap.get(act.account_id) : (opp?.account_id ? accMap.get(opp.account_id) : null);
                const ownerId = opp?.owner_user_id || acc?.owner_user_id || null;
                if (!ownerId || !filterOwnerIds.includes(ownerId)) return false;
            }

            // 4. NEW: Estado
            if (omitCompleted && filterStatus !== "completed" && act.is_completed) return false;
            if (filterStatus === "completed" && !act.is_completed) return false;
            if (filterStatus === "pending" && act.is_completed) return false;
            if (filterStatus === "overdue") {
                if (act.is_completed) return false;
                const actDate = new Date(act.fecha_inicio);
                actDate.setHours(0, 0, 0, 0);
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                if (actDate >= today) return false;
            }

            // 7. NEW: Canal
            if (filterChannel) {
                const opp = act.opportunity_id ? oppMap.get(act.opportunity_id) : null;
                const resolvedAccountId = act.account_id || opp?.account_id;
                const acc = resolvedAccountId ? accMap.get(resolvedAccountId) : null;
                const actChannel = acc?.canal_id || "";
                if (actChannel !== filterChannel) return false;
            }

            // Categoría de la oportunidad vinculada. Sin oportunidad o sin categoría no coincide.
            if (!matchesOpportunityCategory(act.opportunity_id)) return false;

            // 8. NEW: Date Range
            if (filterDateFrom) {
                if (new Date(act.fecha_inicio) < new Date(filterDateFrom + "T00:00:00")) return false;
            }
            if (filterDateTo) {
                if (new Date(act.fecha_inicio) > new Date(filterDateTo + "T23:59:59")) return false;
            }

            return true;
        });

        return filtered;
    }, [activities, filterType, filterClassification, filterSubclassification, debouncedSearchQuery, canViewAll, activeUserId, collaborativeOppIds, filterUserIds, filterOwnerIds, filterStatus, omitCompleted, filterChannel, filterCategory, filterDateFrom, filterDateTo, opportunities, accounts, contacts, serverPhoneMatches]);

    // Badge «Atrasadas»: mismo alcance de rol y de «Asignado a» que la lista, sin el filtro de estado.
    // Ignora el estado actual para que el número siga visible al elegir Pendientes o Todos.
    const overdueCount = useMemo(() => countScopedOverdueActivities(activities, {
        canViewAll,
        activeUserId,
        filterUserIds,
    }), [activities, canViewAll, activeUserId, filterUserIds]);

    // Deep linking: abre el modal por ?id= y, si no está en Dexie, la trae del servidor.
    // Va después de los useMemo que dependen de activeUserId: si el efecto lo captura antes,
    // el compilador de React no puede conservar esa memoización.
    useEffect(() => {
        const id = searchParams.get('id');
        const ignoreStaleUrlId = ignoreStaleUrlIdRef.current;
        if (!id) ignoreStaleUrlIdRef.current = false;

        const decision = activityModalUrlDecision({
            urlId: id,
            pinnedActivityId: pinnedUrlActivityIdRef.current,
            ignoreStaleUrlId,
            lastProcessedUrlId: lastProcessedUrlIdRef.current,
            isModalOpen,
        });

        if (decision === 'close') {
            lastProcessedUrlIdRef.current = null;
            pinnedUrlActivityIdRef.current = null;
            setIsModalOpen(false);
            setSelectedActivity(null);
            return;
        }
        if (decision !== 'open' || !id) return;

        pinnedUrlActivityIdRef.current = id;
        const requestedId = id;
        const cached = activities?.find(item => item.id === requestedId) || null;
        let active = true;
        let pending: Promise<LocalActivity | null>;
        if (cached) {
            pending = Promise.resolve(cached);
        } else if (!role) {
            pending = Promise.resolve(null);
        } else if (deepLinkTaskRef.current?.id === requestedId) {
            pending = deepLinkTaskRef.current.promise;
        } else {
            const promise = loadDeepLinkedActivity(requestedId, {
                viewerId: user?.id || activeUserId || null,
                viewerRole: role,
                esTienda: tiendaScoped,
            }).then(act => {
                if (!act && deepLinkTaskRef.current?.id === requestedId) deepLinkTaskRef.current = null;
                return act;
            });
            deepLinkTaskRef.current = { id: requestedId, promise };
            pending = promise;
        }

        pending.then(act => {
            if (!active || pinnedUrlActivityIdRef.current !== requestedId || !act) return;
            lastProcessedUrlIdRef.current = requestedId;
            if (act.fecha_inicio) setSelectedDate(new Date(act.fecha_inicio));
            setSelectedActivity(act);
            setIsModalOpen(true);
        });

        return () => { active = false; };
    }, [searchParams, activities, isModalOpen, role, user?.id, activeUserId, tiendaScoped]);

    // For agenda/all views: filter by selected date + sort
    const filteredActivities = useMemo(() => {
        let result = globallyFilteredActivities;
        // With an explicit "Desde/Hasta" range the range itself defines what is listed: do not also cap it to the selected agenda day
        if (view === 'agenda' && !filterDateFrom && !filterDateTo) {
            const sd = selectedDate.getDate();
            const sm = selectedDate.getMonth();
            const sy = selectedDate.getFullYear();
            const endOfSelectedDay = new Date(sy, sm, sd, 23, 59, 59, 999);

            result = result.filter(act => {
                if (!act.fecha_inicio) return false;
                const actDate = new Date(act.fecha_inicio);
                if (agendaDateMode === 'exact') {
                    return actDate.getDate() === sd && actDate.getMonth() === sm && actDate.getFullYear() === sy;
                }
                // 'up_to': all activities scheduled up to the selected date (including overdue/prior ones)
                return actDate <= endOfSelectedDay;
            });
        }
        return sortActivities(result, sortOrder);
    }, [globallyFilteredActivities, view, selectedDate, agendaDateMode, sortOrder, filterDateFrom, filterDateTo]);

    const dateRangeActive = Boolean(filterDateFrom || filterDateTo);
    const agendaPresentation = useMemo(() => {
        const grouped = view === 'agenda' && agendaDateMode === 'up_to' && !dateRangeActive;
        const sections = grouped ? splitUpToDateSections(filteredActivities, selectedDate) : null;
        const ordered = sections ? sections.flatMap(section => section.items) : filteredActivities;
        const headings = new Map<string, { id: string; title: string; count: number }>();
        sections?.forEach(section => {
            const first = section.items[0];
            if (first) headings.set(first.id, { id: section.id, title: section.title, count: section.items.length });
        });
        return { ordered, headings };
    }, [filteredActivities, view, agendaDateMode, dateRangeActive, selectedDate]);

    const { sentinelRef: activitiesSentinelRef } = useInfiniteScroll({
        loading: false,
        hasMore: agendaPresentation.ordered.length > displayLimit,
        onLoadMore: () => setDisplayLimit(prev => prev + 20),
    });

    // Direct Supabase load when filtering by a specific advisor in /actividades.
    // Pages every non-deleted activity (pending first). Offline keeps the local copy.
    useEffect(() => {
        if (filterUserIds.length === 0 || !canViewAll || typeof navigator === 'undefined' || !navigator.onLine) return;
        let cancelled = false;
        (async () => {
            try {
                await hydrateAdvisorActivities(filterUserIds, {
                    viewerId: user?.id || activeUserId || null,
                    viewerRole: role,
                    viewerEmail: user?.email ?? null,
                    esTienda: tiendaScoped,
                }, { isCancelled: () => cancelled });
            } catch (err) {
                if (!cancelled) console.warn('[ActivitiesPage] Direct advisor activities fetch warning:', err);
            }
        })();
        return () => { cancelled = true; };
    }, [filterUserIds, canViewAll, role, user?.id, user?.email, activeUserId, tiendaScoped]);

    // Filtro por responsable: la copia local puede no tener todas sus oportunidades/actividades,
    // así que en línea se traen de Supabase sus oportunidades y cuentas, y las actividades de estas.
    useEffect(() => {
        if (filterOwnerIds.length === 0 || !canViewAll || typeof navigator === 'undefined' || !navigator.onLine) return;
        let cancelled = false;
        const chunk = <T,>(arr: T[], size: number): T[][] =>
            Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, i * size + size));
        (async () => {
            try {
                const [oppsRes, accsRes] = await Promise.all([
                    supabase.from('CRM_Oportunidades').select('*').in('owner_user_id', filterOwnerIds).order('updated_at', { ascending: false }).limit(1000),
                    supabase.from('CRM_Cuentas').select('*').in('owner_user_id', filterOwnerIds).order('updated_at', { ascending: false }).limit(1000),
                ]);
                if (cancelled) return;
                const opps = (!oppsRes.error && Array.isArray(oppsRes.data)) ? oppsRes.data : [];
                const accs = (!accsRes.error && Array.isArray(accsRes.data)) ? accsRes.data : [];
                if (opps.length) await db.opportunities.bulkPut(opps);
                if (accs.length) await db.accounts.bulkPut(accs);
                const results = await Promise.all([
                    ...chunk(opps.map(o => o.id as string), 100).map(ids =>
                        supabase.from('CRM_Actividades').select('*').in('opportunity_id', ids).eq('is_deleted', false).limit(1000)),
                    ...chunk(accs.map(a => a.id as string), 100).map(ids =>
                        supabase.from('CRM_Actividades').select('*').in('account_id', ids).is('opportunity_id', null).eq('is_deleted', false).limit(1000)),
                ]);
                if (cancelled) return;
                const acts = results.flatMap(r => (!r.error && Array.isArray(r.data)) ? r.data : []);
                if (acts.length) await db.activities.bulkPut(acts as LocalActivity[]);
            } catch (err) {
                console.warn('[ActivitiesPage] Direct owner activities fetch warning:', err);
            }
        })();
        return () => { cancelled = true; };
    }, [filterOwnerIds, canViewAll]);

    // JIT Hydration: Cuando las actividades visibles tienen oportunidad o cuenta
    // que no está en la caché local (por ej. registros más antiguos que el límite
    // inicial de 3.000), las consultamos en Supabase y las guardamos en Dexie para
    // que useLiveQuery las resuelva de inmediato y muestre el badge y el link.
    useEffect(() => {
        if (!filteredActivities || typeof navigator === 'undefined' || !navigator.onLine) return;
        const visible = filteredActivities.slice(0, displayLimit);

        // 1. Oportunidades faltantes
        const oppById = new Map((opportunities || []).map(o => [o.id, o]));
        const missingOppIds = Array.from(new Set(
            visible
                .map(a => a.opportunity_id)
                .filter((id): id is string => Boolean(id) && !oppById.has(id))
        ));

        // 2. Cuentas faltantes (directas o de oportunidades conocidas)
        const knownAccIds = new Set((accounts || []).map(a => a.id));
        const missingAccIds = Array.from(new Set(
            visible
                .flatMap(a => [a.account_id, a.opportunity_id ? oppById.get(a.opportunity_id)?.account_id : undefined])
                .filter((id): id is string => Boolean(id) && !knownAccIds.has(id))
        ));

        if (missingOppIds.length === 0 && missingAccIds.length === 0) return;

        let cancelled = false;

        if (missingOppIds.length > 0) {
            (async () => {
                try {
                    const { data, error } = await supabase
                        .from('CRM_Oportunidades')
                        .select('*')
                        .in('id', missingOppIds);
                    if (!cancelled && data && data.length > 0 && !error) {
                        try {
                            await db.opportunities.bulkPut(data);
                        } catch (putErr) {
                            console.warn('[ActivitiesPage] JIT bulkPut opportunities failed:', putErr);
                        }
                    }
                } catch (fetchErr) {
                    console.warn('[ActivitiesPage] JIT fetch opportunities failed:', fetchErr);
                }
            })();
        }

        if (missingAccIds.length > 0) {
            (async () => {
                try {
                    const { data, error } = await supabase
                        .from('CRM_Cuentas')
                        .select('*')
                        .in('id', missingAccIds);
                    if (!cancelled && data && data.length > 0 && !error) {
                        try {
                            await db.accounts.bulkPut(data);
                        } catch (putErr) {
                            console.warn('[ActivitiesPage] JIT bulkPut accounts failed:', putErr);
                        }
                    }
                } catch (fetchErr) {
                    console.warn('[ActivitiesPage] JIT fetch accounts failed:', fetchErr);
                }
            })();
        }

        return () => { cancelled = true; };
    }, [filteredActivities, displayLimit, opportunities, accounts]);

    // PERF FIX: Pre-group activities by day key for month view (computed once, not 31x)
    const activitiesByDay = useMemo(() => {
        const map = new Map<string, LocalActivity[]>();
        globallyFilteredActivities.forEach(act => {
            const d = new Date(act.fecha_inicio);
            const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
            const arr = map.get(key);
            if (arr) arr.push(act);
            else map.set(key, [act]);
        });
        return map;
    }, [globallyFilteredActivities]);

    const formatRangeDate = (iso: string) => {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    // In the month view the grid shows one month: jump to the month of the range so the range is not shown empty.
    const handleDateRangeChange = (edge: 'from' | 'to', value: string) => {
        if (edge === 'from') setFilterDateFrom(value);
        else setFilterDateTo(value);
        if (view === 'month' && value) {
            const [y, m] = value.split('-').map(Number);
            if (y && m) setSelectedDate(new Date(y, m - 1, 1));
        }
    };

    return (
        <div data-testid="activities-page" className="flex flex-col space-y-4 pb-20">
            {/* Header */}
            <header className="flex flex-col p-6 bg-white rounded-2xl border border-slate-200 shadow-sm gap-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <div className="bg-blue-100 p-3 rounded-xl text-blue-600">
                        <CalendarIcon className="w-6 h-6" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold text-slate-900">Actividades</h1>
                        <p className="text-sm text-slate-500">Planifica tu día y haz seguimiento</p>
                    </div>
                </div>

                <div className="flex flex-col items-end gap-3 w-full md:w-auto mt-4 md:mt-0">
                    {/* Primary Row */}
                    <div className="flex flex-wrap items-center gap-2 w-full justify-end">
                        {/* Search Input */}
                        <div className="relative">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                data-testid="activities-search"
                                placeholder="Buscar por cliente, asunto o celular..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="bg-white border text-slate-600 border-slate-200 font-semibold text-sm rounded-xl pl-9 pr-4 py-2.5 w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                            />
                            {isSearchingServer && (
                                <Loader2 aria-label="Buscando en el servidor" className="w-4 h-4 text-blue-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                            )}
                        </div>

                        {canViewAll && (
                            <>
                                <UserPickerFilter
                                    multiple
                                    selectedUserIds={filterUserIds}
                                    onUsersSelect={(ids) => setFilterUser(ids.join(','))}
                                    placeholder="Asignado a"
                                    selectedPrefix="Asignado a"
                                    testId="activities-assigned-filter"
                                />
                                <UserPickerFilter
                                    multiple
                                    selectedUserIds={filterOwnerIds}
                                    onUsersSelect={(ids) => setFilterOwner(ids.join(','))}
                                    placeholder="Responsable"
                                    selectedPrefix="Responsable"
                                    testId="activities-owner-filter"
                                />
                            </>
                        )}

                        {/* Overdue Quick Filter */}
                        <button
                            data-testid="activities-overdue-filter"
                            onClick={() => {
                                const nextStatus = filterStatus === 'overdue' ? 'all' : 'overdue';
                                setFilterStatus(nextStatus);
                                if (nextStatus === 'overdue' && agendaDateMode === 'exact') {
                                    setAgendaDateMode('up_to');
                                }
                            }}
                            className={cn(
                                "flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-bold border transition-all",
                                filterStatus === 'overdue'
                                    ? "bg-red-50 text-red-600 border-red-200 shadow-sm shadow-red-100"
                                    : "bg-white text-slate-500 border-slate-200 hover:border-red-200 hover:text-red-500"
                            )}
                            title="Filtrar actividades atrasadas"
                        >
                            <AlertTriangle className="w-4 h-4" />
                            <span className="hidden sm:inline">Atrasadas</span>
                            {overdueCount > 0 && (
                                <span className={cn(
                                    "ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none",
                                    filterStatus === 'overdue'
                                        ? "bg-red-500 text-white"
                                        : "bg-red-100 text-red-600"
                                )}>
                                    {overdueCount}
                                </span>
                            )}
                        </button>

                        {/* Clear Filters Button */}
                        {(searchQuery || filterType || filterClassification || filterSubclassification || filterUser || filterOwner || filterStatus !== "all" || filterChannel || filterCategory || filterDateFrom || filterDateTo) && (
                            <button
                                onClick={() => {
                                    setSearchQuery("");
                                    setFilterType("");
                                    setFilterClassification("");
                                    setFilterSubclassification("");
                                    setFilterUser("");
                                    setFilterOwner("");
                                    setFilterStatus("all");
                                    setFilterChannel("");
                                    setFilterCategory("");
                                    setFilterDateFrom("");
                                    setFilterDateTo("");
                                }}
                                className="p-2 text-slate-400 hover:text-red-500 transition-colors bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-center h-10 w-10"
                                title="Limpiar filtros"
                            >
                                <X size={18} />
                            </button>
                        )}

                        <button
                            data-testid="activities-create-button"
                            onClick={() => setIsModalOpen(true)}
                            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-blue-200 transition-all hover:scale-105 active:scale-95"
                        >
                            <Plus className="w-5 h-5" />
                            <span className="hidden lg:inline">Nueva Actividad</span>
                        </button>
                    </div>

                </div>
                </div>

                <div className="flex flex-col gap-3 pt-4 border-t border-slate-100">
                    {/* View controls: tabs, date navigator / active range badge, agenda mode, omit completed */}
                    <div data-testid="activities-view-controls" className="flex flex-wrap items-center gap-3">
                        <div data-testid="activities-view-tabs" className="flex gap-2 p-1 bg-slate-50 rounded-xl border border-slate-100 shrink-0">
                            <button
                                onClick={() => setView('all')}
                                className={cn(
                                    "px-4 py-1.5 rounded-lg text-xs font-bold transition-all",
                                    view === 'all' ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                                )}
                            >
                                Todo
                            </button>
                            <button
                                onClick={() => setView('agenda')}
                                className={cn(
                                    "px-4 py-1.5 rounded-lg text-xs font-bold transition-all",
                                    view === 'agenda' ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                                )}
                            >
                                Agenda
                            </button>
                            <button
                                onClick={() => setView('month')}
                                className={cn(
                                    "px-4 py-1.5 rounded-lg text-xs font-bold transition-all",
                                    view === 'month' ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                                )}
                            >
                                Mes
                            </button>
                        </div>
                            {view !== 'all' && (
                                <div className="flex flex-wrap items-center gap-3">
                                    {view === 'agenda' && dateRangeActive && (
                                        <div
                                            data-testid="agenda-range-active"
                                            className="flex items-center gap-2 bg-blue-50 text-blue-700 px-3 py-1.5 rounded-xl border border-blue-200 shadow-sm text-sm font-bold"
                                            title="El rango Desde/Hasta reemplaza la fecha única y el modo 'Hasta la fecha / Solo este día'"
                                        >
                                            <CalendarIcon className="w-4 h-4" />
                                            <span>
                                                Rango activo: {filterDateFrom ? formatRangeDate(filterDateFrom) : 'inicio'} – {filterDateTo ? formatRangeDate(filterDateTo) : 'sin límite'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => { setFilterDateFrom(''); setFilterDateTo(''); }}
                                                className="p-0.5 rounded hover:bg-blue-100 text-blue-500 hover:text-red-500"
                                                title="Quitar rango y volver a la fecha única"
                                                aria-label="Quitar rango de fechas"
                                            >
                                                <X className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    )}
                                    {!(view === 'agenda' && dateRangeActive) && (
                                    <div className="flex items-center gap-4 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-100 shadow-sm">
                                        <button
                                            data-testid="activities-page-prev"
                                            onClick={handlePrev}
                                            className="p-1 hover:bg-white hover:shadow-sm rounded-lg text-slate-400 hover:text-blue-600 transition-all"
                                            title="Día anterior"
                                        >
                                            <ChevronLeft className="w-5 h-5" />
                                        </button>
                                        <div className="relative group flex items-center justify-center min-w-[140px] px-2 py-1 rounded hover:bg-white transition-colors cursor-pointer">
                                            <span className="text-base font-bold text-slate-900 capitalize text-center group-hover:text-blue-600 transition-colors mr-2">
                                                {view === 'agenda'
                                                    ? (agendaDateMode === 'up_to'
                                                        ? `Hasta: ${selectedDate.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}`
                                                        : selectedDate.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }))
                                                    : selectedDate.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
                                                }
                                            </span>
                                            <CalendarIcon className="w-4 h-4 text-slate-400 group-hover:text-blue-500 transition-colors" />
                                            <input
                                                type={view === 'agenda' ? 'date' : 'month'}
                                                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                                onClick={(e) => {
                                                    try {
                                                        if ('showPicker' in e.target) {
                                                            (e.target as HTMLInputElement).showPicker();
                                                        }
                                                    } catch {}
                                                }}
                                                value={
                                                    view === 'agenda'
                                                        ? `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}-${String(selectedDate.getDate()).padStart(2, '0')}`
                                                        : `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}`
                                                }
                                                onChange={(e) => {
                                                    if (e.target.value) {
                                                        const parts = e.target.value.split('-');
                                                        if (parts.length === 3) {
                                                            setSelectedDate(new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2])));
                                                        } else if (parts.length === 2) {
                                                            setSelectedDate(new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, 1));
                                                        }
                                                    }
                                                }}
                                            />
                                        </div>
                                        <button
                                            data-testid="activities-page-next"
                                            onClick={handleNext}
                                            className="p-1 hover:bg-white hover:shadow-sm rounded-lg text-slate-400 hover:text-blue-600 transition-all"
                                            title="Día siguiente"
                                        >
                                            <ChevronRight className="w-5 h-5" />
                                        </button>
                                    </div>
                                    )}

                                    {view === 'agenda' && !dateRangeActive && (
                                        <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 shadow-sm text-xs font-semibold">
                                            <button
                                                type="button"
                                                data-testid="agenda-mode-upto"
                                                onClick={() => setAgendaDateMode('up_to')}
                                                className={cn(
                                                    "px-3 py-1 rounded-lg transition-all",
                                                    agendaDateMode === 'up_to'
                                                        ? "bg-white text-blue-600 shadow-sm font-bold"
                                                        : "text-slate-500 hover:text-slate-800"
                                                )}
                                                title="Muestra todas las actividades agendadas hasta esta fecha (incluye pendientes y atrasadas anteriores)"
                                            >
                                                Hasta la fecha
                                            </button>
                                            <button
                                                type="button"
                                                data-testid="agenda-mode-exact"
                                                onClick={() => setAgendaDateMode('exact')}
                                                className={cn(
                                                    "px-3 py-1 rounded-lg transition-all",
                                                    agendaDateMode === 'exact'
                                                        ? "bg-white text-blue-600 shadow-sm font-bold"
                                                        : "text-slate-500 hover:text-slate-800"
                                                )}
                                                title="Muestra únicamente las actividades de este día específico"
                                            >
                                                Solo este día
                                            </button>
                                        </div>
                                    )}

                                    {/* Checkbox para omitir terminadas */}
                                    <label
                                        data-testid="omit-completed-toggle"
                                        className={cn(
                                            "flex items-center gap-2 cursor-pointer px-3 py-1.5 rounded-xl border text-xs font-bold transition-all shadow-sm select-none",
                                            omitCompleted
                                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                : "bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100"
                                        )}
                                        title="Oculta las actividades que ya han sido marcadas como terminadas"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={omitCompleted}
                                            onChange={(e) => setOmitCompleted(e.target.checked)}
                                            className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 cursor-pointer accent-emerald-600"
                                        />
                                        <span className="flex items-center gap-1.5 whitespace-nowrap">
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                            Omitir terminadas
                                        </span>
                                    </label>
                                </div>
                            )}
                    </div>

                    <div data-testid="activities-filter-bar" className="flex flex-wrap items-center gap-2">
                    {/* Date range (Desde / Hasta): always visible, works in every view */}
                    <div
                        data-testid="activities-date-range"
                        className={cn(
                            "flex flex-wrap items-center gap-1 p-1 rounded-xl border shadow-sm text-sm",
                            dateRangeActive ? "bg-blue-50 border-blue-200" : "bg-slate-50 border-slate-100"
                        )}
                    >
                        <div className={cn("px-2", dateRangeActive ? "text-blue-500" : "text-slate-400")}>
                            <CalendarIcon className="w-4 h-4" />
                        </div>
                        <label className="text-[10px] font-bold uppercase text-slate-500" htmlFor="activities-date-from">Desde</label>
                        <input
                            id="activities-date-from"
                            data-testid="activities-date-from"
                            type="date"
                            value={filterDateFrom}
                            max={filterDateTo || undefined}
                            onChange={(e) => handleDateRangeChange('from', e.target.value)}
                            className="bg-transparent text-slate-600 font-semibold focus:outline-none p-1 w-[125px]"
                            title="Fecha Desde"
                        />
                        <span className="text-slate-300">-</span>
                        <label className="text-[10px] font-bold uppercase text-slate-500" htmlFor="activities-date-to">Hasta</label>
                        <input
                            id="activities-date-to"
                            data-testid="activities-date-to"
                            type="date"
                            value={filterDateTo}
                            min={filterDateFrom || undefined}
                            onChange={(e) => handleDateRangeChange('to', e.target.value)}
                            className="bg-transparent text-slate-600 font-semibold focus:outline-none p-1 w-[125px]"
                            title="Fecha Hasta"
                        />
                        {dateRangeActive && (
                            <button
                                type="button"
                                onClick={() => { setFilterDateFrom(''); setFilterDateTo(''); }}
                                className="p-1 text-slate-400 hover:text-red-500"
                                title="Quitar rango de fechas"
                                aria-label="Quitar rango de fechas"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        )}
                    </div>

                            {/* Channel Selector */}
                            <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-100 items-center shadow-sm">
                                <div className="px-2 text-slate-400">
                                    <Zap className="w-4 h-4" />
                                </div>
                                <div className="w-[130px]">
                                    <SearchableSelect
                                        compact
                                        value={filterChannel}
                                        onChange={setFilterChannel}
                                        placeholder="Canal..."
                                        searchPlaceholder="Buscar canal..."
                                        triggerClassName="min-h-0 h-8 border-none bg-transparent px-1.5 py-0 text-sm font-semibold text-slate-600 focus:ring-0 shadow-none"
                                        options={[
                                            { value: "OBRAS_NAC", label: "Obras Nac", searchValue: "Obras Nacional OBRAS_NAC" },
                                            { value: "OBRAS_INT", label: "Obras Int", searchValue: "Obras Internacional OBRAS_INT" },
                                            { value: "DIST_NAC", label: "Dist Nac", searchValue: "Distribución Nacional DIST_NAC" },
                                            { value: "DIST_INT", label: "Dist Int", searchValue: "Distribución Internacional DIST_INT" },
                                            { value: "PROPIO", label: "Propio", searchValue: "Canal Propio PROPIO" },
                                        ]}
                                    />
                                </div>
                            </div>

                            {/* Categoría de la oportunidad vinculada */}
                            <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-100 items-center shadow-sm">
                                <div className="px-2 text-slate-400">
                                    <Tag className="w-4 h-4" />
                                </div>
                                <div className="w-[210px]">
                                    <SearchableSelect
                                        compact
                                        dataTestId="activities-category-filter"
                                        value={filterCategory}
                                        onChange={setFilterCategory}
                                        placeholder="Categoría..."
                                        searchPlaceholder="Buscar categoría..."
                                        fallbackLabel={filterCategory || undefined}
                                        triggerClassName="min-h-0 h-8 border-none bg-transparent px-1.5 py-0 text-sm font-semibold text-slate-600 focus:ring-0 shadow-none"
                                        options={opportunityCategoryOptions}
                                    />
                                </div>
                            </div>

                            {/* Status Toggle */}
                            <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 shadow-sm">
                                <button
                                    onClick={() => setFilterStatus("all")}
                                    className={cn(
                                        "px-3 py-1.5 rounded-lg text-[10px] uppercase font-black transition-all",
                                        filterStatus === "all" ? "bg-white text-blue-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
                                    )}
                                >
                                    Todos
                                </button>
                                <button
                                    onClick={() => setFilterStatus("pending")}
                                    className={cn(
                                        "px-3 py-1.5 rounded-lg text-[10px] uppercase font-black transition-all",
                                        filterStatus === "pending" ? "bg-white text-amber-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
                                    )}
                                >
                                    Pendientes
                                </button>
                                <button
                                    onClick={() => setFilterStatus("overdue")}
                                    className={cn(
                                        "px-3 py-1.5 rounded-lg text-[10px] uppercase font-black transition-all",
                                        filterStatus === "overdue" ? "bg-white text-red-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
                                    )}
                                >
                                    Vencidas
                                </button>
                                <button
                                    onClick={() => {
                                        setFilterStatus("completed");
                                        setOmitCompleted(false);
                                    }}
                                    className={cn(
                                        "px-3 py-1.5 rounded-lg text-[10px] uppercase font-black transition-all",
                                        filterStatus === "completed" ? "bg-white text-emerald-600 shadow-sm" : "text-slate-400 hover:text-slate-600"
                                    )}
                                >
                                    Hechas
                                </button>
                            </div>

                            {/* Type/Clasif Pill */}
                            <div className="flex flex-wrap bg-slate-50 p-1 rounded-xl border border-slate-100 items-center shadow-sm">
                                <div className="px-2 text-slate-400">
                                    {classifications.length === 0 ? <Loader2 className="w-4 h-4 animate-spin" /> : <Filter className="w-4 h-4" />}
                                </div>
                                <div className="w-[110px]">
                                    <SearchableSelect
                                        compact
                                        dataTestId="activities-filter-type"
                                        value={filterType}
                                        onChange={(val) => {
                                            setFilterType(val);
                                            setFilterClassification("");
                                            setFilterSubclassification("");
                                        }}
                                        placeholder="Tipo..."
                                        searchPlaceholder="Buscar tipo..."
                                        triggerClassName="min-h-0 h-8 border-none bg-transparent px-1.5 py-0 text-sm font-semibold text-slate-600 focus:ring-0 shadow-none"
                                        options={[
                                            { value: "EVENTO", label: "Evento" },
                                            { value: "TAREA", label: "Tarea" },
                                        ]}
                                    />
                                </div>

                                {(filterType || availableClassifications.length > 0) && (
                                    <>
                                        <div className="w-px h-4 bg-slate-200 mx-1"></div>
                                        <div className="w-[165px]">
                                            <SearchableSelect
                                                compact
                                                value={filterClassification}
                                                onChange={(val) => {
                                                    setFilterClassification(val);
                                                    setFilterSubclassification("");
                                                }}
                                                placeholder="Clasificación..."
                                                searchPlaceholder="Buscar clasificación..."
                                                triggerClassName="min-h-0 h-8 border-none bg-transparent px-1.5 py-0 text-sm font-semibold text-slate-600 focus:ring-0 shadow-none"
                                                options={availableClassifications.map(c => ({
                                                    value: String(c.id),
                                                    label: c.nombre,
                                                }))}
                                            />
                                        </div>
                                    </>
                                )}

                                {availableSubclassifications.length > 0 && (
                                    <>
                                        <div className="w-px h-4 bg-slate-200 mx-1"></div>
                                        <div className="w-[165px]">
                                            <SearchableSelect
                                                compact
                                                value={filterSubclassification}
                                                onChange={setFilterSubclassification}
                                                placeholder="Subclasificación..."
                                                searchPlaceholder="Buscar subclasificación..."
                                                triggerClassName="min-h-0 h-8 border-none bg-transparent px-1.5 py-0 text-sm font-semibold text-slate-600 focus:ring-0 shadow-none"
                                                options={availableSubclassifications.map(s => ({
                                                    value: String(s.id),
                                                    label: s.nombre,
                                                }))}
                                            />
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-100 items-center shadow-sm">
                                <div className="w-[160px]">
                                    <SearchableSelect
                                        compact
                                        allowClear={false}
                                        ariaLabel="Orden de actividades"
                                        value={sortOrder}
                                        onChange={(val) => {
                                            if (val) setSortOrder(val as 'soonest' | 'latest' | 'title' | 'title_desc');
                                        }}
                                        searchPlaceholder="Buscar orden..."
                                        triggerClassName="min-h-0 h-8 border-none bg-transparent px-1.5 py-0 text-sm font-semibold text-slate-600 focus:ring-0 shadow-none"
                                        options={[
                                            { value: "soonest", label: "Fecha: próxima" },
                                            { value: "latest", label: "Fecha: reciente" },
                                            { value: "title", label: "Asunto: A–Z" },
                                            { value: "title_desc", label: "Asunto: Z–A" },
                                        ]}
                                    />
                                </div>
                            </div>
                    </div>
                </div>
            </header>

            <div className="flex flex-1 gap-6">
                {/* Agenda / Month View */}
                <div className="flex-1 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col">
                    <div className="flex-1 p-6 bg-slate-50/50">
                        {(view === 'agenda' || view === 'all') && (
                            <div className="flex items-center justify-end mb-3 px-1 z-10">
                                <span className="text-sm font-medium text-slate-500 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-sm flex items-center gap-2">
                                    Total de registros: <strong className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">{filteredActivities?.length || 0}</strong>
                                </span>
                            </div>
                        )}
                        {view === 'agenda' || view === 'all' ? (
                            filteredActivities && filteredActivities.length > 0 ? (
                                <div data-testid="activities-list" className="space-y-4">
                                    <div className="hidden items-center justify-end gap-6 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-500 sm:flex">
                                        <button onClick={() => setSortOrder(sortOrder === 'title' ? 'title_desc' : 'title')} className={cn("transition-colors hover:text-blue-700", (sortOrder === 'title' || sortOrder === 'title_desc') && "text-blue-700")}>
                                            Asunto {sortOrder === 'title' ? 'A–Z' : sortOrder === 'title_desc' ? 'Z–A' : '↕'}
                                        </button>
                                        <button onClick={() => setSortOrder(sortOrder === 'soonest' ? 'latest' : 'soonest')} className={cn("transition-colors hover:text-blue-700", (sortOrder === 'soonest' || sortOrder === 'latest') && "text-blue-700")}>
                                            Fecha {sortOrder === 'soonest' ? '↑' : sortOrder === 'latest' ? '↓' : '↕'}
                                        </button>
                                    </div>
                                    {agendaPresentation.ordered.slice(0, displayLimit).map((act) => {
                                        const sectionHeading = agendaPresentation.headings.get(act.id);
                                        const opp = opportunities?.find(o => o.id === act.opportunity_id);
                                        const searchAcc = act.account_id ? accounts.find(a => a.id === act.account_id) : (opp?.account_id ? accounts.find(a => a.id === opp.account_id) : null);

                                        const today = new Date();
                                        today.setHours(0, 0, 0, 0);
                                        // Safety check
                                        if (!act) return null;

                                        const actDate = new Date(act.fecha_inicio);
                                        actDate.setHours(0, 0, 0, 0);
                                        const isOverdue = !act.is_completed && actDate < today;

                                        // Resolve Names (Loose equality to handle string vs number IDs from DB/Supabase)
                                        const classificationNode = classifications.find(c => String(c.id) === String(act.clasificacion_id));
                                        const subclassificationNode = subclassifications.find(s => String(s.id) === String(act.subclasificacion_id));

                                        const clsName = classificationNode?.nombre;
                                        const subName = subclassificationNode?.nombre;

                                        return (
                                            <Fragment key={act.id}>
                                            {sectionHeading && (
                                                <div data-testid={`activities-section-${sectionHeading.id}`} className="flex items-center gap-2 px-1">
                                                    <h3 className={cn(
                                                        "text-xs font-black uppercase tracking-wider",
                                                        sectionHeading.id === 'atrasadas' ? "text-red-600" : "text-blue-700"
                                                    )}>
                                                        {sectionHeading.title}
                                                    </h3>
                                                    <span className="text-[10px] font-bold text-slate-500 bg-white border border-slate-200 rounded-full px-1.5 py-0.5">
                                                        {sectionHeading.count}
                                                    </span>
                                                </div>
                                            )}
                                            <a
                                                href={activityHref(act.id)}
                                                onClick={(e) => handleEntityLinkClick(e, activityHref(act.id), () => openActivityModal(act))}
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
                                                            <div className="w-6 h-6 flex items-center justify-center">
                                                                <Circle className="w-6 h-6 text-red-500" />
                                                            </div>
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
                                                            </div>

                                                            {act.tipo_actividad === 'EVENTO' ? (
                                                                <div className={cn(
                                                                    "flex items-center gap-2 text-xs font-medium px-2 py-1 rounded-lg shrink-0",
                                                                    isOverdue ? "text-red-600 bg-red-100" : "text-blue-600 bg-blue-50"
                                                                )}>
                                                                    <Clock className="w-3.5 h-3.5" />
                                                                    {new Date(act.fecha_inicio).toLocaleDateString(undefined, { day: 'numeric', month: 'numeric' })} {new Date(act.fecha_inicio).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: true })}
                                                                </div>
                                                            ) : (
                                                                <div className={cn(
                                                                    "flex items-center gap-2 text-xs font-medium px-2 py-1 rounded-lg shrink-0",
                                                                    isOverdue ? "text-red-600 bg-red-100" : "text-emerald-600 bg-emerald-50"
                                                                )}>
                                                                    <ListTodo className="w-3.5 h-3.5" />
                                                                    Tarea {view === 'all' && act.fecha_inicio && `- ${new Date(act.fecha_inicio).toLocaleDateString()}`}
                                                                </div>
                                                            )}
                                                        </div>

                                                        {act.descripcion && (
                                                            <p className="text-sm text-slate-500 mt-2 line-clamp-2">{act.descripcion}</p>
                                                        )}

                                                        <div className="mt-4 flex flex-wrap gap-3">
                                                            {searchAcc && (
                                                                <div className="flex items-center gap-1.5 bg-slate-50 text-slate-600 px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border border-slate-100">
                                                                    <Building2 className="w-3 h-3" />
                                                                    {searchAcc.nombre}
                                                                </div>
                                                            )}
                                                            {opp && (
                                                                <div className="flex items-center gap-1.5 bg-blue-50 text-blue-600 px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border border-blue-100">
                                                                    <Briefcase className="w-3 h-3" />
                                                                    {opp.nombre}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            </a>
                                            </Fragment>
                                        );
                                    })}

                                    {/* Load More Button & Infinite Scroll Sentinel */}
                                    {agendaPresentation.ordered.length > displayLimit && (
                                        <div ref={activitiesSentinelRef} className="flex justify-center pt-8 pb-12">
                                            <button
                                                onClick={() => setDisplayLimit(prev => prev + 20)}
                                                className="bg-white border-2 border-slate-100 text-slate-600 hover:text-blue-600 hover:border-blue-200 px-8 py-3 rounded-2xl font-black text-sm transition-all shadow-sm flex items-center gap-2 group"
                                            >
                                                Cargar más actividades
                                                <ChevronRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div data-testid="activities-empty-state" className="flex flex-col items-center justify-center h-full text-slate-400 gap-4">
                                    <div className="bg-slate-50 p-6 rounded-full">
                                        <Clock className="w-12 h-12 text-slate-200" />
                                    </div>
                                    <div className="text-center">
                                        <h3 className="font-bold text-slate-600">No hay actividades</h3>
                                        <p className="text-sm">Todo despejado</p>
                                    </div>
                                </div>
                            )
                        ) : (
                            /* Month View Grid */
                            <div className="h-full flex flex-col">
                                <div className="grid grid-cols-7 mb-2 text-center text-xs font-bold text-slate-400 uppercase">
                                    {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map(d => <div key={d} className="py-2">{d}</div>)}
                                </div>
                                <div className="grid grid-cols-7 flex-1 auto-rows-fr gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                                    {(() => {
                                        const year = selectedDate.getFullYear();
                                        const month = selectedDate.getMonth();
                                        const firstDay = new Date(year, month, 1);
                                        const lastDay = new Date(year, month + 1, 0);

                                        const days = [];
                                        const startPadding = firstDay.getDay();

                                        // Padding days from prev month
                                        for (let i = 0; i < startPadding; i++) {
                                            days.push(<div key={`pad-${i}`} className="bg-slate-50/50" />);
                                        }

                                        // Actual days
                                        for (let i = 1; i <= lastDay.getDate(); i++) {
                                            const currentDate = new Date(year, month, i);

                                            // PERF FIX: O(1) Map lookup instead of filtering all activities per day cell
                                            const dayActivities = activitiesByDay.get(`${year}-${month}-${i}`) || [];

                                            const isToday = new Date().toDateString() === currentDate.toDateString();
                                            const isSelected = selectedDate.getDate() === i && selectedDate.getMonth() === month;
                                            const hasTasks = dayActivities.some(a => a.tipo_actividad === 'TAREA');
                                            const hasEvents = dayActivities.some(a => a.tipo_actividad === 'EVENTO');

                                            days.push(
                                                <div
                                                    key={`day-${i}`}
                                                    onClick={() => { setSelectedDate(currentDate); setView('agenda'); }}
                                                    className={cn(
                                                        "group/day relative bg-white p-1.5 min-h-[90px] transition-all cursor-pointer flex flex-col",
                                                        isSelected ? "bg-blue-50 ring-2 ring-inset ring-blue-500" : "hover:bg-slate-50",
                                                        isToday && !isSelected && "bg-amber-50/50"
                                                    )}
                                                >
                                                    {/* Day Header */}
                                                    <div className="flex items-center justify-between mb-1">
                                                        <span className={cn(
                                                            "text-xs font-bold w-6 h-6 flex items-center justify-center rounded-full",
                                                            isToday
                                                                ? "bg-blue-600 text-white shadow-md shadow-blue-200"
                                                                : isSelected
                                                                    ? "bg-blue-100 text-blue-700"
                                                                    : "text-slate-600"
                                                        )}>
                                                            {i}
                                                        </span>
                                                        {/* Activity Count Badge */}
                                                        {dayActivities.length > 0 && (
                                                            <div className="flex items-center gap-0.5">
                                                                {hasTasks && <div className="w-2 h-2 rounded-full bg-emerald-400" title="Tareas" />}
                                                                {hasEvents && <div className="w-2 h-2 rounded-full bg-blue-400" title="Eventos" />}
                                                            </div>
                                                        )}
                                                    </div>

                                                    {/* Activity Preview */}
                                                    <div className="flex-1 overflow-hidden space-y-0.5">
                                                        {dayActivities.slice(0, 3).map(act => {
                                                            const isOverdueAct = !act.is_completed && new Date(act.fecha_inicio).setHours(0, 0, 0, 0) < new Date().setHours(0, 0, 0, 0);
                                                            return (
                                                                <div key={act.id} className="flex gap-1 group/act">
                                                                    <a
                                                                        href={activityHref(act.id)}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleEntityLinkClick(e, activityHref(act.id), () => openActivityModal(act));
                                                                        }}
                                                                        className={cn(
                                                                            "text-[9px] px-1 py-0.5 rounded truncate font-medium border-l-2 flex-1 cursor-pointer no-underline block",
                                                                            act.is_completed
                                                                                ? "bg-slate-50 text-slate-400 border-slate-300 line-through"
                                                                                : isOverdueAct
                                                                                    ? "bg-red-50 text-red-700 border-red-400"
                                                                                    : act.tipo_actividad === 'TAREA'
                                                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-400"
                                                                                        : "bg-blue-50 text-blue-700 border-blue-400"
                                                                        )}
                                                                        title={act.asunto}
                                                                    >
                                                                        {act.asunto}
                                                                    </a>
                                                                    <button
                                                                        onClick={(e) => {
                                                                            // El botón está dentro de un <a href>: sin preventDefault el navegador
                                                                            // sigue el enlace (recarga /actividades?id=...) y la actividad no queda completada.
                                                                            e.preventDefault();
                                                                            e.stopPropagation();
                                                                            handleToggleComplete(act);
                                                                        }}
                                                                        className={cn(
                                                                            "p-0.5 rounded-md transition-all sm:opacity-0 sm:group-hover/act:opacity-100",
                                                                            act.is_completed ? "text-emerald-500 bg-emerald-50" : "text-slate-300 hover:text-blue-500 hover:bg-blue-50"
                                                                        )}
                                                                    >
                                                                        <CheckCircle2 className="w-3 h-3" />
                                                                    </button>
                                                                </div>
                                                            );
                                                        })}
                                                        {dayActivities.length > 3 && (
                                                            <div className="text-[9px] text-slate-400 font-medium pl-1">
                                                                +{dayActivities.length - 3} más
                                                            </div>
                                                        )}
                                                    </div>

                                                    {/* Hover Tooltip */}
                                                    {dayActivities.length > 0 && (
                                                        <div className={cn(
                                                            "absolute left-1/2 -translate-x-1/2 z-50 w-56 bg-white rounded-lg shadow-2xl border border-slate-200 p-3 opacity-0 invisible group-hover/day:opacity-100 group-hover/day:visible transition-all duration-200 pointer-events-auto cursor-default",
                                                            i > 15 ? "bottom-full mb-2" : "top-full mt-1"
                                                        )}
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            <div className="text-xs font-bold text-slate-900 mb-2 pb-2 border-b border-slate-100 flex justify-between items-center">
                                                                <span>{currentDate.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' })}</span>
                                                                <span className="text-slate-400 font-normal text-[10px]">({dayActivities.length})</span>
                                                            </div>
                                                            <div className="space-y-1.5 max-h-[250px] overflow-y-auto pr-1">
                                                                {dayActivities.map(act => {
                                                                    const isOverdueAct = !act.is_completed && new Date(act.fecha_inicio).setHours(0, 0, 0, 0) < new Date().setHours(0, 0, 0, 0);
                                                                    const cName = classifications.find(c => String(c.id) === String(act.clasificacion_id))?.nombre;

                                                                    return (
                                                                        <a 
                                                                            key={act.id} 
                                                                            href={activityHref(act.id)}
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleEntityLinkClick(e, activityHref(act.id), () => openActivityModal(act));
                                                                            }}
                                                                            className={cn(
                                                                                "relative group/tip flex items-center gap-2 p-1.5 rounded border-l-2 transition-all hover:bg-slate-50 cursor-pointer no-underline text-inherit block",
                                                                                act.is_completed
                                                                                    ? "bg-slate-50/50 text-slate-400 border-slate-300"
                                                                                    : isOverdueAct
                                                                                        ? "bg-red-50 text-red-800 border-red-400"
                                                                                        : act.tipo_actividad === 'TAREA'
                                                                                            ? "bg-emerald-50 text-emerald-800 border-emerald-400"
                                                                                            : "bg-blue-50 text-blue-800 border-blue-400"
                                                                        )}>
                                                                            <div className="flex-1 min-w-0">
                                                                                <div className="font-medium truncate">{act.asunto}</div>
                                                                                <div className="flex flex-wrap gap-1 mt-0.5">
                                                                                    {cName && <div className="text-[9px] font-bold text-slate-500 uppercase">{cName}</div>}
                                                                                    {act.prioridad && (
                                                                                        <div className={cn(
                                                                                            "text-[9px] font-bold px-1 rounded border",
                                                                                            act.prioridad === 'Alta' ? "bg-red-50 text-red-600 border-red-100" :
                                                                                            act.prioridad === 'Media' ? "bg-amber-50 text-amber-600 border-amber-100" :
                                                                                            "bg-blue-50 text-blue-600 border-blue-100"
                                                                                        )}>
                                                                                            {act.prioridad}
                                                                                        </div>
                                                                                    )}
                                                                                </div>
                                                                                <div className="text-[10px] opacity-70 mt-0.5">
                                                                                    {new Date(act.fecha_inicio).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: true })}
                                                                                </div>
                                                                            </div>
                                                                            <button
                                                                                onClick={(e) => {
                                                                                    // El botón está dentro de un <a href>: sin preventDefault el navegador
                                                                                    // sigue el enlace (recarga /actividades?id=...) y la actividad no queda completada.
                                                                                    e.preventDefault();
                                                                                    e.stopPropagation();
                                                                                    handleToggleComplete(act);
                                                                                }}
                                                                                className={cn(
                                                                                    "p-1 rounded-md transition-all sm:opacity-0 sm:group-hover/tip:opacity-100 shrink-0",
                                                                                    act.is_completed ? "text-emerald-500 bg-emerald-100" : "text-slate-300 hover:text-blue-600 hover:bg-blue-100"
                                                                                )}
                                                                                title={act.is_completed ? "Marcar como pendiente" : "Marcar como completada"}
                                                                            >
                                                                                <CheckCircle2 className="w-4 h-4" />
                                                                            </button>
                                                                        </a>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        }

                                        return days;
                                    })()}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Modal for Creating Activity */}
            {isModalOpen && (
                <CreateActivityModal
                    onClose={closeActivityModal}
                    onSubmit={async (data: any) => {
                        console.log("[ActivitiesPage] Modal Submitted Data:", data);
                        if (selectedActivity) {
                            console.log("[ActivitiesPage] Calling updateActivity for:", selectedActivity.id);
                            await updateActivity(selectedActivity.id, data);
                            if (data?.is_completed === true && !selectedActivity.is_completed) {
                                requestFollowUp(selectedActivity);
                            }
                        } else {
                            console.log("[ActivitiesPage] Calling createActivity");
                            await createActivity(data);
                        }
                        closeActivityModal();
                    }}
                    initialData={selectedActivity}
                    onActivityCompleted={(act) => requestFollowUp(act)}
                />
            )}

            {/* B2C: offer to schedule the next follow-up after completing an activity */}
            {followUpElement}
        </div>
    );
}

export default function ActivitiesPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-slate-400">Cargando actividades...</div>}>
            <ActivitiesContent />
        </Suspense>
    );
}
