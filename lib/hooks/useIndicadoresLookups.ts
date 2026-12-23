"use client";

import { useEffect, useMemo, useState } from "react";
import type {
    LocalFase,
    LocalSubclasificacion,
    LocalSegmento,
    LocalActivityClassification,
} from "@/lib/db";
import { useUsers } from "@/lib/hooks/useUsers";
import { useZones } from "@/lib/hooks/useZones";
import { useLiveAccounts } from "@/lib/hooks/useLiveAccounts";
import { fetchAllRowsCached, getCachedRows, onLiveDataRefresh } from "@/lib/hooks/liveDataCache";

export interface IndicadoresChannel {
    id: string;
    nombre: string;
}

export interface IndicadoresAccountInfo {
    canal_id?: string | null;
    subclasificacion_id?: number | null;
    departamento_id?: number | null;
    owner_user_id?: string | null;
    nombre?: string | null;
}

const CATALOG_TABLES = {
    channels: { table: "CRM_Canales", columns: "id, nombre" },
    phases: { table: "CRM_FasesOportunidad", columns: "*" },
    subclasificaciones: { table: "CRM_Subclasificacion", columns: "*" },
    segments: { table: "CRM_Segmentos", columns: "*" },
    activityClassifications: { table: "CRM_Activity_Clasificacion", columns: "*" },
} as const;

/**
 * Shared lookup data (channels, phases, subclassifications, segments, users,
 * accounts map) for the native indicadores report pages that replace the
 * embedded Power BI iframe.
 *
 * Each of the 6 report pages mounts this hook independently and unmounts it
 * when the user switches tabs — these catalogs are small, but fetching all
 * five of them fresh on every single tab switch still added up. They're
 * routed through the same cached/paginated fetcher as the bigger live
 * tables (see liveDataCache.ts) so switching tabs reuses the last fetch
 * instead of re-downloading every catalog each time.
 */
export function useIndicadoresLookups() {
    const [phases, setPhases] = useState<LocalFase[]>(() => getCachedRows(CATALOG_TABLES.phases.table) || []);
    const [subclasificaciones, setSubclasificaciones] = useState<LocalSubclasificacion[]>(
        () => getCachedRows(CATALOG_TABLES.subclasificaciones.table) || []
    );
    const [segments, setSegments] = useState<LocalSegmento[]>(() => getCachedRows(CATALOG_TABLES.segments.table) || []);
    const [activityClassifications, setActivityClassifications] = useState<LocalActivityClassification[]>(
        () => getCachedRows(CATALOG_TABLES.activityClassifications.table) || []
    );
    const [channels, setChannels] = useState<IndicadoresChannel[]>(
        () => getCachedRows(CATALOG_TABLES.channels.table) || []
    );
    const { users, isLoading: isLoadingUsers } = useUsers();
    const { zones } = useZones();
    // CRM_Cuentas can run 50k+ rows — fetched once, paginated and cached,
    // shared with Page5Cuentas's own useLiveAccounts() instead of each
    // maintaining a separate full-table fetch.
    const { accounts } = useLiveAccounts();

    const [refreshToken, setRefreshToken] = useState(0);
    useEffect(() => onLiveDataRefresh(() => setRefreshToken(t => t + 1)), []);

    useEffect(() => {
        let active = true;
        Promise.all([
            fetchAllRowsCached<IndicadoresChannel>(CATALOG_TABLES.channels.table, CATALOG_TABLES.channels.columns),
            fetchAllRowsCached<LocalFase>(CATALOG_TABLES.phases.table, CATALOG_TABLES.phases.columns),
            fetchAllRowsCached<LocalSubclasificacion>(CATALOG_TABLES.subclasificaciones.table, CATALOG_TABLES.subclasificaciones.columns),
            fetchAllRowsCached<LocalSegmento>(CATALOG_TABLES.segments.table, CATALOG_TABLES.segments.columns),
            fetchAllRowsCached<LocalActivityClassification>(
                CATALOG_TABLES.activityClassifications.table,
                CATALOG_TABLES.activityClassifications.columns
            ),
        ]).then(([channelsRows, phasesRows, subclasRows, segmentsRows, actClassRows]) => {
            if (!active) return;
            // fetchAllRowsCached orders by id; channels are shown to the user
            // in a dropdown, so keep them alphabetical by name as before.
            setChannels([...channelsRows].sort((a, b) => a.nombre.localeCompare(b.nombre)));
            setPhases(phasesRows);
            setSubclasificaciones(subclasRows);
            setSegments(segmentsRows);
            setActivityClassifications(actClassRows);
        });
        return () => {
            active = false;
        };
    }, [refreshToken]);

    const accountsMap = useMemo(() => {
        const map = new Map<string, IndicadoresAccountInfo>();
        (accounts || []).forEach(a => {
            if (a.is_deleted) return;
            map.set(a.id, {
                canal_id: a.canal_id,
                subclasificacion_id: a.subclasificacion_id,
                departamento_id: a.departamento_id,
                owner_user_id: a.owner_user_id,
                nombre: a.nombre,
            });
        });
        return map;
    }, [accounts]);

    const activeUsers = useMemo(
        () =>
            (users || [])
                .filter(u => u.is_active !== false)
                .sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email)),
        [users]
    );

    // Zona comercial real (CRM_Zonas), asignada por asesor en CRM_Usuarios.zona_id
    // — no es una propiedad de la cuenta ni se deriva de su departamento.
    const userZonaMap = useMemo(() => {
        const map = new Map<string, string>();
        (users || []).forEach(u => {
            if (u.zona_id) map.set(u.id, u.zona_id);
        });
        return map;
    }, [users]);

    return {
        phases: phases || [],
        subclasificaciones: subclasificaciones || [],
        segments: segments || [],
        activityClassifications: activityClassifications || [],
        channels,
        zones,
        userZonaMap,
        users: activeUsers,
        accountsMap,
        isLoading: isLoadingUsers,
    };
}
