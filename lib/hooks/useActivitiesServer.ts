import { useState, useEffect, useCallback } from 'react';
import { canViewAllAccountsContactsOpportunities, isSellerRole, sellerCanSeeActivity } from '@/lib/sellerVisibility';
import { isTiendaUser } from '@/lib/tiendaVisibility';
import { supabase } from '@/lib/supabase';
import { db } from '@/lib/db';
import { useCurrentUser } from '@/lib/hooks/useCurrentUser';
import { matchesSearchTokens, getSearchTokens, accentInsensitiveCondition } from '@/lib/utils';
import { useSyncStore } from '@/lib/stores/useSyncStore';
import { loadLocalUserDirectory, resolveUserDisplayName } from '@/lib/localUserDirectory';

export type ActivityServer = {
    id: string;
    asunto: string;
    descripcion?: string;
    fecha_inicio: string;
    fecha_fin?: string;
    tipo_actividad: 'TAREA' | 'EVENTO';
    is_completed: boolean;
    opportunity_id?: string;
    account_id?: string;
    user_id?: string;
    created_at?: string;
    updated_at?: string;
    // Joined data
    opportunity?: { nombre: string } | null;
    user?: { full_name: string } | null;
};

type UseActivitiesServerProps = {
    pageSize?: number;
    opportunityId?: string;
    accountId?: string;
};

export function useActivitiesServer({ pageSize = 20, opportunityId, accountId }: UseActivitiesServerProps = {}) {
    const [data, setData] = useState<ActivityServer[]>([]);
    const [count, setCount] = useState<number>(0);
    const [loading, setLoading] = useState<boolean>(true);
    const [page, setPage] = useState<number>(1);
    const [hasMore, setHasMore] = useState<boolean>(true);

    // Filters
    const [searchTerm, setSearchTerm] = useState<string>("");
    const [typeFilter, setTypeFilter] = useState<'all' | 'TAREA' | 'EVENTO'>('all');
    const [showCompleted, setShowCompleted] = useState<boolean>(true);

    // User Context
    const { user, role: userRole, isAdmin } = useCurrentUser();
    const currentUserId = user?.id;
    const seesAllPortfolio = canViewAllAccountsContactsOpportunities(user);
    const tiendaScoped = isTiendaUser(user);

    const [subordinateIds, setSubordinateIds] = useState<string[]>([]);

    useEffect(() => {
        if (userRole === 'COORDINADOR' && currentUserId) {
            supabase
                .from('CRM_Usuarios')
                .select('id')
                .contains('coordinadores', [currentUserId])
                .then(({ data, error }) => {
                    if (!error && data) {
                        setSubordinateIds(data.map(u => u.id));
                    }
                });
        }
    }, [userRole, currentUserId]);

    const fetchActivities = useCallback(async (isLoadMore = false) => {
        if (!currentUserId || !userRole) return; // Wait for user and role

        const setIsLoadingData = useSyncStore.getState().setIsLoadingData;
        setLoading(true);
        setIsLoadingData(true);
        try {
            // Calculate range
            const currentPage = isLoadMore ? page + 1 : 1;
            const from = (currentPage - 1) * pageSize;
            const to = from + pageSize - 1;

            if (!navigator.onLine) {
                console.log("[useActivitiesServer] Device is offline. Falling back to local Dexie database...");
                let localActivities = await db.activities.toArray();
                const allOpps = await db.opportunities.toArray();
                const oppMap = new Map(allOpps.map(o => [o.id, o]));

                // Asesor (VENDEDOR) y tienda: solo actividades asignadas a él, en cualquier vista.
                if ((tiendaScoped || (isSellerRole(userRole) && !seesAllPortfolio)) && currentUserId) {
                    localActivities = localActivities.filter(a => sellerCanSeeActivity(a, currentUserId));
                }

                if (opportunityId) {
                    localActivities = localActivities.filter(a => a.opportunity_id === opportunityId);
                } else if (accountId) {
                    const oppsForAccount = allOpps.filter(o => o.account_id === accountId);
                    const oppsIds = new Set(oppsForAccount.map(o => o.id));
                    localActivities = localActivities.filter(a => a.account_id === accountId || (a.opportunity_id && oppsIds.has(a.opportunity_id)));
                } else {
                    if (isAdmin) {
                        // admins see all
                    } else if (userRole === 'COORDINADOR') {
                        const idsToMatch = [currentUserId, ...subordinateIds];
                        localActivities = localActivities.filter(a => idsToMatch.includes(a.created_by || 'dummy') || (a.user_id && idsToMatch.includes(a.user_id)));
                    } else if (userRole === 'VENDEDOR') {
                        // Ya filtrado arriba: solo user_id = asesor.
                    }
                }

                if (searchTerm && searchTerm.trim()) {
                    localActivities = localActivities.filter(a =>
                        matchesSearchTokens([
                            a.asunto,
                            a.descripcion,
                            oppMap.get(a.opportunity_id)?.nombre,
                            a.tipo_actividad
                        ], searchTerm)
                    );
                }

                if (typeFilter !== 'all') {
                    localActivities = localActivities.filter(a => a.tipo_actividad === typeFilter);
                }

                if (!showCompleted) {
                    localActivities = localActivities.filter(a => !a.is_completed);
                }

                localActivities.sort((a, b) => {
                    const dateA = new Date(a.fecha_inicio).getTime();
                    const dateB = new Date(b.fecha_inicio).getTime();
                    return dateB - dateA;
                });

                const totalCount = localActivities.length;
                const paginatedActivities = localActivities.slice(from, to + 1);
                const userDirectory = await loadLocalUserDirectory({
                    database: db,
                    sessionUser: user ? { id: user.id, full_name: user.full_name, email: user.email } : null,
                });

                const flattenedResults = paginatedActivities.map(item => {
                    const opp = item.opportunity_id ? oppMap.get(item.opportunity_id) : null;
                    return {
                        ...item,
                        opportunity: opp ? { nombre: opp.nombre } : null,
                        user: { full_name: resolveUserDisplayName(userDirectory, item.user_id, item.created_by) }
                    };
                });

                if (isLoadMore) {
                    setData(prev => {
                        const existingIds = new Set(prev.map(i => i.id));
                        const newItems = flattenedResults.filter(i => !existingIds.has(i.id));
                        return [...prev, ...newItems] as any;
                    });
                    setPage(currentPage);
                } else {
                    setData(flattenedResults as any);
                    setPage(1);
                }
                setCount(totalCount);
                setHasMore(from + paginatedActivities.length < totalCount);
                return;
            }

            let query = supabase
                .from('CRM_Actividades')
                .select(`
                    id, 
                    asunto, 
                    descripcion,
                    fecha_inicio,
                    fecha_fin,
                    tipo_actividad,
                    is_completed,
                    opportunity_id,
                    user_id,
                    created_at,
                    updated_at,
                    opportunity:CRM_Oportunidades(nombre)
                `)
                .eq('is_deleted', false);

            // Asesor (VENDEDOR) y tienda: solo actividades asignadas a él, en cualquier vista.
            if ((tiendaScoped || (isSellerRole(userRole) && !seesAllPortfolio)) && currentUserId) {
                query = query.eq('user_id', currentUserId);
            }

            // Apply Filters
            if (opportunityId) {
                query = query.eq('opportunity_id', opportunityId);
            } else if (accountId) {
                const { data: opps } = await supabase.from('CRM_Oportunidades').select('id').eq('account_id', accountId);
                const oppIds = opps?.map(o => o.id) || [];
                const oppIdsString = oppIds.length > 0 ? oppIds.join(',') : 'dummy-no-opps';
                query = query.or(`account_id.eq.${accountId},opportunity_id.in.(${oppIdsString})`);
            } else {
                if (isAdmin) {
                    // admins see all
                } else if (userRole === 'COORDINADOR') {
                    const idsToMatch = [currentUserId, ...subordinateIds].filter(Boolean);
                    const idsString = idsToMatch.join(',');
                    query = query.or(`user_id.in.(${idsString}),created_by.in.(${idsString})`);
                }
            }

            if (searchTerm && searchTerm.trim()) {
                const tokens = getSearchTokens(searchTerm);
                for (const token of tokens) {
                    query = query.or(`${accentInsensitiveCondition('asunto', token)},${accentInsensitiveCondition('descripcion', token)}`);
                }
            }

            if (typeFilter !== 'all') {
                query = query.eq('tipo_actividad', typeFilter);
            }

            if (!showCompleted) {
                query = query.eq('is_completed', false);
            }

            // Order by date (most recent first)
            query = query.order('fecha_inicio', { ascending: false }).order('id', { ascending: false });

            // Paging
            query = query.range(from, to);

            // Ejecutamos data y count en paralelo (count solo en carga inicial, no en loadMore)
            let countPromise: Promise<number | null> = Promise.resolve(null);
            if (!isLoadMore) {
                // Clonamos los mismos filtros en un HEAD request (0 bytes de payload)
                let countQuery = supabase
                    .from('CRM_Actividades')
                    .select('id', { count: 'exact', head: true })
                    .eq('is_deleted', false);
                // Replicar filtros de rol
                if ((tiendaScoped || (isSellerRole(userRole) && !seesAllPortfolio)) && currentUserId) {
                    countQuery = countQuery.eq('user_id', currentUserId) as typeof countQuery;
                }
                if (opportunityId) {
                    countQuery = countQuery.eq('opportunity_id', opportunityId) as typeof countQuery;
                } else if (accountId) {
                    // Simplificación: no replicamos el sub-query de opps para el count; usamos estimación de la data
                    countPromise = Promise.resolve(null);
                } else if (!isAdmin && userRole === 'COORDINADOR') {
                    const idsToMatch = [currentUserId, ...subordinateIds].filter(Boolean);
                    countQuery = countQuery.or(`user_id.in.(${idsToMatch.join(',')}),created_by.in.(${idsToMatch.join(',')})`) as typeof countQuery;
                }
                if (typeFilter !== 'all') {
                    countQuery = countQuery.eq('tipo_actividad', typeFilter) as typeof countQuery;
                }
                if (!showCompleted) {
                    countQuery = countQuery.eq('is_completed', false) as typeof countQuery;
                }
                // Solo asignamos si no fue ya resuelto (caso accountId)
                if (!accountId) {
                    countPromise = (async () => {
                        const { count: qCount, error: countErr } = await countQuery;
                        if (countErr) {
                            console.warn('[useActivitiesServer] Error en conteo:', countErr);
                            return null;
                        }
                        return qCount ?? null;
                    })();
                }
            }

            const [{ data: result, error }, totalCount] = await Promise.all([
                query,
                countPromise!,
            ]);

            if (error) throw error;

            let finalResult = (result as any[]) || [];
            if (searchTerm && searchTerm.trim()) {
                finalResult = finalResult.filter(a =>
                    matchesSearchTokens([
                        a.asunto,
                        a.descripcion,
                        a.opportunity?.nombre,
                        a.tipo_actividad
                    ], searchTerm)
                );
            }

            if (isLoadMore) {
                setData(prev => {
                    const existingIds = new Set(prev.map(i => i.id));
                    const newItems = finalResult.filter(i => !existingIds.has(i.id));
                    return [...prev, ...newItems];
                });
                setPage(currentPage);
            } else {
                setData(finalResult as any);
                setPage(1);
            }

            if (totalCount !== null) {
                const effectiveCount = (searchTerm && searchTerm.trim()) ? finalResult.length : totalCount;
                setCount(effectiveCount);
                setHasMore(from + (result?.length || 0) < totalCount);
            }

        } catch (err) {
            console.error("Error fetching activities:", err);
        } finally {
            setLoading(false);
            setIsLoadingData(false);
        }
    }, [currentUserId, user, seesAllPortfolio, tiendaScoped, pageSize, searchTerm, typeFilter, showCompleted, opportunityId, accountId, page, isAdmin, userRole, subordinateIds]);

    // Initial Fetch & Filter Fetch - Reset on filter change
    useEffect(() => {
        fetchActivities(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchTerm, typeFilter, showCompleted, opportunityId, accountId, currentUserId, subordinateIds.length]);

    // OPTIMISTIC UI: Listen to broadcasted local mutations
    useEffect(() => {
        const handleOptimisticUpdate = (e: any) => {
            const { entityType, entityId, updates } = e.detail;
            if (entityType === 'CRM_Actividades') {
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
            fetchActivities(true);
        }
    };

    return {
        data,
        count,
        loading,
        hasMore,
        loadMore,
        setSearchTerm,
        setTypeFilter,
        setShowCompleted,
        refresh: () => fetchActivities(false)
    };
}
