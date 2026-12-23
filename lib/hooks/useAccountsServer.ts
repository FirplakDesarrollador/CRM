import { useState, useEffect, useCallback, useRef } from 'react';
import { canViewAllAccountsContactsOpportunities, sellerCanSeeAccount } from '@/lib/sellerVisibility';
import { shouldScopeAccountsByRole } from '@/lib/tiendaVisibility';
import { supabase } from '@/lib/supabase';
import { db } from '@/lib/db';
import { buildPhaseOutcomeMap, getPhaseOutcome } from '@/lib/opportunityPhase';
import { readFullPhaseCatalog } from '@/lib/phaseCatalogStore';
import { useCurrentUser } from '@/lib/hooks/useCurrentUser';
import { useSyncStore } from '@/lib/stores/useSyncStore';
import { matchesSearchTokens, getSearchTokens } from '@/lib/utils';
import { getCellphoneSearchDigits, findPhoneMatchesServer, findPhoneMatchesLocal } from '@/lib/phoneSearch';
import { buildAccountTokenOrFilter } from '@/lib/accountSearchHelpers';
import { sameArrayValues } from '@/lib/listQueryHelpers';
import { loadLocalUserDirectory, resolveUserDisplayName } from '@/lib/localUserDirectory';

export type AccountServer = {
    id: string;
    nombre: string;
    nit: string | null;
    nit_base: string | null;
    id_cuenta_principal: string | null;
    canal_id: string;
    subclasificacion_id?: number | null;
    es_premium: boolean;
    nivel_premium?: 'PREMIUM' | 'DESTACADO' | 'ACTIVO' | null;
    telefono: string | null;
    email: string | null;
    direccion: string | null;
    ciudad: string | null;
    pais_id?: number | null;
    departamento_id?: number | null;
    ciudad_id?: number | null;
    created_by: string | null;
    owner_user_id?: string | null;
    creator_name?: string | null;
    owner_name?: string | null;
    updated_at: string;
    created_at: string;
    contact_count?: number;
    potencial_venta?: number;
    _hasPendingSync?: boolean;
    comentarios?: string | null;
    ignorar_limites_descuento?: boolean;
    origen_cuenta?: string | null;
};

type UseAccountsServerProps = {
    pageSize?: number;
    /** Ignora filtros guardados en URL y sessionStorage; recomendado para comboboxes embebidos. */
    ignorePersistedFilters?: boolean;
    /** Consulta directa y liviana sobre CRM_Cuentas sin vistas pesadas ni conteo exacto. */
    lightweight?: boolean;
};

export function useAccountsServer({
    pageSize = 20,
    ignorePersistedFilters = false,
    lightweight = false,
}: UseAccountsServerProps = {}) {
    const [data, setData] = useState<AccountServer[]>([]);
    const [count, setCount] = useState<number>(0);
    const [loading, setLoading] = useState<boolean>(true);
    const [hasMore, setHasMore] = useState<boolean>(true);

    const pageRef = useRef(1);
    const requestIdRef = useRef(0);

    // Helper to extract initial filter from URL or sessionStorage
    const getInitialParam = (key: string) => {
        if (typeof window === 'undefined' || ignorePersistedFilters) return null;
        const urlParams = new URLSearchParams(window.location.search);
        const fromUrl = urlParams.get(key);
        if (fromUrl) return fromUrl;
        const saved = sessionStorage.getItem('crm_cuentas_state');
        if (saved) return new URLSearchParams(saved).get(key) || null;
        return null;
    };

    // Filters
    const [searchTerm, setSearchTerm] = useState<string>(() => getInitialParam('search') || "");
    const [assignedUserId, setAssignedUserId] = useState<string | null>(() => getInitialParam('user'));
    const [channelFilter, setChannelFilter] = useState<string | null>(() => getInitialParam('channel'));
    const [subclassificationFilter, setSubclassificationFilter] = useState<number | null>(() => {
        const val = getInitialParam('subclass');
        return val ? Number(val) : null;
    });
    const [nivelPremiumFilter, setNivelPremiumFilter] = useState<string | null>(() => getInitialParam('nivel'));
    const [startDate, setStartDate] = useState<string | null>(() => getInitialParam('start'));
    const [endDate, setEndDate] = useState<string | null>(() => getInitialParam('end'));

    // Sorting
    const [sortField, setSortField] = useState<string>(() => getInitialParam('sort') || 'updated_at');
    const [sortAsc, setSortAsc] = useState<boolean>(() => getInitialParam('dir') === 'asc');

    // Web Filter
    const [webFilter, setWebFilter] = useState<boolean>(() => getInitialParam('source') === 'web');

    // User Context
    const { user, role: userRole, isVendedor } = useCurrentUser();
    const currentUserId = user?.id;
    const seesAllPortfolio = canViewAllAccountsContactsOpportunities(user);
    const scopeAccounts = shouldScopeAccountsByRole(user, userRole, seesAllPortfolio);

    const [subordinateIds, setSubordinateIds] = useState<string[]>([]);
    const [subordinatesLoadedFor, setSubordinatesLoadedFor] = useState<string | null>(null);
    // Solo importa cuando el filtro por rol usa el equipo; así el coordinador no ve primero una lista incompleta.
    const subordinatesReady = !(scopeAccounts && userRole === 'COORDINADOR') || subordinatesLoadedFor === currentUserId;

    useEffect(() => {
        if (userRole === 'COORDINADOR' && currentUserId) {
            let cancelled = false;
            supabase
                .from('CRM_Usuarios')
                .select('id')
                .contains('coordinadores', [currentUserId])
                .then(({ data, error }) => {
                    if (cancelled) return;
                    if (!error && data) {
                        const ids = data.map(u => u.id);
                        setSubordinateIds(prev => sameArrayValues(prev, ids) ? prev : ids);
                    }
                    setSubordinatesLoadedFor(currentUserId);
                }, () => {
                    if (!cancelled) setSubordinatesLoadedFor(currentUserId);
                });
            return () => { cancelled = true; };
        }
    }, [userRole, currentUserId]);

    const fetchAccounts = useCallback(async (isLoadMore = false) => {
        if (!currentUserId) {
            setLoading(false);
            return; // Prevent leak while user loads
        }
        if (!subordinatesReady) return; // Coordinador: esperar a conocer su equipo
        const requestId = ++requestIdRef.current;
        const setIsLoadingData = useSyncStore.getState().setIsLoadingData;
        setLoading(true);
        setIsLoadingData(true);
        const currentPage = isLoadMore ? pageRef.current + 1 : 1;
        const from = (currentPage - 1) * pageSize;
        const to = from + pageSize - 1;
        // Búsqueda por celular: también trae las cuentas cuyo contacto tiene ese celular
        const phoneDigits = getCellphoneSearchDigits(searchTerm);

        const fetchOffline = async () => {
                console.log("[useAccountsServer] Device is offline or server failed. Executing local Dexie fallback...");
                let localAccounts = await db.accounts.toArray();
                const allOpps = await db.opportunities.toArray();
                // Potencial = oportunidades ABIERTAS por fase (el estado ya no se usa).
                const phaseOutcomeMap = buildPhaseOutcomeMap(await readFullPhaseCatalog());

                // Role filtering
                const localCollabs = await db.opportunityCollaborators
                    .where('usuario_id')
                    .equals(currentUserId || '')
                    .toArray();
                
                const collabOppIds = localCollabs.filter(c => !c.is_deleted).map(c => c.oportunidad_id);
                const collabOpps = await db.opportunities.where('id').anyOf(collabOppIds).toArray();
                const collabAccIds = collabOpps.filter(o => !o.is_deleted).map(o => o.account_id);

                if (scopeAccounts && isVendedor && currentUserId) {
                    const collabAccIdSet = new Set(collabAccIds);
                    localAccounts = localAccounts.filter(a => sellerCanSeeAccount(a, currentUserId, collabAccIdSet));
                } else if (scopeAccounts && userRole === 'COORDINADOR' && currentUserId) {
                    localAccounts = localAccounts.filter((a: any) => 
                        a.owner_user_id === currentUserId || 
                        a.created_by === currentUserId ||
                        (a.owner_user_id && subordinateIds.includes(a.owner_user_id)) ||
                        (!a.owner_user_id && a.created_by && subordinateIds.includes(a.created_by)) ||
                        collabAccIds.includes(a.id)
                    );
                }

                // Filters
                if (webFilter) {
                    const webAccountIds = new Set(
                        allOpps
                            .filter(o => !o.is_deleted && (
                                Boolean(o.url_origen && o.url_origen.trim() !== '') ||
                                Boolean(o.origen_oportunidad && (
                                    o.origen_oportunidad.toLowerCase().includes('web') ||
                                    o.origen_oportunidad.toLowerCase().includes('pagina') ||
                                    o.origen_oportunidad.toLowerCase().includes('página')
                                ))
                            ))
                            .map(o => o.account_id)
                            .filter(Boolean)
                    );
                    localAccounts = localAccounts.filter(a => webAccountIds.has(a.id));
                }

                if (searchTerm && searchTerm.trim()) {
                    const phoneAccountIds = phoneDigits
                        ? findPhoneMatchesLocal(await db.contacts.toArray(), localAccounts, phoneDigits).accountIds
                        : new Set<string>();
                    localAccounts = localAccounts.filter(a =>
                        phoneAccountIds.has(a.id) ||
                        matchesSearchTokens([a.nombre, a.nit_base, a.ciudad, a.direccion, a.email, a.telefono], searchTerm)
                    );
                }

                if (assignedUserId) {
                    localAccounts = localAccounts.filter(a => a.owner_user_id === assignedUserId);
                }

                if (channelFilter) {
                    localAccounts = localAccounts.filter(a => a.canal_id === channelFilter);
                }

                if (subclassificationFilter) {
                    localAccounts = localAccounts.filter(a => a.subclasificacion_id === subclassificationFilter);
                }

                if (nivelPremiumFilter) {
                    localAccounts = localAccounts.filter(a => a.nivel_premium === nivelPremiumFilter);
                }

                if (startDate) {
                    localAccounts = localAccounts.filter(a => a.created_at && new Date(a.created_at) >= new Date(startDate));
                }
                if (endDate) {
                    const end = new Date(endDate);
                    end.setHours(23, 59, 59, 999);
                    localAccounts = localAccounts.filter(a => a.created_at && new Date(a.created_at) <= end);
                }

                // Sorting offline
                localAccounts.sort((a, b) => {
                    let valA: any;
                    let valB: any;

                    if (sortField === 'nombre') {
                        valA = a.nombre || "";
                        valB = b.nombre || "";
                    } else if (sortField === 'nit') {
                        valA = a.nit_base || "";
                        valB = b.nit_base || "";
                    } else if (sortField === 'canal_id') {
                        valA = a.canal_id || "";
                        valB = b.canal_id || "";
                    } else if (sortField === 'ciudad') {
                        valA = a.ciudad || "";
                        valB = b.ciudad || "";
                    } else if (sortField === 'potencial_venta') {
                        valA = (a as any).potencial_venta || 0;
                        valB = (b as any).potencial_venta || 0;
                    } else if (sortField === 'created_at') {
                        valA = a.created_at ? new Date(a.created_at).getTime() : 0;
                        valB = b.created_at ? new Date(b.created_at).getTime() : 0;
                    } else {
                        valA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
                        valB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
                    }

                    if (valA < valB) return sortAsc ? -1 : 1;
                    if (valA > valB) return sortAsc ? 1 : -1;
                    return 0;
                });

                const totalCount = localAccounts.length;
                const paginatedAccounts = localAccounts.slice(from, to + 1);
                const userDirectory = await loadLocalUserDirectory({
                    database: db,
                    sessionUser: user ? { id: user.id, full_name: user.full_name, email: user.email } : null,
                });

                const flattenedResults = paginatedAccounts.map(item => ({
                    ...item,
                    owner_name: resolveUserDisplayName(userDirectory, item.owner_user_id, item.created_by) || null,
                    creator_name: resolveUserDisplayName(userDirectory, item.created_by) || null,
                    contact_count: 0,
                    potencial_venta: (allOpps as any[])
                        .filter(o => 
                            o.account_id === item.id && 
                            !o.is_deleted && 
                            getPhaseOutcome(o.fase_id, phaseOutcomeMap) === 'open'
                        )
                        .reduce((sum, o) => sum + (o.amount || o.valor || 0), 0)
                }));

                if (isLoadMore) {
                    setData(prev => {
                        const existingIds = new Set(prev.map(i => i.id));
                        const newItems = flattenedResults.filter(i => !existingIds.has(i.id));
                        return [...prev, ...newItems] as any;
                    });
                    pageRef.current = currentPage;
                } else {
                    setData(flattenedResults as any);
                    pageRef.current = 1;
                }
                setCount(totalCount);
                setHasMore(from + paginatedAccounts.length < totalCount);
            };

        try {
            if (!navigator.onLine) {
                await fetchOffline();
                return;
            }

            let query = lightweight
                ? supabase
                    .from('CRM_Cuentas')
                    .select('id, nombre, nit, nit_base, id_cuenta_principal, canal_id, subclasificacion_id, es_premium, nivel_premium, telefono, email, direccion, ciudad, pais_id, departamento_id, ciudad_id, created_by, owner_user_id, updated_at, created_at')
                    .eq('is_deleted', false)
                : supabase
                    .from('CRM_VistaCuentasConPotencial')
                    .select('*', { count: 'exact' })
                    .eq('is_deleted', false);

            // PERF: consultas previas independientes en paralelo (antes: web → colaboraciones → celular en serie).
            const needsRoleScope = Boolean(scopeAccounts && (isVendedor || userRole === 'COORDINADOR') && currentUserId);
            const [webOppsRes, collabRes, phoneMatches] = await Promise.all([
                webFilter
                    ? supabase
                        .from('CRM_Oportunidades')
                        .select('account_id')
                        .or('url_origen.not.is.null,origen_oportunidad.ilike.%web%,origen_oportunidad.ilike.%pagina%')
                        .eq('is_deleted', false)
                    : Promise.resolve(null),
                needsRoleScope
                    ? supabase
                        .from('CRM_Oportunidades_Colaboradores')
                        .select('CRM_Oportunidades!inner(account_id)')
                        .eq('usuario_id', currentUserId)
                        .eq('is_deleted', false)
                    : Promise.resolve(null),
                phoneDigits ? findPhoneMatchesServer(supabase, phoneDigits) : Promise.resolve(null),
            ]);
            if (requestId !== requestIdRef.current) return;

            if (webFilter) {
                // account_ids from opportunities that came from web
                const webOpps = webOppsRes?.data as Array<{ account_id: string | null }> | null | undefined;
                const webAccountIds = [...new Set(webOpps?.map(o => o.account_id).filter(Boolean))];
                if (webAccountIds.length > 0) {
                    query = query.in('id', webAccountIds);
                } else {
                    query = query.eq('id', '00000000-0000-0000-0000-000000000000'); // Force empty
                }
            }

            // Role filtering
            if (needsRoleScope) {
                // Accounts where user is collaborator
                const collabData = collabRes?.data as unknown[] | null | undefined;
                const collabAccountIds = collabData
                    ?.map(c => (c as any).CRM_Oportunidades?.account_id)
                    .filter(Boolean) || [];

                if (isVendedor) {
                    const ids = [currentUserId].filter(Boolean);
                    const idsString = ids.join(',');
                    let orFilter = `owner_user_id.in.(${idsString}),and(owner_user_id.is.null,created_by.in.(${idsString}))`;
                    if (collabAccountIds.length > 0) {
                        const uniqueIds = [...new Set(collabAccountIds)];
                        orFilter += `,id.in.(${uniqueIds.join(',')})`;
                    }
                    query = query.or(orFilter);
                } else if (userRole === 'COORDINADOR') {
                    const ids = [currentUserId, ...subordinateIds].filter(Boolean);
                    const idsString = ids.join(',');
                    let orFilter = `owner_user_id.in.(${idsString}),and(owner_user_id.is.null,created_by.in.(${idsString}))`;
                    if (collabAccountIds.length > 0) {
                        const uniqueIds = [...new Set(collabAccountIds)];
                        orFilter += `,id.in.(${uniqueIds.join(',')})`;
                    }
                    query = query.or(orFilter);
                }
            }

            const phoneAccountIds = new Set<string>(phoneMatches?.accountIds ?? []);

            if (searchTerm && searchTerm.trim()) {
                const tokens = phoneDigits ? [phoneDigits] : getSearchTokens(searchTerm);
                const phoneIdsArray = Array.from(phoneAccountIds);
                for (const token of tokens) {
                    const orFilter = buildAccountTokenOrFilter(token, phoneIdsArray);
                    if (orFilter) {
                        query = query.or(orFilter);
                    }
                }
            }

            if (assignedUserId) {
                query = query.eq('owner_user_id', assignedUserId);
            }

            if (channelFilter) {
                query = query.eq('canal_id', channelFilter);
            }

            if (subclassificationFilter) {
                query = query.eq('subclasificacion_id', subclassificationFilter);
            }

            if (nivelPremiumFilter) {
                query = query.eq('nivel_premium', nivelPremiumFilter);
            }

            if (startDate) {
                query = query.gte('created_at', startDate);
            }
            if (endDate) {
                query = query.lte('created_at', `${endDate}T23:59:59`);
            }

            // Order
            query = query.order(sortField as any, { ascending: sortAsc });
            if (sortField !== 'id') query = query.order('id', { ascending: false });

            // Paging
            query = query.range(from, to);

            // Cambios locales pendientes y consulta al servidor en paralelo
            const pendingChangesPromise = lightweight
                ? Promise.resolve([])
                : db.outbox
                    .where('entity_type').equals('CRM_Cuentas')
                    .and(item => item.status === 'PENDING' || item.status === 'SYNCING')
                    .toArray()
                    .catch(() => []);

            const [{ data: result, error, count: totalCount }, pendingChanges] = await Promise.all([
                query,
                pendingChangesPromise,
            ]);

            if (error) throw error;
            if (requestId !== requestIdRef.current) return;

            // Collect unique owner IDs to resolve names (skip in lightweight mode)
            const ownerIds = lightweight
                ? []
                : [...new Set(
                    (result as any[]).map(item => item.owner_user_id || item.created_by).filter(Boolean)
                )];

            let ownerMap: Record<string, string> = {};
            if (ownerIds.length > 0) {
                const { data: usuarios } = await supabase
                    .from('CRM_Usuarios')
                    .select('id, full_name')
                    .in('id', ownerIds);
                if (requestId !== requestIdRef.current) return;
                if (usuarios) {
                    ownerMap = Object.fromEntries(usuarios.map(u => [u.id, u.full_name || '']));
                }
            }

            const resultIds = result ? (result as any[]).map(r => r.id) : [];
            const optimisticUpdates: Record<string, Record<string, any>> = {};
            const missingPendingIds = new Set<string>();

            for (const change of pendingChanges) {
                if (resultIds.includes(change.entity_id)) {
                    if (!optimisticUpdates[change.entity_id]) {
                        optimisticUpdates[change.entity_id] = {};
                    }
                    optimisticUpdates[change.entity_id][change.field_name] = change.new_value;
                } else {
                    missingPendingIds.add(change.entity_id);
                }
            }

            let pendingLocalAccounts: any[] = [];
            if (missingPendingIds.size > 0) {
                const localAccs = await db.accounts.where('id').anyOf(Array.from(missingPendingIds)).toArray();
                pendingLocalAccounts = localAccs.filter((a: any) => {
                    if (phoneAccountIds.has(a.id)) return true;
                    if (searchTerm) {
                        const lowerSearch = searchTerm.toLowerCase();
                        if (!a.nombre.toLowerCase().includes(lowerSearch) && !(a.nit_base && a.nit_base.toLowerCase().includes(lowerSearch))) {
                            return false;
                        }
                    }
                    return true;
                }).map((a: any) => ({
                    ...a,
                    _hasPendingSync: true,
                    owner_name: ownerMap[a.owner_user_id] || ownerMap[a.created_by] || 'Usuario',
                    creator_name: ownerMap[a.created_by] || 'Usuario',
                    contact_count: 0,
                    potencial_venta: 0
                }));
            }

            const flattenedResults = ((result || []) as any[]).map(item => {
                const pending = optimisticUpdates[item.id];
                const finalItem = pending ? { ...item, ...pending, _hasPendingSync: true } : item;
                
                return {
                    ...finalItem,
                    owner_name: ownerMap[finalItem.owner_user_id] || ownerMap[finalItem.created_by] || null,
                    creator_name: ownerMap[finalItem.created_by] || null,
                    contact_count: finalItem.contact_count || 0,
                    potencial_venta: finalItem.potencial_venta || 0
                };
            });

            // Combine local pending accounts and server results
            let combinedResults = [...pendingLocalAccounts, ...flattenedResults];
            if (searchTerm && searchTerm.trim()) {
                combinedResults = combinedResults.filter(a =>
                    phoneAccountIds.has(a.id) ||
                    matchesSearchTokens([a.nombre, a.nit_base, a.nit, a.ciudad, (a as any).pais, a.owner_name, a.email, a.telefono], searchTerm)
                );
            }

            if (requestId !== requestIdRef.current) return;

            if (isLoadMore) {
                setData(prev => {
                    const existingIds = new Set(prev.map(i => i.id));
                    const newItems = combinedResults.filter(i => !existingIds.has(i.id));
                    return [...prev, ...newItems];
                });
                pageRef.current = currentPage;
            } else {
                setData(combinedResults as any);
                pageRef.current = 1;
            }

            if (lightweight) {
                setHasMore((result?.length || 0) >= pageSize);
            } else if (totalCount !== null) {
                setCount(totalCount);
                setHasMore(from + (result?.length || 0) < totalCount);
            }

        } catch (err) {
            if (requestId !== requestIdRef.current) return;
            console.error("Error fetching accounts from server, executing local Dexie fallback:", err);
            try {
                await fetchOffline();
            } catch (fallbackErr) {
                console.error("Dexie fallback exception:", fallbackErr);
            }
        } finally {
            if (requestId === requestIdRef.current) {
                setLoading(false);
                useSyncStore.getState().setIsLoadingData(false);
            }
        }
    }, [currentUserId, user, seesAllPortfolio, scopeAccounts, subordinatesReady, pageSize, lightweight, searchTerm, assignedUserId, isVendedor, userRole, subordinateIds, channelFilter, subclassificationFilter, nivelPremiumFilter, startDate, endDate, sortField, sortAsc, webFilter]);

    // Initial Fetch & Filter Fetch
    useEffect(() => {
        fetchAccounts(false);
    }, [fetchAccounts]);

    // OPTIMISTIC UI
    useEffect(() => {
        const handleOptimisticUpdate = (e: any) => {
            const { entityType, entityId, updates } = e.detail;
            if (entityType === 'CRM_Cuentas') {
                setData(prev => {
                    const exists = prev.find(item => item.id === entityId);
                    if (exists) {
                        return prev.map(item => item.id === entityId ? { ...item, ...updates } : item);
                    }
                    return [{ id: entityId, ...updates }, ...prev] as any[];
                });
            }
        };
        
        if (typeof window !== 'undefined') {
            window.addEventListener('crm-optimistic-update', handleOptimisticUpdate);
            return () => window.removeEventListener('crm-optimistic-update', handleOptimisticUpdate);
        }
    }, []);

    const loadMore = () => {
        if (!loading && hasMore) {
            fetchAccounts(true);
        }
    };

    return {
        data,
        count,
        loading,
        hasMore,
        loadMore,
        setSearchTerm,
        setAssignedUserId,
        setChannelFilter,
        setSubclassificationFilter,
        setNivelPremiumFilter,
        setStartDate,
        setEndDate,
        setSortField,
        setSortAsc,
        setWebFilter,
        webFilter,
        sortField,
        sortAsc,
        refresh: () => fetchAccounts(false)
    };
}
