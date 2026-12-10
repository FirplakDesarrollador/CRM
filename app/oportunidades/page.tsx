"use client";

import { useOpportunitiesServer } from "@/lib/hooks/useOpportunitiesServer";
import { useInfiniteScroll } from "@/lib/hooks/useInfiniteScroll";
import React, { useState, useEffect, useCallback, Suspense, useMemo, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Plus, Search, Filter, Briefcase, ArrowUpDown, ChevronUp, ChevronDown, Columns3, Check, X, Loader2, GripVertical, RotateCcw } from "lucide-react";
import Link from "next/link";
import { cn } from "@/components/ui/utils";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { canViewAllAccountsContactsOpportunities } from "@/lib/sellerVisibility";
import { canChooseOtherPortfolioUsers, isTiendaUser } from "@/lib/tiendaVisibility";
import { UserPickerFilter } from "@/components/cuentas/UserPickerFilter";
import { OpportunityFilters } from "@/components/oportunidades/OpportunityFilters";
import { QuickDateFilter, FloatingDateFilterPopover } from "@/components/oportunidades/QuickDateFilter";
import { FloatingColumnFilterPopover, FloatingColumnFilterAnchor } from "@/components/oportunidades/FloatingColumnFilterPopover";
import { isColumnFilterActive, formatColumnHeaderTitle } from "@/lib/opportunityColumnFilterHelpers";
import { readPersistedPhaseIds, resolveAdvisorPhaseFilterDefault, withoutOpportunityStatusParam } from "@/lib/opportunityPhaseListFilter";
import { isToolbarOwnedTableColumn } from "@/lib/tableFilterPolicy";
import { parseHandsontableDate } from "@/lib/dateFilterHelpers";
import { computeOpportunityActivitySummary } from "@/lib/opportunityActivities";
import { isNewTabClick, openLinkInBackgroundTab, wrapCellInRowLink } from "@/lib/rowLinks";
import { buildOpportunityHotRow, resolveHotRowData, type HotInstanceLike, OPPORTUNITY_TABLE_COLUMN_KEYS } from "@/lib/opportunityTableHelpers";
import {
    activeColumnKeys,
    defaultOpportunityTablePrefs,
    loadOpportunityTablePrefs,
    moveColumnStep,
    moveColumnTo,
    saveOpportunityTablePrefs,
    toggleHiddenColumn,
    type OpportunityTablePrefs
} from "@/lib/opportunityColumnPrefs";
import { userHasB2CAccess } from "@/lib/b2c";
import { supabase } from "@/lib/supabase";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import dynamic from 'next/dynamic';
import 'handsontable/styles/handsontable.min.css';
import 'handsontable/styles/ht-theme-main.min.css';

const HotTable = dynamic(() => import('@/components/HotTableWrapper'), { ssr: false });

function OpportunitiesContent() {
    const { user: currentUser, role: userRole, isVendedor, isLoading: userLoading } = useCurrentUser();
    const searchParams = useSearchParams();
    const router = useRouter();

    // Lookup countries for country column
    const countriesList = useLiveQuery(() => db.countries.toArray()) || [];
    const [fallbackCountries, setFallbackCountries] = useState<any[]>([]);

    useEffect(() => {
        if (countriesList.length === 0) {
            supabase.from('CRM_Paises').select('*').then(({ data }) => {
                if (data) setFallbackCountries(data);
            });
        }
    }, [countriesList.length]);

    const displayCountries = countriesList.length > 0 ? countriesList : fallbackCountries;

    const countryMap = useMemo(() => {
        const map: Record<number, string> = {};
        displayCountries.forEach(c => {
            map[c.id] = c.nombre;
        });
        return map;
    }, [displayCountries]);

    // Server Side Hook
    const {
        data: opportunities,
        count,
        totalAmount,
        loading,
        hasMore,
        loadMore,
        setSearchTerm,
        setUserFilter,
        setAccountOwnerIds,
        refresh,
        setChannelFilter,
        setSubclassificationFilter,
        setSegmentFilter,
        setPhaseFilter,
        setStatusFilter,
        setOriginFilter,
        setPlantaFilter,
        setFamiliaFilter,
        setCountryFilter,
        setCityFilter,
        setterFilter,
        setSetterFilter,
        setStartDate,
        setEndDate,
        setStartClosingDate,
        setEndClosingDate,
        setSortField,
        setSortAsc,
        sortField,
        sortAsc,
        idFilter,
        setIdFilter,
        phases: phaseCatalog,
        phasesReady
    } = useOpportunitiesServer({ pageSize: 100, initialStatus: 'all', ignorePersistedStatus: true });

    const { tableContainerRef, sentinelRef, triggerLoadMore } = useInfiniteScroll({
        loading,
        hasMore,
        onLoadMore: loadMore,
    });

    const [inputValue, setInputValue] = useState(() => {
        const fromUrl = searchParams.get('search');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('search') || "";
        }
        return "";
    });
    const [selectedAccountOwnerIds, setSelectedAccountOwnerIds] = useState<string[]>(() => {
        const fromUrl = searchParams.get('owner');
        if (fromUrl) return fromUrl.split(',').filter(Boolean);
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) {
                const ownerParam = new URLSearchParams(saved).get('owner');
                return ownerParam ? ownerParam.split(',').filter(Boolean) : [];
            }
        }
        return [];
    });
    const [headerDateFilterAnchor, setHeaderDateFilterAnchor] = useState<{
        top: number;
        left: number;
        title?: string;
        colKey: 'creada' | 'cierre';
    } | null>(null);
    const [headerColumnFilterAnchor, setHeaderColumnFilterAnchor] = useState<FloatingColumnFilterAnchor | null>(null);
    const advisorPhaseDefaultSettledRef = useRef(false);

    const handleSort = (field: string) => {
        if (sortField === field) {
            setSortAsc(!sortAsc);
        } else {
            setSortField(field);
            // Para fechas (created_at, fecha_cierre_estimada) y montos (amount), el primer clic ordena de más nuevo/mayor a menor (descendente)
            const isDescByDefault = field === 'created_at' || field === 'fecha_cierre_estimada' || field === 'amount';
            setSortAsc(!isDescByDefault);
        }
    };

    const SortIcon = ({ field }: { field: string }) => {
        if (sortField !== field) return <ArrowUpDown className="w-3 h-3 ml-1 opacity-20 group-hover:opacity-100 transition-opacity" />;
        return sortAsc 
            ? <ChevronUp className="w-3 h-3 ml-1 text-blue-600" /> 
            : <ChevronDown className="w-3 h-3 ml-1 text-blue-600" />;
    };
    const [tab, setTab] = useState<'mine' | 'collab' | 'all' | 'team' | 'web'>(() => {
        const fromUrl = searchParams.get('tab');
        if (fromUrl) return (fromUrl as any);
        return 'all';
    });
    const [selectedChannel, setSelectedChannel] = useState<string | null>(() => {
        const fromUrl = searchParams.get('channel');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('channel') || null;
        }
        return null;
    });
    const [selectedSubclass, setSelectedSubclass] = useState<number | null>(() => {
        const fromUrl = searchParams.get('subclass');
        if (fromUrl) return Number(fromUrl);
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            const value = saved ? new URLSearchParams(saved).get('subclass') : null;
            return value ? Number(value) : null;
        }
        return null;
    });
    const [selectedSegment, setSelectedSegment] = useState<number | null>(() => {
        const fromUrl = searchParams.get('segment');
        if (fromUrl) return Number(fromUrl);
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            const value = saved ? new URLSearchParams(saved).get('segment') : null;
            return value ? Number(value) : null;
        }
        return null;
    });
    const [selectedPhaseIds, setSelectedPhaseIds] = useState<number[]>(() => {
        const fromUrl = readPersistedPhaseIds(searchParams.get('phases'), searchParams.get('phase'));
        if (fromUrl.length > 0) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (!saved) return [];
            const params = new URLSearchParams(saved);
            return readPersistedPhaseIds(params.get('phases'), params.get('phase'));
        }
        return [];
    });
    const [selectedOrigin, setSelectedOrigin] = useState<string | null>(() => {
        const fromUrl = searchParams.get('origin');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('origin') || null;
        }
        return null;
    });
    const [statusFilter, setStatusFilterState] = useState<'all' | 'open' | 'won' | 'lost'>('all');

    const [startDate, setStartDateState] = useState<string | null>(() => {
        const fromUrl = searchParams.get('start');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('start') || null;
        }
        return null;
    });

    const [endDate, setEndDateState] = useState<string | null>(() => {
        const fromUrl = searchParams.get('end');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('end') || null;
        }
        return null;
    });

    const [startClosingDate, setStartClosingDateState] = useState<string | null>(() => {
        const fromUrl = searchParams.get('startClose');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('startClose') || null;
        }
        return null;
    });

    const [endClosingDate, setEndClosingDateState] = useState<string | null>(() => {
        const fromUrl = searchParams.get('endClose');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('endClose') || null;
        }
        return null;
    });

    const [selectedCountry, setSelectedCountry] = useState<number | null>(() => {
        const fromUrl = searchParams.get('country');
        if (fromUrl) return Number(fromUrl);
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) {
                const val = new URLSearchParams(saved).get('country');
                return val ? Number(val) : null;
            }
        }
        return null;
    });

    const [selectedCity, setSelectedCity] = useState<string | null>(() => {
        const fromUrl = searchParams.get('city');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('city') || null;
        }
        return null;
    });

    const [selectedPlanta, setSelectedPlanta] = useState<string | null>(() => {
        const fromUrl = searchParams.get('planta');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('planta') || null;
        }
        return null;
    });

    const [selectedFamilia, setSelectedFamilia] = useState<string | null>(() => {
        const fromUrl = searchParams.get('familia');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('familia') || null;
        }
        return null;
    });

    const [selectedIdFilter, setSelectedIdFilter] = useState<string | null>(() => {
        const fromUrl = searchParams.get('oppId') || searchParams.get('id');
        if (fromUrl) return fromUrl;
        if (typeof window !== 'undefined') {
            const saved = sessionStorage.getItem('crm_oportunidades_state');
            if (saved) return new URLSearchParams(saved).get('oppId') || null;
        }
        return null;
    });
    // Synchronize initial & restored filter values from URL or sessionStorage to the server hook
    useEffect(() => {
        const savedState = typeof window !== 'undefined' ? sessionStorage.getItem('crm_oportunidades_state') : null;
        const saved = new URLSearchParams(savedState || '');

        const initialTab = searchParams.get('tab') || saved.get('tab') || 'all';
        const initialSearch = searchParams.get('search') || saved.get('search') || '';
        const initialOwner = searchParams.get('owner') || saved.get('owner') || null;
        const initialChannel = searchParams.get('channel') || saved.get('channel') || null;
        const initialSubclass = searchParams.get('subclass') || saved.get('subclass') || null;
        const initialSegment = searchParams.get('segment') || saved.get('segment') || null;
        const initialPhaseIds = readPersistedPhaseIds(
            searchParams.get('phases') || saved.get('phases'),
            searchParams.get('phase') || saved.get('phase')
        );
        const initialOrigin = searchParams.get('origin') || saved.get('origin') || null;
        const rawSort = searchParams.get('sort') || saved.get('sort');
        const initialSort = (rawSort && rawSort !== 'updated_at') ? rawSort : 'created_at';
        const initialDirection = searchParams.get('dir') || saved.get('dir') || 'desc';
        const start = searchParams.get('start') || saved.get('start') || null;
        const end = searchParams.get('end') || saved.get('end') || null;
        const startClose = searchParams.get('startClose') || saved.get('startClose') || null;
        const endClose = searchParams.get('endClose') || saved.get('endClose') || null;
        const initialCountry = searchParams.get('country') || saved.get('country') || null;
        const initialCity = searchParams.get('city') || saved.get('city') || null;
        const initialPlanta = searchParams.get('planta') || saved.get('planta') || null;
        const initialFamilia = searchParams.get('familia') || saved.get('familia') || null;
        const initialId = searchParams.get('oppId') || searchParams.get('id') || saved.get('oppId') || null;

        setSearchTerm(initialSearch);
        setInputValue(initialSearch);
        const ownerList = isTiendaUser(currentUser)
            ? []
            : (initialOwner ? initialOwner.split(',').filter(Boolean) : []);
        setAccountOwnerIds(ownerList);
        setSelectedAccountOwnerIds(ownerList);
        setChannelFilter(initialChannel);
        setSelectedChannel(initialChannel);
        const subclassNum = initialSubclass ? Number(initialSubclass) : null;
        setSubclassificationFilter(subclassNum);
        setSelectedSubclass(subclassNum);
        const segmentNum = initialSegment ? Number(initialSegment) : null;
        setSegmentFilter(segmentNum);
        setSelectedSegment(segmentNum);
        if (initialPhaseIds.length > 0) {
            setPhaseFilter(initialPhaseIds);
            setSelectedPhaseIds(initialPhaseIds);
        } else if (!advisorPhaseDefaultSettledRef.current) {
            setPhaseFilter(initialPhaseIds);
            setSelectedPhaseIds(initialPhaseIds);
        }
        const countryNum = initialCountry ? Number(initialCountry) : null;
        setCountryFilter(countryNum);
        setSelectedCountry(countryNum);
        setCityFilter(initialCity);
        setSelectedCity(initialCity);
        setStatusFilter('all');
        setStatusFilterState('all');
        setOriginFilter(initialOrigin);
        setSelectedOrigin(initialOrigin);
        setPlantaFilter(initialPlanta);
        setSelectedPlanta(initialPlanta);
        setFamiliaFilter(initialFamilia);
        setSelectedFamilia(initialFamilia);
        setSelectedIdFilter(initialId);
        setIdFilter(initialId);
        setStartDate(start);
        setStartDateState(start);
        setEndDate(end);
        setEndDateState(end);
        setStartClosingDate(startClose);
        setStartClosingDateState(startClose);
        setEndClosingDate(endClose);
        setEndClosingDateState(endClose);
        setSortField(initialSort);
        setSortAsc(initialDirection === 'asc');
        setUserFilter(initialTab as any);
        setTab(initialTab as any);
    }, [searchParams, currentUser]);

    // Asesor: preseleccionar fases abiertas de sus canales (sin ganada/perdida),
    // sin pisar un filtro de URL/sesión ni un Limpiar ya hecho en esta visita.
    useEffect(() => {
        if (advisorPhaseDefaultSettledRef.current) return;
        if (userLoading || !phasesReady) return;
        advisorPhaseDefaultSettledRef.current = true;

        const savedState = typeof window !== 'undefined' ? sessionStorage.getItem('crm_oportunidades_state') : null;
        const saved = new URLSearchParams(savedState || '');
        const persisted = readPersistedPhaseIds(
            searchParams.get('phases') || saved.get('phases'),
            searchParams.get('phase') || saved.get('phase')
        );
        const defaults = resolveAdvisorPhaseFilterDefault({
            isVendedor,
            persistedPhaseIds: persisted,
            phases: phaseCatalog,
            channelIds: currentUser?.canales,
        });
        if (!defaults) return;
        setSelectedPhaseIds(defaults);
        setPhaseFilter(defaults);
    }, [userLoading, phasesReady, isVendedor, phaseCatalog, currentUser?.canales, searchParams, setPhaseFilter]);

    // Restore state from sessionStorage if navigating from sidebar (empty query)
    useEffect(() => {
        if (typeof window !== 'undefined' && searchParams.toString() === '') {
            const savedState = sessionStorage.getItem('crm_oportunidades_state');
            if (savedState) {
                const savedParams = new URLSearchParams(savedState);
                // Evitamos redireccionar al detalle por defecto para siempre mostrar la lista inicial
                savedParams.delete('id');
                savedParams.delete('status');
                const restoredState = withoutOpportunityStatusParam(savedParams.toString());
                if (restoredState !== '') {
                    router.replace(`/oportunidades?${restoredState}`, { scroll: false });
                }
            }
        }
    }, [searchParams, router]);

    // Sync Search Term to hook (debounced)
    useEffect(() => {
        const timer = setTimeout(() => {
            setSearchTerm(inputValue);
        }, 300);
        return () => clearTimeout(timer);
    }, [inputValue, setSearchTerm]);

    // A search is committed after the same short pause used for the server query.
    // This keeps the URL shareable without replacing history on every keystroke.
    useEffect(() => {
        const timer = setTimeout(() => {
            const params = new URLSearchParams(Array.from(searchParams.entries()));
            params.delete('status');
            if (inputValue) params.set('search', inputValue);
            else params.delete('search');
            const next = new URLSearchParams(params.toString());
            const current = new URLSearchParams(searchParams.toString());
            next.sort(); current.sort();
            if (next.toString() === current.toString()) return;
            const queryString = params.toString();
            if (queryString) sessionStorage.setItem('crm_oportunidades_state', queryString);
            else sessionStorage.removeItem('crm_oportunidades_state');
            router.replace(queryString ? `${window.location.pathname}?${queryString}` : window.location.pathname, { scroll: false });
        }, 350);
        return () => clearTimeout(timer);
    }, [inputValue, searchParams, router]);

    // Sync all filters to URL and SessionStorage (immediate for non-search filters)
    useEffect(() => {
        const params = new URLSearchParams(Array.from(searchParams.entries()));
        
        if (tab && tab !== 'all') params.set('tab', tab);
        else params.delete('tab');
        
        if (selectedAccountOwnerIds.length > 0) params.set('owner', selectedAccountOwnerIds.join(','));
        else params.delete('owner');

        if (selectedChannel) params.set('channel', selectedChannel);
        else params.delete('channel');

        if (selectedSubclass) params.set('subclass', String(selectedSubclass));
        else params.delete('subclass');

        if (selectedSegment) params.set('segment', String(selectedSegment));
        else params.delete('segment');

        if (selectedPhaseIds.length > 0) params.set('phases', selectedPhaseIds.join(','));
        else params.delete('phases');
        params.delete('phase');

        if (selectedOrigin) params.set('origin', selectedOrigin);
        else params.delete('origin');

        if (selectedPlanta) params.set('planta', selectedPlanta);
        else params.delete('planta');

        if (selectedFamilia) params.set('familia', selectedFamilia);
        else params.delete('familia');

        if (selectedIdFilter && selectedIdFilter.trim() !== '') params.set('oppId', selectedIdFilter.trim());
        else params.delete('oppId');

        params.delete('status');
        
        if (startDate) params.set('start', startDate);
        else params.delete('start');
        
        if (endDate) params.set('end', endDate);
        else params.delete('end');
        
        if (startClosingDate) params.set('startClose', startClosingDate);
        else params.delete('startClose');
        
        if (endClosingDate) params.set('endClose', endClosingDate);
        else params.delete('endClose');

        if (selectedCountry) params.set('country', String(selectedCountry));
        else params.delete('country');

        if (selectedCity && selectedCity.trim() !== '') params.set('city', selectedCity.trim());
        else params.delete('city');

        if (setterFilter) params.set('setter', setterFilter);
        else params.delete('setter');

        if (sortField !== 'created_at') params.set('sort', sortField);
        else params.delete('sort');
        if (sortAsc) params.set('dir', 'asc');
        else params.delete('dir');
        
        const queryString = params.toString();
        
        // Evitamos bucles infinitos por orden de parámetros comparándolos ordenados
        const paramsForCompare = new URLSearchParams(params.toString());
        paramsForCompare.sort();
        const currentParamsForCompare = new URLSearchParams(searchParams.toString());
        currentParamsForCompare.sort();
        
        if (paramsForCompare.toString() === currentParamsForCompare.toString()) return;
        
        // Save to sessionStorage for cross-module persistence
        if (queryString) {
            sessionStorage.setItem('crm_oportunidades_state', queryString);
        } else if (searchParams.toString() !== '') {
            sessionStorage.removeItem('crm_oportunidades_state');
        }
        
        const query = queryString ? `?${queryString}` : window.location.pathname;
        router.replace(query.startsWith('?') ? `${window.location.pathname}${query}` : query, { scroll: false });
    }, [tab, selectedAccountOwnerIds, selectedChannel, selectedSubclass, selectedSegment, selectedPhaseIds, selectedOrigin, selectedPlanta, selectedFamilia, selectedIdFilter, selectedCountry, selectedCity, setterFilter, startDate, endDate, startClosingDate, endClosingDate, sortField, sortAsc, searchParams, router]); // Search is handled by the debounced effect above.


    const handleFilterChange = useCallback(({ 
        channelId, subclassificationId, segmentId, phaseIds,
        startDate: sD, endDate: eD, startClosingDate: sCD, endClosingDate: eCD,
        origin: oG,
        planta: pL,
        familia: fM,
        idFilter: iD
    }: {
        channelId: string | null;
        subclassificationId: number | null;
        segmentId: number | null;
        phaseIds: number[];
        startDate: string | null;
        endDate: string | null;
        startClosingDate: string | null;
        endClosingDate: string | null;
        origin: string | null;
        planta?: string | null;
        familia?: string | null;
        idFilter?: string | null;
    }) => {
        setSelectedChannel(channelId);
        setSelectedSubclass(subclassificationId);
        setSelectedSegment(segmentId);
        setSelectedPhaseIds(phaseIds);
        setStartDateState(sD);
        setEndDateState(eD);
        setStartClosingDateState(sCD);
        setEndClosingDateState(eCD);
        setSelectedOrigin(oG);
        setSelectedPlanta(pL || null);
        setSelectedFamilia(fM || null);
        setSelectedIdFilter(iD || null);
        
        setChannelFilter(channelId);
        setSubclassificationFilter(subclassificationId);
        setSegmentFilter(segmentId);
        setPhaseFilter(phaseIds);
        setStatusFilter('all');
        setStartDate(sD);
        setEndDate(eD);
        setStartClosingDate(sCD);
        setEndClosingDate(eCD);
        setOriginFilter(oG);
        setPlantaFilter(pL || null);
        setFamiliaFilter(fM || null);
        setIdFilter(iD || null);
    }, [setChannelFilter, setSubclassificationFilter, setSegmentFilter, setPhaseFilter, setStatusFilter, setStartDate, setEndDate, setStartClosingDate, setEndClosingDate, setOriginFilter, setPlantaFilter, setFamiliaFilter, setIdFilter]);

    // PERF FIX: Stable callback references
    const handleTabChange = useCallback((newTab: 'mine' | 'collab' | 'all' | 'team' | 'web') => {
        setTab(newTab);
        setUserFilter(newTab);
    }, [setUserFilter]);

    const handleUsersSelect = useCallback((userIds: string[]) => {
        setSelectedAccountOwnerIds(userIds);
        setAccountOwnerIds(userIds);
    }, [setAccountOwnerIds]);

    // Columnas disponibles (excluyendo Acciones que depende del rol)
    const ALL_COLUMNS = [
        { key: 'nombre',      label: 'Oportunidad' },
        { key: 'cuenta',      label: 'Cuenta' },
        { key: 'actividades', label: 'Actividad' },
        { key: 'pais',        label: 'País' },
        { key: 'ciudad',      label: 'Ciudad' },
        { key: 'canal',       label: 'Canal' },
        { key: 'origen',      label: 'Origen' },
        { key: 'setter',      label: 'Setter' },
        { key: 'fase',        label: 'Fase' },
        { key: 'creada',      label: 'Creada' },
        { key: 'categoria',   label: 'Categoría de Interés' },
        { key: 'valor',       label: 'Valor' },
        { key: 'cierre',      label: 'Cierre' },
        { key: 'vendedor',    label: 'Vendedor' },
    ];

    // Preferencias de columnas por usuario (orden + ocultas), guardadas en localStorage.
    // Planner "Funcionalidades CRM B2C_2": cada usuario organiza sus columnas.
    const { user } = useCurrentUser();
    const canReorderColumns = userHasB2CAccess(user);
    const [tablePrefs, setTablePrefs] = useState<OpportunityTablePrefs>(() =>
        defaultOpportunityTablePrefs(OPPORTUNITY_TABLE_COLUMN_KEYS)
    );
    const [draggedColumnKey, setDraggedColumnKey] = useState<string | null>(null);

    // Cargar las preferencias del usuario cuando se conoce (o cambia) su id.
    const prefsUserKey = user?.id ?? null;
    const [prefsLoadedFor, setPrefsLoadedFor] = useState<string | null | undefined>(undefined);
    if (prefsLoadedFor !== prefsUserKey && typeof window !== 'undefined') {
        setPrefsLoadedFor(prefsUserKey);
        setTablePrefs(loadOpportunityTablePrefs(window.localStorage, prefsUserKey, OPPORTUNITY_TABLE_COLUMN_KEYS));
    }

    const updateTablePrefs = useCallback((updater: (prev: OpportunityTablePrefs) => OpportunityTablePrefs) => {
        setTablePrefs(prev => {
            const next = updater(prev);
            if (typeof window !== 'undefined') saveOpportunityTablePrefs(window.localStorage, user?.id, next);
            return next;
        });
    }, [user?.id]);

    // Columnas visibles en el orden que eligió el usuario (los B2C pueden reordenar).
    const visibleColumns = useMemo(
        () => activeColumnKeys(tablePrefs, OPPORTUNITY_TABLE_COLUMN_KEYS, canReorderColumns),
        [tablePrefs, canReorderColumns]
    );

    // Lista del selector de columnas, en el orden del usuario.
    const orderedColumnOptions = (canReorderColumns ? tablePrefs.order : OPPORTUNITY_TABLE_COLUMN_KEYS)
        .map(key => ALL_COLUMNS.find(c => c.key === key))
        .filter((c): c is { key: string; label: string } => Boolean(c));

    const toggleColumn = (key: string) => {
        updateTablePrefs(prev => toggleHiddenColumn(prev, key));
    };

    const moveColumn = (key: string, delta: -1 | 1) => {
        updateTablePrefs(prev => ({ ...prev, order: moveColumnStep(prev.order, key, delta) }));
    };

    const dropColumnOn = (targetKey: string) => {
        if (!draggedColumnKey || draggedColumnKey === targetKey) return;
        updateTablePrefs(prev => ({
            ...prev,
            order: moveColumnTo(prev.order, prev.order.indexOf(draggedColumnKey), prev.order.indexOf(targetKey))
        }));
        setDraggedColumnKey(null);
    };

    const hotTableRef = useRef<{ hotInstance?: { toPhysicalRow?: (r: number) => number; getSourceDataAtRow?: (r: number) => unknown } } | null>(null);

    const hotData = useMemo(() => {
        return opportunities.map(opp => buildOpportunityHotRow(opp, countryMap));
    }, [opportunities, countryMap]);

    const colStorageKey = `crm_col_widths_oportunidades_${user?.id || 'default'}`;
    const [colWidths, setColWidths] = useState<Record<string, number>>({});

    useEffect(() => {
        if (typeof window !== 'undefined') {
            try {
                const saved = localStorage.getItem(colStorageKey);
                if (saved) setColWidths(JSON.parse(saved));
            } catch (e) {}
        }
    }, [colStorageKey]);

    const handleColumnResize = useCallback((arg1: number, arg2: number) => {
        let width = arg1;
        let colIndex = arg2;
        if (arg1 < 20 && arg2 > 20) {
            colIndex = arg1;
            width = arg2;
        }
        const activeKeys = visibleColumns;
        const keyName = activeKeys[colIndex];
        if (keyName && width > 30) {
            setColWidths(prev => {
                const next = { ...prev, [keyName]: width };
                if (typeof window !== 'undefined') {
                    localStorage.setItem(colStorageKey, JSON.stringify(next));
                }
                return next;
            });
        }
    }, [colStorageKey, visibleColumns]);

    const ALL_COLUMN_DEFS: Record<string, any> = {
        cuenta: {
            data: 'cuenta', title: 'Cuenta', readOnly: true, width: colWidths['cuenta'] || 220, wordWrap: false,
            renderer(instance: unknown, td: HTMLTableCellElement, row: number, _col: number, _prop: string, value: any) {
                const v = value || '';
                const safe = v.replace(/"/g, '&quot;');
                const inst = instance as { toPhysicalRow?: (r: number) => number; getSourceDataAtRow?: (r: number) => { id?: string; account_id?: string } } | null | undefined;
                const physicalRow = inst && typeof inst.toPhysicalRow === 'function' ? inst.toPhysicalRow(row) : row;
                const rowData = inst && typeof inst.getSourceDataAtRow === 'function' ? inst.getSourceDataAtRow(physicalRow) : undefined;
                const url = rowData?.id ? `/oportunidades/${rowData.id}` : '#';
                td.innerHTML = `<a href="${url}" onclick="event.preventDefault();" style="font-weight:600;color:#0f172a;text-decoration:none;display:block;width:100%;height:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;" title="${safe}">${v}</a>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
        pais: {
            data: 'pais', title: 'País', readOnly: true, width: colWidths['pais'] || 120, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const v = value || 'Colombia';
                const safe = v.replace(/"/g, '&quot;');
                td.innerHTML = `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;color:#334155;font-weight:500;" title="${safe}">${v}</div>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
        ciudad: {
            data: 'ciudad', title: 'Ciudad', readOnly: true, width: colWidths['ciudad'] || 150, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const v = value || 'Sin ciudad';
                const safe = v.replace(/"/g, '&quot;');
                td.innerHTML = `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;color:#334155;" title="${safe}">${v}</div>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
        canal: {
            data: 'canal', title: 'Canal', readOnly: true, width: colWidths['canal'] || 130, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const v = value || '-';
                const safe = v.replace(/"/g, '&quot;');
                td.innerHTML = `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;color:#475569;font-weight:500;" title="${safe}">${v}</div>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
        nombre: {
            data: 'nombre', title: 'Oportunidad', readOnly: true, width: colWidths['nombre'] || 240, wordWrap: false,
            renderer(instance: unknown, td: HTMLTableCellElement, row: number, _col: number, _prop: string, value: any) {
                const v = value || '';
                const safe = v.replace(/"/g, '&quot;');
                const inst = instance as { toPhysicalRow?: (r: number) => number; getSourceDataAtRow?: (r: number) => { id?: string } } | null | undefined;
                const physicalRow = inst && typeof inst.toPhysicalRow === 'function' ? inst.toPhysicalRow(row) : row;
                const rowData = inst && typeof inst.getSourceDataAtRow === 'function' ? inst.getSourceDataAtRow(physicalRow) : undefined;
                const oppId = rowData?.id;
                const url = oppId ? `/oportunidades/${oppId}` : '#';
                td.innerHTML = `<a href="${url}" onclick="event.preventDefault();" style="font-weight:600;color:#0f172a;text-decoration:none;display:block;width:100%;height:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;" title="${safe}">${v}</a>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
        actividades: {
            data: 'actividades', title: 'Actividad', readOnly: true, width: 155, wordWrap: false,
            renderer(instance: unknown, td: HTMLTableCellElement, row: number, _col: number, _prop: string, value: unknown) {
                const inst = instance as { toPhysicalRow?: (r: number) => number; getSourceDataAtRow?: (r: number) => unknown } | null | undefined;
                const physicalRow = inst && typeof inst.toPhysicalRow === 'function' ? inst.toPhysicalRow(row) : row;
                const rowData = (inst && typeof inst.getSourceDataAtRow === 'function')
                    ? (inst.getSourceDataAtRow(physicalRow) as { actividades_status?: string } | undefined)
                    : undefined;
                const label = (typeof value === 'string' && value) ? value : ((value as { label?: string })?.label || 'Sin actividad');
                const status = rowData?.actividades_status || ((value as { status?: string })?.status) ||
                    (label.includes('atrasad') ? 'overdue' : label.includes('programad') ? 'scheduled' : label.includes('completad') ? 'completed' : 'none');

                let bg = '#f8fafc';
                let c = '#94a3b8';
                let bd = '#e2e8f0';
                let icon = '';

                if (status === 'overdue') {
                    bg = '#fee2e2';
                    c = '#b91c1c';
                    bd = '#fca5a5';
                    icon = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
                } else if (status === 'scheduled') {
                    bg = '#eff6ff';
                    c = '#1d4ed8';
                    bd = '#bfdbfe';
                    icon = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
                } else if (status === 'completed') {
                    bg = '#f0fdf4';
                    c = '#15803d';
                    bd = '#bbf7d0';
                    icon = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><polyline points="20 6 9 17 4 12"/></svg>`;
                }

                td.innerHTML = `<div style="display:flex;align-items:center;height:100%;"><span style="display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:8px;font-size:11.5px;font-weight:700;white-space:nowrap;background:${bg};color:${c};border:1px solid ${bd};line-height:1.3;">${icon}<span>${label}</span></span></div>`;
                td.style.overflow = 'visible';
                return td;
            }
        },
        origen: {
            data: 'origen', title: 'Origen', readOnly: true, width: colWidths['origen'] || 140, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const v = value || '-';
                const safe = v.replace(/"/g, '&quot;');
                td.innerHTML = `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;color:#475569;" title="${safe}">${v}</div>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
        setter: {
            data: 'setter', title: 'Setter', readOnly: true, width: colWidths['setter'] || 100, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const val = (value || '').toUpperCase().trim();
                let badge = '<span style="color:#94a3b8;font-weight:500;">-</span>';
                if (val === 'CO') {
                    badge = '<span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;letter-spacing:0.04em;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;">CO</span>';
                } else if (val === 'REC') {
                    badge = '<span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:800;letter-spacing:0.04em;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;">REC</span>';
                } else if (val && val !== '-') {
                    badge = `<span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;background:#f8fafc;color:#475569;border:1px solid #e2e8f0;">${val}</span>`;
                }
                td.innerHTML = `<div style="display:flex;align-items:center;height:100%;">${badge}</div>`;
                td.style.overflow = 'visible';
                return td;
            }
        },
        fase: {
            data: 'fase', title: 'Fase', readOnly: true, width: colWidths['fase'] || 130, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const f = (value || '').toLowerCase();
                let bg = '#f1f5f9';
                let c = '#475569';
                let bd = '#e2e8f0';
                if (f.includes('pros') || f.includes('descub')) { bg = '#eff6ff'; c = '#1d4ed8'; bd = '#bfdbfe'; }
                else if (f.includes('cotiz') || f.includes('prop')) { bg = '#fefce8'; c = '#a16207'; bd = '#fef08a'; }
                else if (f.includes('negoc')) { bg = '#fef2f2'; c = '#b91c1c'; bd = '#fecaca'; }
                else if (f.includes('ganad')) { bg = '#f0fdf4'; c = '#15803d'; bd = '#bbf7d0'; }
                td.innerHTML = `<div style="display:flex;align-items:center;height:100%;"><span style="display:inline-block;padding:3px 10px;border-radius:99px;font-size:11px;font-weight:700;white-space:nowrap;background:${bg};color:${c};border:1px solid ${bd};line-height:1.4;">${value || ''}</span></div>`;
                td.style.overflow = 'visible';
                return td;
            }
        },
        creada: {
            data: 'creada',
            type: 'date',
            dateFormat: 'DD/MM/YYYY',
            correctFormat: true,
            title: 'Creada',
            readOnly: true,
            width: Math.max(colWidths['creada'] || 150, 150),
            wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                td.innerHTML = `<span style="font-size:12.5px;color:#64748b;font-weight:500;font-variant-numeric:tabular-nums;">${value || '-'}</span>`;
                return td;
            }
        },
        categoria: {
            data: 'categoria', title: 'Categoría de Interés', readOnly: true, width: colWidths['categoria'] || 165, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const v = value || '-';
                const safe = String(v).replace(/"/g, '&quot;');
                if (v === '-') {
                    td.innerHTML = `<div style="display:flex;align-items:center;height:100%;"><span style="font-size:12.5px;color:#94a3b8;font-weight:500;">-</span></div>`;
                } else {
                    td.innerHTML = `<div style="display:flex;align-items:center;height:100%;overflow:hidden;"><span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:11.5px;font-weight:600;white-space:nowrap;background:#f8fafc;color:#334155;border:1px solid #e2e8f0;overflow:hidden;text-overflow:ellipsis;max-width:100%;line-height:1.4;" title="${safe}">${v}</span></div>`;
                }
                td.style.overflow = 'hidden';
                return td;
            }
        },
        valor: {
            data: 'valor', title: 'Valor', readOnly: true, width: colWidths['valor'] || 130, wordWrap: false,
            renderer(_: unknown, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const num = Number(value) || 0;
                const fmt = new Intl.NumberFormat('es-CO', { style:'currency', currency:'COP', minimumFractionDigits:0, notation: num >= 1_000_000 ? 'compact' : 'standard', compactDisplay:'short' }).format(num);
                td.innerHTML = `<span style="font-weight:700;color:#0f172a;font-size:13px;font-variant-numeric:tabular-nums;letter-spacing:-0.01em;">${fmt}</span>`;
                td.style.textAlign = 'right';
                return td;
            }
        },
        cierre: {
            data: 'cierre',
            type: 'date',
            dateFormat: 'DD/MM/YYYY',
            correctFormat: true,
            title: 'Cierre',
            readOnly: true,
            width: Math.max(colWidths['cierre'] || 120, 115),
            wordWrap: false,
            renderer(instance: any, td: HTMLTableCellElement, row: number, ___: number, ____: string, value: any) {
                const physicalRow = instance.toPhysicalRow ? instance.toPhysicalRow(row) : row;
                const rowData = instance.getSourceDataAtRow(physicalRow);
                const overdue = rowData?.cierre_overdue;
                const clr = overdue ? '#dc2626' : '#64748b';
                const fw = overdue ? '700' : '500';
                const calIcon = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${clr}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;opacity:0.7;"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
                td.innerHTML = `<div style="display:flex;align-items:center;gap:5px;height:100%;">${calIcon}<span style="font-size:12.5px;color:${clr};font-weight:${fw};font-variant-numeric:tabular-nums;">${value || '-'}</span></div>`;
                return td;
            }
        },
        vendedor: {
            data: 'vendedor', title: 'Vendedor', readOnly: true, width: colWidths['vendedor'] || 170, wordWrap: false,
            renderer(_: any, td: HTMLTableCellElement, __: number, ___: number, ____: string, value: any) {
                const name = value || 'Sin asignar';
                const initials = name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase();
                let hash = 0;
                for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
                const hue = Math.abs(hash) % 360;
                const bg = `hsl(${hue},45%,92%)`;
                const fg = `hsl(${hue},55%,35%)`;
                const safe = name.replace(/"/g, '&quot;');
                td.innerHTML = `<div style="display:flex;align-items:center;gap:8px;height:100%;overflow:hidden;"><div style="width:26px;height:26px;border-radius:50%;background:${bg};color:${fg};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;flex-shrink:0;letter-spacing:0.02em;">${initials}</div><span style="font-size:12.5px;color:#334155;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safe}">${name}</span></div>`;
                td.style.overflow = 'hidden';
                return td;
            }
        },
    };

    // Convierte cada celda en un enlace real a la oportunidad (las columnas "nombre" y
    // "cuenta" ya lo son), para que clic central / Ctrl+clic / clic derecho abran
    // una pestaña nueva de forma nativa.
    const withOpportunityRowLink = <T extends { data: string; renderer?: unknown }>(def: T): T => {
        if (def.data === 'nombre' || def.data === 'cuenta' || typeof def.renderer !== 'function') return def;
        const baseRenderer = def.renderer as (...args: unknown[]) => unknown;
        return {
            ...def,
            renderer(instance: HotInstanceLike | null | undefined, td: HTMLTableCellElement, row: number, ...rest: unknown[]) {
                const result = baseRenderer(instance, td, row, ...rest);
                const physicalRow = instance && typeof instance.toPhysicalRow === 'function' ? instance.toPhysicalRow(row) : row;
                const rowData = instance && typeof instance.getSourceDataAtRow === 'function'
                    ? (instance.getSourceDataAtRow(physicalRow) as { id?: string } | undefined)
                    : undefined;
                if (rowData?.id) wrapCellInRowLink(td, `/oportunidades/${rowData.id}`);
                return result ?? td;
            }
        } as T;
    };

    const hotColumns = [
        // Solo las columnas visibles, en el orden que eligió el usuario
        ...visibleColumns
            .map(key => ALL_COLUMN_DEFS[key])
            .filter(Boolean)
            .map(withOpportunityRowLink)
    ];

    const getPhaseBadge = (fase: string) => {
        const lowerFase = fase.toLowerCase();
        let colorClass = 'bg-slate-100 text-slate-700 border-slate-200';
        if (lowerFase.includes('ganada')) colorClass = 'bg-emerald-100 text-emerald-700 border-emerald-200';
        else if (lowerFase.includes('perdida')) colorClass = 'bg-rose-100 text-rose-700 border-rose-200';
        else if (lowerFase.includes('propuesta') || lowerFase.includes('acuerdo')) colorClass = 'bg-blue-100 text-blue-700 border-blue-200';
        else if (lowerFase.includes('prospección') || lowerFase.includes('pros.')) colorClass = 'bg-amber-100 text-amber-700 border-amber-200';
        
        return <span className={cn("px-2.5 py-1 rounded-full text-[11px] font-bold border whitespace-nowrap", colorClass)}>{fase}</span>;
    };

    const formatCurrency = (value: number) => {
        return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(value);
    };

    const getInitials = (name: string) => name ? name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() : '??';

    const [showAdvancedFilters, setShowAdvancedFilters] = useState(() => Boolean(
        searchParams.get('oppId') || searchParams.get('id') ||
        searchParams.get('channel') || searchParams.get('subclass') || searchParams.get('segment') ||
        searchParams.get('phase') || searchParams.get('phases') || searchParams.get('origin') || searchParams.get('start') ||
        searchParams.get('end') || searchParams.get('startClose') || searchParams.get('endClose')
    ));
    const [showColumnPicker, setShowColumnPicker] = useState(false);
    const activeFilterCount = (selectedIdFilter ? 1 : 0) + selectedAccountOwnerIds.length + (selectedChannel ? 1 : 0) + (selectedSubclass ? 1 : 0) +
        (selectedSegment ? 1 : 0) + (selectedPhaseIds.length > 0 ? 1 : 0) + (selectedOrigin ? 1 : 0) +
        (startDate ? 1 : 0) + (endDate ? 1 : 0) +
        (startClosingDate ? 1 : 0) + (endClosingDate ? 1 : 0) +
        (selectedCountry ? 1 : 0) + (selectedCity ? 1 : 0) + (setterFilter ? 1 : 0);

    return (
        <div data-testid="opportunities-page" className="space-y-3.5 max-w-[1600px] mx-auto pb-8 md:pb-2 animate-in fade-in duration-300">
            {/* Header Rediseñado */}
            <div className="flex flex-col sm:flex-row justify-between sm:items-end gap-4 bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
                <div className="absolute top-0 right-0 w-64 h-64 bg-blue-50/80 rounded-full blur-3xl -mr-20 -mt-20 opacity-60 pointer-events-none"></div>
                <div className="absolute bottom-0 left-0 w-40 h-40 bg-indigo-50/50 rounded-full blur-2xl -ml-10 -mb-10 opacity-60 pointer-events-none"></div>
                <div className="flex flex-col gap-1.5 z-10">
                    <div className="flex items-center gap-3">
                        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                            Oportunidades
                        </h1>
                    </div>
                    <p className="text-slate-500 text-sm hidden sm:block">Gestiona y haz seguimiento a todas las oportunidades comerciales.</p>
                </div>
                <div className="z-10 w-full sm:w-auto mt-2 sm:mt-0">
                    <Link
                        href="/oportunidades/nueva"
                        data-testid="opportunities-create-button"
                        className="group bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white px-5 py-3 sm:py-2.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-blue-200 hover:shadow-lg hover:shadow-blue-300 transition-all active:scale-[0.98] w-full"
                    >
                        <Plus className="w-4 h-4 group-hover:rotate-90 transition-transform duration-300" />
                        Nueva Oportunidad
                    </Link>
                </div>
            </div>

            {/* Controles Principales */}
            <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-sm flex flex-col 2xl:flex-row justify-between gap-3 relative z-20">
                {/* Segmented Control para Tabs */}
                <div className="flex p-1 bg-slate-100/80 rounded-xl overflow-x-auto hide-scrollbar ring-1 ring-slate-200/50 inset-ring w-full 2xl:w-auto touch-pan-x shrink-0">
                    {[
                        { id: 'all', label: 'Todas' },
                        { id: 'mine', label: 'Mis Oportunidades' },
                        { id: 'collab', label: 'Colaboración' },
                        ...(userRole === 'ADMIN' ? [{ id: 'team', label: 'Equipo' }] : []),
                        // El asesor no ve la pestaña Web, salvo quien tiene visibilidad de toda la cartera.
                        ...(userRole === 'VENDEDOR' && !canViewAllAccountsContactsOpportunities(currentUser) ? [] : [{ id: 'web', label: 'Web' }])
                    ].map(t => (
                        <button
                            key={t.id}
                            onClick={() => handleTabChange(t.id as any)}
                            className={cn(
                                "px-4 py-2.5 sm:py-2 text-sm font-semibold rounded-lg transition-all duration-300 whitespace-nowrap flex-shrink-0 relative",
                                tab === t.id 
                                    ? "text-blue-700 bg-white shadow-sm ring-1 ring-slate-200/50" 
                                    : "text-slate-500 hover:text-slate-800 hover:bg-slate-200/50"
                            )}
                        >
                            {t.label}
                            {t.id === 'web' && tab === 'web' && !loading && (
                                <span className="ml-2 inline-flex items-center justify-center text-[10px] bg-blue-100 text-blue-700 py-0.5 px-2 rounded-full font-bold">{count}</span>
                            )}
                        </button>
                    ))}
                </div>

                <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center w-full 2xl:w-auto">
                    {canChooseOtherPortfolioUsers(currentUser) && (
                    <div className="hidden sm:block shrink-0">
                        <UserPickerFilter
                            multiple={true}
                            selectedUserIds={selectedAccountOwnerIds}
                            onUsersSelect={handleUsersSelect}
                        />
                    </div>
                    )}
                    <div className="shrink-0">
                        <QuickDateFilter
                            idleLabel="Fecha de creación"
                            title="Fecha de creación"
                            todayLabel="Creadas hoy"
                            startDate={startDate}
                            endDate={endDate}
                            statusFilter={statusFilter}
                            onDateChange={({ startDate: sD, endDate: eD }) => {
                                setStartDateState(sD);
                                setStartDate(sD);
                                setEndDateState(eD);
                                setEndDate(eD);
                            }}
                        />
                        <QuickDateFilter
                            idleLabel="Fecha de cierre"
                            title="Fecha de cierre"
                            todayLabel="Cierre hoy"
                            startDate={startClosingDate}
                            endDate={endClosingDate}
                            onDateChange={({ startDate: sD, endDate: eD }) => {
                                setStartClosingDateState(sD);
                                setStartClosingDate(sD);
                                setEndClosingDateState(eD);
                                setEndClosingDate(eD);
                            }}
                        />
                    </div>
                    <div className="relative flex-1 min-w-[200px] sm:min-w-[220px]">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                        <input
                            type="text"
                            placeholder="Buscar oportunidades, cliente o celular..."
                            className="w-full pl-10 pr-9 py-2.5 sm:py-2 bg-slate-50 hover:bg-slate-100 focus:bg-white border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-slate-400 placeholder:font-normal"
                            value={inputValue}
                            onChange={(e) => setInputValue(e.target.value)}
                        />
                        {inputValue && (
                            <button
                                type="button"
                                onClick={() => setInputValue("")}
                                className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-200 transition-colors cursor-pointer"
                                title="Limpiar búsqueda"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        )}
                    </div>
                    <button 
                        onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
                        className={cn(
                            "p-2.5 sm:p-2 rounded-xl border transition-all duration-300 flex items-center justify-center shrink-0 cursor-pointer",
                            showAdvancedFilters 
                                ? "bg-blue-50 border-blue-200 text-blue-700 shadow-inner" 
                                : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800 hover:border-slate-300 shadow-sm"
                        )}
                        title="Filtros Avanzados"
                    >
                        <Filter className={cn("w-4 h-4 transition-transform duration-300", showAdvancedFilters && "fill-blue-100")} />
                        <span className="hidden sm:inline text-xs font-semibold">Filtros</span>
                        {activeFilterCount > 0 && <span className="-ml-1 rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">{activeFilterCount}</span>}
                    </button>

                    {/* Botón selector de columnas */}
                    <div className="relative shrink-0">
                        <button
                            onClick={() => setShowColumnPicker(!showColumnPicker)}
                            className={cn(
                                "p-2.5 sm:p-2 rounded-xl border transition-all duration-300 flex items-center justify-center shrink-0 cursor-pointer",
                                showColumnPicker
                                    ? "bg-indigo-50 border-indigo-200 text-indigo-700 shadow-inner"
                                    : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800 hover:border-slate-300 shadow-sm"
                            )}
                            title="Columnas visibles"
                        >
                            <Columns3 className="w-4 h-4" />
                        </button>

                        {/* Popup selector de columnas */}
                        {showColumnPicker && (
                            <>
                                {/* Overlay para cerrar al hacer click fuera */}
                                <div
                                    onClick={() => setShowColumnPicker(false)}
                                />
                                <div
                                    className={cn(
                                        "absolute right-0 top-full mt-2 z-50 bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-200/60 p-4 animate-in fade-in slide-in-from-top-2 duration-200",
                                        canReorderColumns ? "w-64" : "w-52"
                                    )}
                                    data-testid="opp-column-picker"
                                >
                                    <div className="flex items-center justify-between mb-1">
                                        <p className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                                            {canReorderColumns ? 'Organizar columnas' : 'Columnas visibles'}
                                        </p>
                                        <div className="flex items-center gap-2">
                                            <button
                                                onClick={() => updateTablePrefs(prev => ({ ...prev, hidden: [] }))}
                                                className="text-[10px] text-indigo-600 hover:text-indigo-800 font-semibold transition-colors"
                                            >
                                                Todas
                                            </button>
                                            {canReorderColumns && (
                                                <button
                                                    onClick={() => updateTablePrefs(() => defaultOpportunityTablePrefs(OPPORTUNITY_TABLE_COLUMN_KEYS))}
                                                    className="text-[10px] text-slate-500 hover:text-slate-800 font-semibold transition-colors flex items-center gap-0.5"
                                                    title="Volver al orden y columnas por defecto"
                                                >
                                                    <RotateCcw className="w-3 h-3" /> Restablecer
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    {canReorderColumns && (
                                        <p className="text-[10px] text-slate-400 mb-2">Arrastra o usa las flechas para cambiar el orden. Se guarda para tu usuario.</p>
                                    )}
                                    <div className="flex flex-col gap-1 max-h-[60vh] overflow-y-auto">
                                        {orderedColumnOptions.map((col, index) => {
                                            const isVisible = !tablePrefs.hidden.includes(col.key);
                                            return (
                                                <div
                                                    key={col.key}
                                                    data-testid={`opp-column-option-${col.key}`}
                                                    draggable={canReorderColumns}
                                                    onDragStart={(e) => {
                                                        if (!canReorderColumns) return;
                                                        setDraggedColumnKey(col.key);
                                                        e.dataTransfer.effectAllowed = 'move';
                                                    }}
                                                    onDragOver={(e) => {
                                                        if (canReorderColumns && draggedColumnKey) e.preventDefault();
                                                    }}
                                                    onDrop={(e) => {
                                                        e.preventDefault();
                                                        dropColumnOn(col.key);
                                                    }}
                                                    onDragEnd={() => setDraggedColumnKey(null)}
                                                    className={cn(
                                                        "flex items-center gap-1 rounded-lg transition-all duration-150",
                                                        draggedColumnKey === col.key && "opacity-40",
                                                        isVisible ? "bg-indigo-50" : "hover:bg-slate-50"
                                                    )}
                                                >
                                                    {canReorderColumns && (
                                                        <GripVertical className="w-3.5 h-3.5 text-slate-300 shrink-0 ml-1 cursor-grab" />
                                                    )}
                                                    <button
                                                        onClick={() => toggleColumn(col.key)}
                                                        className={cn(
                                                            "flex items-center gap-3 px-2 py-2 text-sm font-medium flex-1 text-left min-w-0",
                                                            isVisible ? "text-indigo-700" : "text-slate-500 hover:text-slate-700"
                                                        )}
                                                    >
                                                        <span className={cn(
                                                            "w-4 h-4 rounded flex items-center justify-center border transition-all shrink-0",
                                                            isVisible ? "bg-indigo-600 border-indigo-600" : "border-slate-300"
                                                        )}>
                                                            {isVisible && (
                                                                <Check className="w-2.5 h-2.5 text-white" strokeWidth={3} />
                                                            )}
                                                        </span>
                                                        <span className="truncate">{col.label}</span>
                                                    </button>
                                                    {canReorderColumns && (
                                                        <div className="flex flex-col pr-1">
                                                            <button
                                                                onClick={() => moveColumn(col.key, -1)}
                                                                disabled={index === 0}
                                                                className="p-0.5 text-slate-400 hover:text-indigo-700 disabled:opacity-20 disabled:cursor-not-allowed"
                                                                title="Mover a la izquierda"
                                                                aria-label={`Mover ${col.label} antes`}
                                                            >
                                                                <ChevronUp className="w-3 h-3" />
                                                            </button>
                                                            <button
                                                                onClick={() => moveColumn(col.key, 1)}
                                                                disabled={index === orderedColumnOptions.length - 1}
                                                                className="p-0.5 text-slate-400 hover:text-indigo-700 disabled:opacity-20 disabled:cursor-not-allowed"
                                                                title="Mover a la derecha"
                                                                aria-label={`Mover ${col.label} después`}
                                                            >
                                                                <ChevronDown className="w-3 h-3" />
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {/* Advanced Filters Drawer */}
            {showAdvancedFilters && (
                <div className="animate-in fade-in slide-in-from-top-4 duration-300">
                    <OpportunityFilters
                        onFilterChange={handleFilterChange}
                        initialIdFilter={selectedIdFilter}
                        initialChannelId={selectedChannel}
                        initialSubclassId={selectedSubclass}
                        initialSegmentId={selectedSegment}
                        initialPhaseIds={selectedPhaseIds}
                        initialOrigin={selectedOrigin}
                        initialPlanta={selectedPlanta}
                        initialFamilia={selectedFamilia}
                        initialDates={{
                            startDate,
                            endDate,
                            startClosingDate,
                            endClosingDate
                        }}
                    />
                </div>
            )}

            {/* Listado (Tarjetas en Móvil, Tabla en Desktop) */}
            <div className="flex flex-col relative min-h-[450px] transition-all duration-300">
                {(!loading || opportunities.length > 0) && (
                    <div className="flex flex-wrap items-center justify-between sm:justify-end mb-3 px-1 z-10 gap-2">
                        {totalAmount > 0 && (
                            <span className="text-sm font-medium text-slate-500 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-sm flex items-center gap-2">
                                Total valor: <strong className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md font-bold">{formatCurrency(totalAmount)}</strong>
                            </span>
                        )}
                        <span className="text-sm font-medium text-slate-500 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-sm flex items-center gap-2">
                            Total de registros: <strong className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md font-bold">{count !== undefined && count !== null ? count : opportunities.length}</strong>
                        </span>
                    </div>
                )}
                {(loading && opportunities.length === 0) ? (
                    <div data-testid="opportunities-loading" className="space-y-2">
                        {[1, 2, 3, 4, 5, 6].map((i) => (
                            <div key={i} className="h-20 bg-slate-100 rounded-xl animate-pulse border border-slate-200" />
                        ))}
                    </div>
                ) : opportunities.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col items-center justify-center p-10 sm:p-16 text-center h-full my-auto animate-in fade-in zoom-in-95 duration-500">
                        <div className="w-20 h-20 sm:w-24 sm:h-24 bg-slate-50 rounded-full flex items-center justify-center mb-5 border border-slate-100 shadow-inner">
                            <Briefcase className="w-10 h-10 text-slate-300" />
                        </div>
                        <h3 className="text-lg sm:text-xl font-bold text-slate-900 mb-2">No hay oportunidades</h3>
                        <p className="text-slate-500 max-w-sm text-sm leading-relaxed">Prueba ajustando los filtros de búsqueda o crea una nueva oportunidad comercial para verla aquí.</p>
                    </div>
                ) : (
                    <>
                        {/* VISTA MÓVIL: Tarjetas */}
                        <div className="grid grid-cols-1 gap-3 md:hidden">
                            {opportunities.map((opp) => {
                                const actSummary = opp.activity_summary || computeOpportunityActivitySummary(opp.actividades);
                                return (
                                <div key={opp.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col hover:border-blue-300 active:scale-[0.99] transition-all relative">
                                    <div className="p-4 border-b border-slate-100 flex justify-between items-start gap-3">
                                        <div className="flex-1 min-w-0">
                                            <div className="font-bold text-slate-900 text-sm mb-0.5 truncate">
                                                {opp.account_id ? (
                                                    <Link href={`/cuentas?id=${opp.account_id}`} className="hover:text-blue-600 transition-colors">
                                                        {opp.account?.nombre || "Sin cuenta"}
                                                    </Link>
                                                ) : (
                                                    opp.account?.nombre || "Sin cuenta"
                                                )}
                                            </div>
                                            <div className="text-slate-500 text-[11.5px] truncate font-medium flex items-center gap-1 flex-wrap mb-0.5">
                                                <span>{opp.account?.ciudad || "Sin ciudad"}</span>
                                                <span className="text-slate-300">•</span>
                                                <span>{opp.account?.pais_id ? (countryMap[opp.account.pais_id] || "Colombia") : (opp.account?.pais || "Colombia")}</span>
                                                <span className="text-slate-300">•</span>
                                                <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded text-[10.5px] font-bold">{opp.account?.canal_id || "-"}</span>
                                                {Boolean((opp as any).setter) && (
                                                    <>
                                                        <span className="text-slate-300">•</span>
                                                        <span className={cn(
                                                            "px-1.5 py-0.5 rounded text-[10.5px] font-bold uppercase",
                                                            (opp as any).setter === 'CO' ? "bg-blue-100 text-blue-700" :
                                                            (opp as any).setter === 'REC' ? "bg-emerald-100 text-emerald-700" :
                                                            "bg-slate-100 text-slate-700"
                                                        )}>
                                                            {(opp as any).setter}
                                                        </span>
                                                    </>
                                                )}
                                            </div>
                                            <div className="text-slate-600 text-xs truncate font-medium">
                                                <Link href={`/oportunidades/${opp.id}`} className="hover:text-blue-600 transition-colors">
                                                    {opp.nombre || "Sin nombre"}
                                                </Link>
                                            </div>
                                        </div>
                                        <div className="shrink-0 flex items-start">
                                            {getPhaseBadge(opp.fase_data?.nombre || 'Pros.')}
                                        </div>
                                    </div>
                                    
                                    <div className="p-4 bg-slate-50/50 grid grid-cols-2 gap-y-3 gap-x-2 text-xs">
                                        <div>
                                            <span className="block text-slate-400 mb-1">Valor</span>
                                            <span className="font-bold text-slate-800">{formatCurrency(opp.amount || 0)}</span>
                                        </div>
                                        <div>
                                            <span className="block text-slate-400 mb-1">Cierre Est.</span>
                                            <span className="font-medium text-slate-700">{opp.fecha_cierre_estimada ? new Date(opp.fecha_cierre_estimada).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' }) : "-"}</span>
                                        </div>
                                        <div>
                                            <span className="block text-slate-400 mb-1">Vendedor</span>
                                            <div className="flex items-center gap-1.5 font-medium text-slate-700 truncate">
                                                <div className="w-5 h-5 shrink-0 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[9px] font-bold">
                                                    {getInitials(opp.vendedor?.full_name || "Sin")}
                                                </div>
                                                <span className="truncate">{opp.vendedor?.full_name || "Sin asignar"}</span>
                                            </div>
                                        </div>
                                        <div className="col-span-2 pt-1 border-t border-slate-100 flex items-center justify-between">
                                            <span className="text-slate-400 font-medium">Actividades:</span>
                                            <div>
                                                {actSummary.status === 'overdue' ? (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-bold bg-red-100 text-red-700 border border-red-200">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                                                        {actSummary.label}
                                                    </span>
                                                ) : actSummary.status === 'scheduled' ? (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-bold bg-blue-100 text-blue-700 border border-blue-200">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                                                        {actSummary.label}
                                                    </span>
                                                ) : actSummary.status === 'completed' ? (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                        {actSummary.label}
                                                    </span>
                                                ) : (
                                                    <span className="text-slate-400 text-xs">Sin actividad</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    
                                    <div className="flex divide-x divide-slate-100 border-t border-slate-100 bg-white">
                                        <Link 
                                            href={`/oportunidades/${opp.id}`}
                                            onClick={() => {
                                                const params = new URLSearchParams(Array.from(searchParams.entries()));
                                                params.set('id', opp.id);
                                                sessionStorage.setItem('crm_oportunidades_state', params.toString());
                                            }}
                                            className="flex-1 py-3 text-sm font-semibold text-blue-600 flex items-center justify-center gap-2 hover:bg-blue-50 active:bg-blue-100 transition-colors no-underline"
                                        >
                                            <Search className="w-4 h-4" /> Ver / Editar
                                        </Link>
                                    </div>
                                </div>
                                );
                            })}
                        </div>

                        {/* VISTA DESKTOP: Tabla Premium */}
                        <div className="hidden md:block bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden flex-1 animate-in fade-in duration-500">
                            <style>{`
                                .handsontable th {
                                    background: #f8fafc !important;
                                    color: #475569 !important;
                                    font-weight: 700 !important;
                                    font-size: 11.5px !important;
                                    text-transform: uppercase !important;
                                    letter-spacing: 0.05em !important;
                                    border-bottom: 1px solid #e2e8f0 !important;
                                    border-right: 1px solid #f1f5f9 !important;
                                    padding: 12px 10px !important;
                                }
                                .handsontable td {
                                    font-size: 13px !important;
                                    border-bottom: 1px solid #f1f5f9 !important;
                                    border-right: 1px solid #f8fafc !important;
                                    padding: 10px 10px !important;
                                    vertical-align: middle !important;
                                    transition: background-color 0.15s ease !important;
                                }
                                .handsontable tr:hover td {
                                    background-color: #f8fafc !important;
                                }
                                .ht_clone_top th {
                                    box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05) !important;
                                }
                                .handsontable .htAutocompleteArrow {
                                    color: #94a3b8 !important;
                                }
                                /* ── Scrollbar ── */
                                .opp-hot-wrap .ht_master .wtHolder {
                                    scrollbar-width: thin;
                                    scrollbar-color: #c7d2de transparent;
                                }
                                .opp-hot-wrap .ht_master .wtHolder::-webkit-scrollbar { width: 6px; height: 6px; }
                                .opp-hot-wrap .ht_master .wtHolder::-webkit-scrollbar-thumb {
                                    background: #c7d2de; border-radius: 99px;
                                }
                                .opp-hot-wrap .ht_master .wtHolder::-webkit-scrollbar-track { background: transparent; }

                                /* ── Header Cells (Column Titles & Corner) ── */
                                .opp-hot-wrap .handsontable thead th,
                                .opp-hot-wrap .handsontable .ht_clone_top th,
                                .opp-hot-wrap .handsontable .ht_clone_top_inline_start_corner th {
                                    background: linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%) !important;
                                    color: #475569 !important;
                                    font-size: 10.5px !important;
                                    font-weight: 800 !important;
                                    letter-spacing: 0.08em !important;
                                    text-transform: uppercase !important;
                                    border-bottom: 2px solid #e2e8f0 !important;
                                    border-right: 1px solid #e8ecf1 !important;
                                    padding: 0 14px !important;
                                    height: 40px !important;
                                    min-height: 40px !important;
                                    max-height: 40px !important;
                                    line-height: 40px !important;
                                    white-space: nowrap !important;
                                    box-sizing: border-box !important;
                                }
                                .opp-hot-wrap .handsontable th:last-child {
                                    border-right: none !important;
                                }

                                /* ── Body Cells & Row Headers Alignment ── */
                                .opp-hot-wrap .handsontable tbody tr,
                                .opp-hot-wrap .handsontable tbody td,
                                .opp-hot-wrap .handsontable tbody th,
                                .opp-hot-wrap .handsontable .ht_clone_inline_start tbody th,
                                .opp-hot-wrap .handsontable .ht_clone_inline_start tbody td {
                                    height: 38px !important;
                                    min-height: 38px !important;
                                    max-height: 38px !important;
                                    line-height: 38px !important;
                                    box-sizing: border-box !important;
                                    vertical-align: middle !important;
                                    white-space: nowrap !important;
                                    overflow: hidden !important;
                                    text-overflow: ellipsis !important;
                                }

                                .opp-hot-wrap .handsontable tbody th.rowHeader {
                                    background: #f8fafc !important;
                                    color: #94a3b8 !important;
                                    font-size: 10px !important;
                                    font-weight: 600 !important;
                                    border-right: 1px solid #e2e8f0 !important;
                                    border-bottom: 1px solid #f1f5f9 !important;
                                    text-align: center !important;
                                    width: 42px !important;
                                    min-width: 42px !important;
                                    max-width: 42px !important;
                                }

                                .opp-hot-wrap .handsontable tbody td {
                                    font-size: 13px !important;
                                    color: #334155 !important;
                                    border-bottom: 1px solid #f1f5f9 !important;
                                    border-right: 1px solid transparent !important;
                                    padding: 0 14px !important;
                                    font-family: inherit !important;
                                    transition: background 0.15s ease, box-shadow 0.15s ease !important;
                                }

                                /* ── Zebra Striping ── */
                                .opp-hot-wrap .handsontable tr:nth-child(even) td {
                                    background: #fafbfd !important;
                                }
                                .opp-hot-wrap .handsontable tr:nth-child(odd) td {
                                    background: #ffffff !important;
                                }

                                /* ── Row Hover ── */
                                .opp-hot-wrap .handsontable tbody tr:hover td {
                                    background: #eff6ff !important;
                                    cursor: pointer;
                                }
                                .opp-hot-wrap .handsontable tbody tr:hover td:first-child {
                                    box-shadow: inset 3px 0 0 0 #3b82f6 !important;
                                }

                                /* ── Selection: sin selector tipo Excel (rango azul, borde y fill handle) ── */
                                .opp-hot-wrap .handsontable .wtBorder {
                                    display: none !important;
                                }

                                /* ── Dropdown Filter Popover ── */
                                .opp-hot-wrap .handsontable .htDropdownMenu,
                                .htDropdownMenu .ht_master .wtHolder {
                                    border-radius: 12px !important;
                                    overflow: hidden !important;
                                }
                                .htDropdownMenu {
                                    box-shadow: 0 12px 40px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.06) !important;
                                    border: none !important;
                                    border-radius: 12px !important;
                                }
                                .opp-hot-wrap .handsontable .changeType {
                                    border-color: #e2e8f0 !important;
                                }

                                /* ── Column Resize Handle ── */
                                .opp-hot-wrap .handsontable .manualColumnResizer {
                                    border-right: 3px solid #2563eb !important;
                                    opacity: 0;
                                    transition: opacity 0.15s ease;
                                    cursor: col-resize !important;
                                    width: 5px !important;
                                }
                                .opp-hot-wrap .handsontable th:hover .manualColumnResizer,
                                .opp-hot-wrap .handsontable .manualColumnResizer.active,
                                .opp-hot-wrap .handsontable .manualColumnResizer:hover {
                                    opacity: 1 !important;
                                    background-color: #3b82f6 !important;
                                }

                                /* ── Corner Header ── */
                                .opp-hot-wrap .handsontable .ht_clone_top_inline_start_corner th {
                                    background: linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%) !important;
                                    border-right: 1px solid #e2e8f0 !important;
                                    border-bottom: 2px solid #e2e8f0 !important;
                                }

                                /* ── Force single-line cells ── */
                                .opp-hot-wrap .handsontable td {
                                    white-space: nowrap !important;
                                    overflow: hidden !important;
                                    text-overflow: ellipsis !important;
                                }
                            `}</style>
                            <div
                                ref={tableContainerRef}
                                className="w-full relative z-0 opp-hot-wrap"
                                style={{ minHeight: '400px' }}
                                onClickCapture={(e) => {
                                    const target = e.target as HTMLElement;
                                    const btn = target.closest('.changeType');
                                    if (btn) {
                                        const th = btn.closest('th');
                                        const colKey = th?.getAttribute('data-col-key');
                                        if (colKey === 'creada' || colKey === 'cierre') {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            const rect = btn.getBoundingClientRect();
                                            setHeaderDateFilterAnchor({
                                                top: rect.bottom + 6,
                                                left: Math.max(16, Math.min(rect.left - 120, window.innerWidth - 360)),
                                                title: colKey === 'creada' ? 'Fecha de Creación' : 'Fecha de Cierre',
                                                colKey: colKey as 'creada' | 'cierre'
                                            });
                                        } else if (colKey === 'vendedor' && !canChooseOtherPortfolioUsers(currentUser)) {
                                            e.preventDefault();
                                            e.stopPropagation();
                                        } else if (isToolbarOwnedTableColumn('oportunidades', colKey) && colKey !== 'creada' && colKey !== 'cierre') {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            const rect = btn.getBoundingClientRect();
                                            const titleMap: Record<string, string> = {
                                                canal: 'Canal de Venta',
                                                fase: 'Fase del Negocio',
                                                vendedor: 'Asignado a',
                                                origen: 'Origen Oportunidad',
                                                setter: 'Setter',
                                                pais: 'País de la Cuenta',
                                                ciudad: 'Ciudad de la Cuenta'
                                            };
                                            setHeaderColumnFilterAnchor({
                                                top: rect.bottom + 6,
                                                left: Math.max(16, Math.min(rect.left - 100, window.innerWidth - 320)),
                                                title: titleMap[colKey] || colKey,
                                                colKey
                                            });
                                        }
                                    }
                                }}
                                onMouseDownCapture={(e) => {
                                    const target = e.target as HTMLElement;
                                    const btn = target.closest('.changeType');
                                    if (btn) {
                                        const th = btn.closest('th');
                                        const colKey = th?.getAttribute('data-col-key');
                                        if (isToolbarOwnedTableColumn('oportunidades', colKey)) {
                                            e.stopPropagation();
                                        }
                                    }
                                }}
                            >
                                <HotTable
                                    ref={hotTableRef}
                                    data={hotData}
                                    columns={hotColumns}
                                    rowHeaders={true}
                                    colHeaders={true}
                                    filters={true}
                                    dropdownMenu={true}
                                    manualColumnResize={true}
                                    disableVisualSelection={true}
                                    fillHandle={false}
                                    afterColumnResize={(width: number, col: number) => handleColumnResize(width, col)}
                                    afterScrollVertically={triggerLoadMore}
                                    beforeDropdownMenuShow={(instance: any) => {
                                        const activeRange = instance.hot?.getSelectedRangeActive();
                                        const col = activeRange ? activeRange.highlight?.col : -1;
                                        const activeKeys = visibleColumns;
                                        const colKey = activeKeys[col];
                                        if (isToolbarOwnedTableColumn('oportunidades', colKey)) {
                                            setTimeout(() => {
                                                instance.close();
                                            }, 0);
                                        }
                                    }}
                                    afterFilter={(conditionsStack: any[]) => {
                                        if (!conditionsStack || !Array.isArray(conditionsStack)) return;
                                        const activeKeys = visibleColumns;
                                        for (const colFilter of conditionsStack) {
                                            const colKey = activeKeys[colFilter.column];
                                            if (colKey === 'creada' && colFilter.conditions && colFilter.conditions.length > 0) {
                                                const cond = colFilter.conditions[0];
                                                const condName = (cond.name || '').toLowerCase();
                                                const args = cond.args || [];
                                                if (condName.includes('before') || condName.includes('antes') || condName.includes('less')) {
                                                    const d = parseHandsontableDate(args[0]);
                                                    if (d) {
                                                        setEndDateState(d);
                                                        setEndDate(d);
                                                        setStartDateState(null);
                                                        setStartDate(null);
                                                    }
                                                } else if (condName.includes('after') || condName.includes('despues') || condName.includes('greater')) {
                                                    const d = parseHandsontableDate(args[0]);
                                                    if (d) {
                                                        setStartDateState(d);
                                                        setStartDate(d);
                                                        setEndDateState(null);
                                                        setEndDate(null);
                                                    }
                                                } else if (condName.includes('between') || condName.includes('entre')) {
                                                    const d1 = parseHandsontableDate(args[0]);
                                                    const d2 = parseHandsontableDate(args[1]);
                                                    if (d1 && d2) {
                                                        setStartDateState(d1);
                                                        setStartDate(d1);
                                                        setEndDateState(d2);
                                                        setEndDate(d2);
                                                    }
                                                } else if (condName === 'today' || condName === 'hoy') {
                                                    const todayStr = new Date().toISOString().split('T')[0];
                                                    setStartDateState(todayStr);
                                                    setStartDate(todayStr);
                                                    setEndDateState(todayStr);
                                                    setEndDate(todayStr);
                                                }
                                            }
                                        }
                                    }}
                                    width="100%"
                                    height={showAdvancedFilters ? "calc(100vh - 490px)" : "calc(100vh - 280px)"}
                                    autoColumnSize={false}
                                    autoRowSize={false}
                                    rowHeights={38}
                                    renderAllRows={false}
                                    licenseKey="non-commercial-and-evaluation"
                                    afterOnCellMouseDown={(event: MouseEvent | TouchEvent, coords: { row: number; col: number }) => {
                                        if (coords.row === -1) {
                                            const target = event?.target as HTMLElement;
                                            const isDropdownBtn = target?.closest('.changeType') || target?.closest('.htDropdownMenu') || target?.classList?.contains('changeType');
                                            if (isDropdownBtn) {
                                                // User clicked the filter dropdown button [▼], do NOT toggle sort!
                                                return;
                                            }
                                            const colDef = hotColumns[coords.col];
                                            if (colDef) {
                                                const fieldSortMap: Record<string, string> = {
                                                    'cuenta': 'account_nombre',
                                                    'nombre': 'nombre',
                                                    'creada': 'created_at',
                                                    'valor': 'amount',
                                                    'cierre': 'fecha_cierre_estimada'
                                                };
                                                const sortKey = fieldSortMap[colDef.data];
                                                if (sortKey) handleSort(sortKey);
                                            }
                                            return;
                                        }
                                        if (coords.row >= 0) {
                                            const mouseEvent = event as MouseEvent;
                                            const opp = resolveHotRowData(hotTableRef.current?.hotInstance, coords.row, hotData);
                                            if (mouseEvent?.button === 2) {
                                                // Clic derecho: permitir menú contextual nativo
                                                return;
                                            }
                                            if (isNewTabClick(mouseEvent)) {
                                                // Clic central / Ctrl / Cmd / Shift: abrir en pestaña nueva sin mover la actual.
                                                // Clic central sobre un <a>: lo abre el navegador de forma nativa (en segundo plano).
                                                // Ctrl/Cmd/Shift + clic: la tabla vuelve a renderizar la celda entre mousedown y
                                                // mouseup y el <a> se reemplaza, así que el navegador pierde el clic; por eso se abre aquí.
                                                const onLink = (mouseEvent?.target as HTMLElement | null)?.closest?.('a[href]');
                                                if (onLink && mouseEvent.button === 1) return;
                                                if (opp && opp.id) {
                                                    mouseEvent.preventDefault(); // evita el autoscroll del clic central
                                                    openLinkInBackgroundTab(`/oportunidades/${opp.id}`);
                                                }
                                                return;
                                            }
                                            if (opp && opp.id) {
                                                const params = new URLSearchParams(Array.from(searchParams.entries()));
                                                params.set('id', opp.id);
                                                sessionStorage.setItem('crm_oportunidades_state', params.toString());
                                                router.push(`/oportunidades/${opp.id}`);
                                            }
                                        }
                                    }}
                                    afterGetColHeader={(column: number, TH: HTMLTableCellElement) => {
                                        const colDef = hotColumns[column];
                                        if (colDef) {
                                            TH.setAttribute('data-col-key', colDef.data);
                                            TH.setAttribute('data-col-index', String(column));
                                            const fieldSortMap: Record<string, string> = {
                                                'cuenta': 'account_nombre',
                                                'nombre': 'nombre',
                                                'creada': 'created_at',
                                                'valor': 'amount',
                                                'cierre': 'fecha_cierre_estimada'
                                            };
                                            const sortKey = fieldSortMap[colDef.data];
                                            const isFiltered = isColumnFilterActive(colDef.data, {
                                                channel: selectedChannel,
                                                phase: selectedPhaseIds,
                                                ownerIds: selectedAccountOwnerIds,
                                                status: statusFilter,
                                                origin: selectedOrigin,
                                                country: selectedCountry,
                                                city: selectedCity,
                                                setter: setterFilter,
                                                startDate,
                                                endDate,
                                                startClose: startClosingDate,
                                                endClose: endClosingDate
                                            });

                                            const headerTitle = colDef.data === 'fase' && selectedPhaseIds.length > 0
                                                ? `${colDef.title} (${selectedPhaseIds.length})`
                                                : colDef.title;

                                            const header = TH.querySelector('.colHeader');
                                            if (sortKey) {
                                                TH.style.cursor = 'pointer';
                                                TH.title = 'Clic para ordenar ascendente o descendente';
                                                const sortIndicator = sortField === sortKey ? (sortAsc ? '↑' : '↓') : '↕';
                                                if (header) header.textContent = formatColumnHeaderTitle(headerTitle, sortIndicator, isFiltered);
                                            } else {
                                                if (header) header.textContent = formatColumnHeaderTitle(headerTitle, '', isFiltered);
                                            }
                                        }
                                    }}
                                    stretchH="all"
                                    className="text-sm font-sans"
                                />

                                {/* Popover flotante intuitivo anclado a la cabecera de la columna Creada / Cierre */}
                                <FloatingDateFilterPopover
                                    anchor={headerDateFilterAnchor}
                                    startDate={headerDateFilterAnchor?.colKey === 'cierre' ? startClosingDate : startDate}
                                    endDate={headerDateFilterAnchor?.colKey === 'cierre' ? endClosingDate : endDate}
                                    statusFilter={statusFilter}
                                    onDateChange={({ startDate: sD, endDate: eD }) => {
                                        if (headerDateFilterAnchor?.colKey === 'cierre') {
                                            setStartClosingDateState(sD);
                                            setStartClosingDate(sD);
                                            setEndClosingDateState(eD);
                                            setEndClosingDate(eD);
                                        } else {
                                            setStartDateState(sD);
                                            setStartDate(sD);
                                            setEndDateState(eD);
                                            setEndDate(eD);
                                        }
                                    }}
                                    onClose={() => setHeaderDateFilterAnchor(null)}
                                />

                                {/* Popover flotante intuitivo anclado a las cabeceras de columnas con catálogos maestros */}
                                <FloatingColumnFilterPopover
                                    anchor={headerColumnFilterAnchor}
                                    onClose={() => setHeaderColumnFilterAnchor(null)}
                                    selectedChannel={selectedChannel}
                                    onSelectChannel={(ch) => {
                                        setSelectedChannel(ch);
                                        setChannelFilter(ch);
                                    }}
                                    selectedPhaseIds={selectedPhaseIds}
                                    onSelectPhases={(ids) => {
                                        setSelectedPhaseIds(ids);
                                        setPhaseFilter(ids);
                                    }}
                                    selectedAccountOwnerIds={selectedAccountOwnerIds}
                                    onSelectAccountOwners={(owners) => {
                                        setSelectedAccountOwnerIds(owners);
                                        setAccountOwnerIds(owners);
                                    }}
                                    selectedOrigin={selectedOrigin}
                                    onSelectOrigin={(orig) => {
                                        setSelectedOrigin(orig);
                                        setOriginFilter(orig);
                                    }}
                                    selectedCountry={selectedCountry}
                                    onSelectCountry={(cId) => {
                                        setSelectedCountry(cId);
                                        setCountryFilter(cId);
                                    }}
                                    selectedSetter={setterFilter}
                                    onSelectSetter={(st) => setSetterFilter(st)}
                                    selectedCity={selectedCity}
                                    onSelectCity={(city) => {
                                        setSelectedCity(city);
                                        setCityFilter(city);
                                    }}
                                    displayCountries={displayCountries}
                                />
                            </div>

                            {/* Pie de tabla unificado en desktop: contador y paginación integrados */}
                            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200/80 flex justify-between items-center text-xs text-slate-500">
                                <div className="flex items-center gap-3">
                                    <div>
                                        Mostrando <strong className="text-slate-800 font-bold">{opportunities.length}</strong> de <strong className="text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md font-bold">{count !== undefined && count !== null ? count : opportunities.length}</strong> oportunidades
                                    </div>
                                    {totalAmount > 0 && (
                                        <div className="hidden sm:flex items-center gap-1.5 pl-3 border-l border-slate-200">
                                            <span className="text-slate-400">Total valor cargado:</span>
                                            <strong className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md font-bold">
                                                {formatCurrency(totalAmount)}
                                            </strong>
                                        </div>
                                    )}
                                </div>
                                {hasMore && (
                                    <button
                                        onClick={() => loadMore()}
                                        disabled={loading}
                                        className="px-3.5 py-1.5 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-100 hover:text-blue-600 transition-all shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                    >
                                        {loading && <div className="w-3 h-3 rounded-full border-2 border-slate-300 border-t-blue-600 animate-spin" />}
                                        {loading ? 'Cargando...' : 'Cargar más oportunidades'}
                                    </button>
                                )}
                            </div>
                        </div>
                    </>
                )}
                
                {/* Botón Cargar más exclusivo para móvil */}
                {hasMore && opportunities.length > 0 && (
                    <div ref={sentinelRef} className="flex justify-center mt-4 mb-4 px-2 md:hidden">
                        <button
                            onClick={() => loadMore()}
                            disabled={loading}
                            className="w-full flex items-center justify-center gap-2 px-6 py-3.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-50 active:scale-[0.98] transition-all shadow-sm disabled:opacity-50"
                        >
                            {loading && <Loader2 size={16} className="animate-spin" />}
                            {loading ? "Cargando..." : "Cargar más oportunidades"}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

export default function OpportunitiesPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-slate-400">Cargando aplicación...</div>}>
            <OpportunitiesContent />
        </Suspense>
    );
}
