"useclient";

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { db } from '@/lib/db';
import {
    Search,
    X,
    Check,
    Filter,
    User as UserIcon,
    MapPin,
    Building2,
    Layers,
    Tag,
    Activity,
    RotateCcw
} from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { matchesSearchTokens } from '@/lib/utils';
import { useCurrentUser } from '@/lib/hooks/useCurrentUser';
import {
    SALES_CHANNEL_OPTIONS,
    ACTIVITY_STATUS_OPTIONS,
    PROSPECTO_PHASE_ID,
    getAvailablePhasesForChannel,
    PhaseCatalogItem
} from '@/lib/opportunityColumnFilterHelpers';
import { SETTER_FILTER_OPTIONS, SetterFilter } from '@/lib/opportunityStatusFilter';

export interface FloatingColumnFilterAnchor {
    top: number;
    left: number;
    title: string;
    colKey: string;
}

export interface FloatingColumnFilterPopoverProps {
    anchor: FloatingColumnFilterAnchor | null;
    onClose: () => void;
    // Current filter states
    selectedChannel: string | null;
    onSelectChannel: (channel: string | null) => void;
    selectedPhaseIds: number[];
    onSelectPhases: (phaseIds: number[]) => void;
    selectedAccountOwnerIds: string[];
    onSelectAccountOwners: (ownerIds: string[]) => void;
    selectedOrigin: string | null;
    onSelectOrigin: (origin: string | null) => void;
    selectedSetter?: SetterFilter | null;
    onSelectSetter?: (setter: SetterFilter | null) => void;
    selectedCountry: number | null;
    onSelectCountry: (countryId: number | null) => void;
    selectedCity: string | null;
    onSelectCity: (city: string | null) => void;
    // Catalogs
    displayCountries: Array<{ id: number; nombre: string }>;
}

export function FloatingColumnFilterPopover({
    anchor,
    onClose,
    selectedChannel,
    onSelectChannel,
    selectedPhaseIds,
    onSelectPhases,
    selectedAccountOwnerIds,
    onSelectAccountOwners,
    selectedOrigin,
    onSelectOrigin,
    selectedSetter = null,
    onSelectSetter,
    selectedCountry,
    onSelectCountry,
    selectedCity,
    onSelectCity,
    displayCountries
}: FloatingColumnFilterPopoverProps) {
    const popoverRef = useRef<HTMLDivElement>(null);

    // Catalogs state loaded on-demand
    const [phases, setPhases] = useState<PhaseCatalogItem[]>([]);
    const [users, setUsers] = useState<Array<{ id: string; full_name: string; email?: string }>>([]);
    const [origins, setOrigins] = useState<Array<{ id: string; nombre: string }>>([]);
    const [loadingCatalog, setLoadingCatalog] = useState(false);

    // Current user assigned channels (vendors only see their channel phases)
    const { user } = useCurrentUser();
    const userCanales = useMemo(() => {
        if (!user?.canales || !Array.isArray(user.canales) || user.canales.length === 0) return null;
        return user.canales as string[];
    }, [user?.canales]);

    const [selectedChannelOverride, setSelectedChannelOverride] = useState<string | null>(null);

    useEffect(() => {
        if (selectedChannel) {
            setSelectedChannelOverride(selectedChannel);
        }
    }, [selectedChannel]);

    // Active funnel channel: explicit selectedChannel > override > user's single assigned channel > null
    const activeFunnelChannel = selectedChannel || selectedChannelOverride || (userCanales && userCanales.length === 1 ? userCanales[0] : null);

    // Filter available phases strictly for the active channel, excluding closed phases and deduplicating by name
    const channelPhases = useMemo(() => {
        if (!activeFunnelChannel) return [];
        return getAvailablePhasesForChannel(phases, activeFunnelChannel);
    }, [phases, activeFunnelChannel]);

    // Internal search term for lists inside the popover
    const [searchText, setSearchText] = useState('');
    const [cityInput, setCityInput] = useState(selectedCity || '');

    // Temporary owner selection for multi-select
    const [tempOwnerIds, setTempOwnerIds] = useState<string[]>(selectedAccountOwnerIds);

    useEffect(() => {
        setTempOwnerIds(selectedAccountOwnerIds);
    }, [selectedAccountOwnerIds]);

    // Temporary phase selection for multi-select
    const [tempPhaseIds, setTempPhaseIds] = useState<number[]>(selectedPhaseIds);

    useEffect(() => {
        setTempPhaseIds(selectedPhaseIds);
    }, [selectedPhaseIds]);

    const toggleTempPhase = (phaseId: number) => {
        setTempPhaseIds((prev) =>
            prev.includes(phaseId) ? prev.filter((id) => id !== phaseId) : [...prev, phaseId]
        );
    };

    const applyPhaseSelection = (ids: number[]) => {
        setTempPhaseIds(ids);
        onSelectPhases(ids);
        onClose();
    };

    useEffect(() => {
        setCityInput(selectedCity || '');
    }, [selectedCity]);

    // Handle outside click & escape key
    useEffect(() => {
        if (!anchor) return;

        function handleClickOutside(event: MouseEvent) {
            if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
                onClose();
            }
        }

        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === 'Escape') {
                onClose();
            }
        }

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [anchor, onClose]);

    // Load necessary catalog depending on active colKey
    useEffect(() => {
        if (!anchor) return;
        setSearchText('');
        const col = anchor.colKey;

        const loadCatalog = async () => {
            if (col === 'fase' && phases.length === 0) {
                setLoadingCatalog(true);
                try {
                    const { data } = await supabase
                        .from('CRM_FasesOportunidad')
                        .select('id, nombre, canal_id, orden')
                        .eq('is_active', true)
                        .order('orden', { ascending: true });
                    if (data && data.length > 0) setPhases(data);
                } catch {
                    // ignore error
                } finally {
                    setLoadingCatalog(false);
                }
            } else if (col === 'vendedor' && users.length === 0) {
                setLoadingCatalog(true);
                try {
                    const { data } = await supabase
                        .from('CRM_Usuarios')
                        .select('id, full_name, email')
                        .eq('is_active', true)
                        .order('full_name', { ascending: true });
                    if (data && data.length > 0) setUsers(data);
                } catch {
                    // ignore error
                } finally {
                    setLoadingCatalog(false);
                }
            } else if (col === 'origen' && origins.length === 0) {
                setLoadingCatalog(true);
                try {
                    const { data } = await supabase
                        .from('CRM_OrigenesOportunidad')
                        .select('id, nombre')
                        .eq('is_active', true)
                        .order('orden', { ascending: true });
                    if (data && data.length > 0) setOrigins(data);
                } catch {
                    // ignore error
                } finally {
                    setLoadingCatalog(false);
                }
            }
        };

        loadCatalog();
    }, [anchor?.colKey]);

    if (!anchor) return null;

    // Filter lists with accent-insensitive multi-token search
    const filteredChannels = SALES_CHANNEL_OPTIONS.filter(ch =>
        matchesSearchTokens([ch.id, ch.label], searchText)
    );

    const filteredPhases = channelPhases.filter(p =>
        matchesSearchTokens(p.nombre, searchText)
    );

    const filteredUsers = users.filter(u =>
        matchesSearchTokens([u.full_name, u.email], searchText)
    );

    const filteredOrigins = origins.filter(o =>
        matchesSearchTokens(o.nombre, searchText)
    );

    const filteredCountries = displayCountries.filter(c =>
        matchesSearchTokens(c.nombre, searchText)
    );

    const POPULAR_CITIES = ['Medellín', 'Bogotá', 'Cali', 'Barranquilla', 'Cartagena', 'Bucaramanga', 'Pereira', 'Manizales'];

    return (
        <div
            ref={popoverRef}
            style={{
                position: 'fixed',
                top: `${anchor.top}px`,
                left: `${anchor.left}px`,
                zIndex: 9999
            }}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-72 bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden flex flex-col text-slate-800 animate-in fade-in zoom-in-95 duration-150"
        >
            {/* Header */}
            <div className="px-4 py-3 bg-gradient-to-r from-slate-50 to-slate-100/70 border-b border-slate-200/80 flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <Filter className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        {anchor.title}
                    </span>
                    {anchor.colKey === 'fase' && tempPhaseIds.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-blue-100 text-blue-700 text-[10px] font-bold">
                            {tempPhaseIds.length}
                        </span>
                    )}
                </div>
                <button
                    onClick={onClose}
                    className="p-1 hover:bg-slate-200/60 rounded-lg text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            {/* Content per colKey */}
            <div className="p-3 max-h-80 overflow-y-auto">
                {/* 1. CANAL */}
                {anchor.colKey === 'canal' && (
                    <div className="space-y-2">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder="Buscar canal..."
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                            />
                        </div>
                        <div className="space-y-1.5">
                        <button
                            onClick={() => {
                                onSelectChannel(null);
                                onClose();
                            }}
                            className={cn(
                                "w-full px-3 py-2 text-left text-xs font-semibold rounded-xl transition-all flex items-center justify-between cursor-pointer",
                                !selectedChannel
                                    ? "bg-blue-50 text-blue-700 font-bold border border-blue-200/60"
                                    : "text-slate-600 hover:bg-slate-50 border border-transparent"
                            )}
                        >
                            <span>Todos los canales</span>
                            {!selectedChannel && <Check className="w-3.5 h-3.5 text-blue-600" />}
                        </button>
                        {filteredChannels.map((ch) => {
                            const isSelected = selectedChannel === ch.id;
                            return (
                                <button
                                    key={ch.id}
                                    onClick={() => {
                                        onSelectChannel(isSelected ? null : ch.id);
                                        onClose();
                                    }}
                                    className={cn(
                                        "w-full px-3 py-2 text-left text-xs font-semibold rounded-xl transition-all flex items-center justify-between cursor-pointer border",
                                        isSelected
                                            ? "bg-blue-50 text-blue-700 font-bold border-blue-200"
                                            : "hover:bg-slate-50 text-slate-700 border-slate-100"
                                    )}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className={cn("px-2 py-0.5 rounded-md text-[10px] font-bold border", ch.badgeClass)}>
                                            {ch.id}
                                        </span>
                                        <span>{ch.label}</span>
                                    </div>
                                    {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                                </button>
                            );
                        })}
                        </div>
                    </div>
                )}

                {/* 2. FASE */}
                {anchor.colKey === 'fase' && !activeFunnelChannel && (
                    <div className="space-y-3">
                        <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200/70 text-xs text-amber-800">
                            <p className="font-bold flex items-center gap-1.5 mb-1 text-amber-900">
                                <Filter className="w-3.5 h-3.5 text-amber-600" />
                                Fases por canal de venta
                            </p>
                            <p className="text-[11px] text-amber-800/90 leading-relaxed">
                                Cada canal comercial tiene su propio embudo. Selecciona un canal para explorar sus etapas:
                            </p>
                        </div>

                        {/* Botón directo para filtrar por Prospectos */}
                        <button
                            type="button"
                            onClick={() => toggleTempPhase(PROSPECTO_PHASE_ID)}
                            className={cn(
                                "w-full px-3 py-2 text-left text-xs font-semibold rounded-xl transition-all flex items-center justify-between cursor-pointer border",
                                tempPhaseIds.includes(PROSPECTO_PHASE_ID)
                                    ? "bg-purple-50 text-purple-700 border-purple-200 font-bold"
                                    : "bg-slate-50 text-slate-700 border-slate-200/80 hover:bg-slate-100"
                            )}
                        >
                            <div className="flex items-center gap-2">
                                <span className={cn(
                                    "w-4 h-4 rounded border flex items-center justify-center shrink-0",
                                    tempPhaseIds.includes(PROSPECTO_PHASE_ID)
                                        ? "bg-purple-600 border-purple-600"
                                        : "border-slate-300 bg-white"
                                )}>
                                    {tempPhaseIds.includes(PROSPECTO_PHASE_ID) && <Check className="w-3 h-3 text-white" />}
                                </span>
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-700 border border-purple-200">
                                    Pros.
                                </span>
                                <span>Prospectos (Sin fase asignada)</span>
                            </div>
                        </button>

                        {/* Canales disponibles para el usuario */}
                        <div className="space-y-1">
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                Canales disponibles
                            </p>
                            {SALES_CHANNEL_OPTIONS
                                .filter(ch => !userCanales || userCanales.includes(ch.id))
                                .map(ch => (
                                    <button
                                        key={ch.id}
                                        onClick={() => {
                                            onSelectChannel(ch.id);
                                            setSelectedChannelOverride(ch.id);
                                        }}
                                        className="w-full px-3 py-2 text-left text-xs font-medium rounded-xl hover:bg-blue-50/70 hover:text-blue-700 transition-colors border border-slate-100 flex items-center justify-between cursor-pointer"
                                    >
                                        <div className="flex items-center gap-2">
                                            <span className={cn("px-2 py-0.5 rounded-md text-[10px] font-bold border", ch.badgeClass)}>
                                                {ch.id}
                                            </span>
                                            <span className="font-semibold text-slate-700">{ch.label}</span>
                                        </div>
                                        <span className="text-[10px] text-blue-600 font-bold">Ver etapas →</span>
                                    </button>
                                ))
                            }
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex gap-2">
                            <button
                                type="button"
                                onClick={() => applyPhaseSelection([])}
                                className="flex-1 py-1.5 bg-slate-100 text-slate-600 rounded-lg text-xs font-semibold hover:bg-slate-200 transition-colors cursor-pointer"
                            >
                                Limpiar
                            </button>
                            <button
                                type="button"
                                onClick={() => applyPhaseSelection(tempPhaseIds)}
                                className="flex-1 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 transition-colors shadow-xs cursor-pointer"
                            >
                                Aplicar ({tempPhaseIds.length})
                            </button>
                        </div>
                    </div>
                )}

                {anchor.colKey === 'fase' && activeFunnelChannel && (
                    <div className="space-y-2">
                        {/* Selector / indicador del canal activo */}
                        <div className="px-2.5 py-1.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-bold text-slate-400 uppercase">Canal:</span>
                                <span className="font-bold text-blue-700">{activeFunnelChannel}</span>
                            </div>
                            {(!userCanales || userCanales.length > 1) && (
                                <button
                                    onClick={() => {
                                        setSelectedChannelOverride(null);
                                        onSelectChannel(null);
                                    }}
                                    className="text-[10px] font-semibold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
                                >
                                    Cambiar canal
                                </button>
                            )}
                        </div>

                        {/* Buscador de fases dentro del canal */}
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder={`Buscar fase en ${activeFunnelChannel}...`}
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                            />
                        </div>

                        {loadingCatalog ? (
                            <div className="py-6 text-center text-xs text-slate-400">Cargando fases...</div>
                        ) : (
                            <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                                {/* Opción: Todas las fases */}
                                <button
                                    type="button"
                                    onClick={() => setTempPhaseIds([])}
                                    className={cn(
                                        "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                        tempPhaseIds.length === 0 ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-600"
                                    )}
                                >
                                    <span>Todas las etapas de {activeFunnelChannel}</span>
                                    {tempPhaseIds.length === 0 && <Check className="w-3.5 h-3.5 text-blue-600" />}
                                </button>

                                {/* Opción: Prospecto (Sin fase) */}
                                <button
                                    type="button"
                                    onClick={() => toggleTempPhase(PROSPECTO_PHASE_ID)}
                                    className={cn(
                                        "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer border border-transparent",
                                        tempPhaseIds.includes(PROSPECTO_PHASE_ID)
                                            ? "bg-purple-50 text-purple-700 font-bold border-purple-200/60"
                                            : "hover:bg-slate-50 text-slate-700"
                                    )}
                                >
                                    <div className="flex items-center gap-2 truncate pr-2">
                                        <span className={cn(
                                            "w-4 h-4 rounded border flex items-center justify-center shrink-0",
                                            tempPhaseIds.includes(PROSPECTO_PHASE_ID)
                                                ? "bg-purple-600 border-purple-600"
                                                : "border-slate-300 bg-white"
                                        )}>
                                            {tempPhaseIds.includes(PROSPECTO_PHASE_ID) && <Check className="w-3 h-3 text-white" />}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-700">
                                            Pros.
                                        </span>
                                        <span>Prospecto (Sin fase)</span>
                                    </div>
                                </button>

                                {/* Etapas activas del embudo del canal */}
                                {filteredPhases.map((ph, idx) => {
                                    const isSelected = tempPhaseIds.includes(ph.id);
                                    const lowerName = ph.nombre.toLowerCase();
                                    const isWon = lowerName.includes('ganad');
                                    const isLost = lowerName.includes('perdid');
                                    return (
                                        <button
                                            type="button"
                                            key={ph.id}
                                            onClick={() => toggleTempPhase(ph.id)}
                                            className={cn(
                                                "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                                isSelected
                                                    ? (isWon ? "bg-emerald-50 text-emerald-800 font-bold" : isLost ? "bg-rose-50 text-rose-800 font-bold" : "bg-blue-50 text-blue-700 font-bold")
                                                    : (isWon ? "hover:bg-emerald-50/60 text-slate-700 hover:text-emerald-800" : isLost ? "hover:bg-rose-50/60 text-slate-700 hover:text-rose-800" : "hover:bg-slate-50 text-slate-700")
                                            )}
                                        >
                                            <div className="flex items-center gap-2 truncate pr-2">
                                                <span className={cn(
                                                    "w-4 h-4 rounded border flex items-center justify-center shrink-0",
                                                    isSelected
                                                        ? (isWon ? "bg-emerald-600 border-emerald-600" : isLost ? "bg-rose-600 border-rose-600" : "bg-blue-600 border-blue-600")
                                                        : "border-slate-300 bg-white"
                                                )}>
                                                    {isSelected && <Check className="w-3 h-3 text-white" />}
                                                </span>
                                                {isWon ? (
                                                    <span className="w-4 h-4 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[9px] font-bold shrink-0">
                                                        ✓
                                                    </span>
                                                ) : isLost ? (
                                                    <span className="w-4 h-4 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center text-[9px] font-bold shrink-0">
                                                        ✕
                                                    </span>
                                                ) : (
                                                    <span className="w-4 h-4 rounded-full bg-slate-100 flex items-center justify-center text-[9px] font-bold text-slate-500 shrink-0">
                                                        {idx + 1}
                                                    </span>
                                                )}
                                                <span className="truncate">{ph.nombre}</span>
                                            </div>
                                            {isSelected && (
                                                <Check className={cn(
                                                    "w-3.5 h-3.5 shrink-0",
                                                    isWon ? "text-emerald-600" : isLost ? "text-rose-600" : "text-blue-600"
                                                )} />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* 3. VENDEDOR (ASIGNADO A) */}
                {anchor.colKey === 'vendedor' && (
                    <div className="space-y-2">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder="Buscar asesor comercial..."
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                            />
                        </div>

                        {loadingCatalog ? (
                            <div className="py-6 text-center text-xs text-slate-400">Cargando asesores...</div>
                        ) : (
                            <>
                                <div className="space-y-1 max-h-52 overflow-y-auto pr-1">
                                    <button
                                        onClick={() => setTempOwnerIds([])}
                                        className={cn(
                                            "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                            tempOwnerIds.length === 0 ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-600"
                                        )}
                                    >
                                        <span>Todos los asesores</span>
                                        {tempOwnerIds.length === 0 && <Check className="w-3.5 h-3.5 text-blue-600" />}
                                    </button>
                                    {filteredUsers.map((u) => {
                                        const isSelected = tempOwnerIds.includes(u.id);
                                        return (
                                            <button
                                                key={u.id}
                                                onClick={() => {
                                                    if (isSelected) {
                                                        setTempOwnerIds(tempOwnerIds.filter(id => id !== u.id));
                                                    } else {
                                                        setTempOwnerIds([...tempOwnerIds, u.id]);
                                                    }
                                                }}
                                                className={cn(
                                                    "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                                    isSelected ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-700"
                                                )}
                                            >
                                                <div className="flex items-center gap-2 truncate pr-2">
                                                    <div className="w-5 h-5 rounded-full bg-slate-100 flex items-center justify-center text-[10px] text-slate-600 font-bold shrink-0">
                                                        {u.full_name ? u.full_name[0].toUpperCase() : 'U'}
                                                    </div>
                                                    <span className="truncate">{u.full_name}</span>
                                                </div>
                                                {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className="pt-2 border-t border-slate-100 flex gap-2">
                                    <button
                                        onClick={() => {
                                            setTempOwnerIds([]);
                                            onSelectAccountOwners([]);
                                            onClose();
                                        }}
                                        className="flex-1 py-1.5 bg-slate-100 text-slate-600 rounded-lg text-xs font-semibold hover:bg-slate-200 transition-colors cursor-pointer"
                                    >
                                        Limpiar
                                    </button>
                                    <button
                                        onClick={() => {
                                            onSelectAccountOwners(tempOwnerIds);
                                            onClose();
                                        }}
                                        className="flex-1 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 transition-colors shadow-xs cursor-pointer"
                                    >
                                        Aplicar ({tempOwnerIds.length})
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* 5. ORIGEN */}
                {anchor.colKey === 'origen' && (
                    <div className="space-y-2">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder="Buscar origen..."
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                            />
                        </div>

                        {loadingCatalog ? (
                            <div className="py-6 text-center text-xs text-slate-400">Cargando orígenes...</div>
                        ) : (
                            <div className="space-y-1 max-h-52 overflow-y-auto pr-1">
                                <button
                                    onClick={() => {
                                        onSelectOrigin(null);
                                        onClose();
                                    }}
                                    className={cn(
                                        "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                        !selectedOrigin ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-600"
                                    )}
                                >
                                    <span>Todos los orígenes</span>
                                    {!selectedOrigin && <Check className="w-3.5 h-3.5 text-blue-600" />}
                                </button>
                                {filteredOrigins.map((orig) => {
                                    const isSelected = selectedOrigin === orig.nombre;
                                    return (
                                        <button
                                            key={orig.id}
                                            onClick={() => {
                                                onSelectOrigin(isSelected ? null : orig.nombre);
                                                onClose();
                                            }}
                                            className={cn(
                                                "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                                isSelected ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-700"
                                            )}
                                        >
                                            <span className="truncate">{orig.nombre}</span>
                                            {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* 5b. SETTER (se filtra en el servidor, no solo sobre las filas cargadas) */}
                {anchor.colKey === 'setter' && (
                    <div className="space-y-1">
                        {[{ id: null as SetterFilter | null, label: 'Todas' }, ...SETTER_FILTER_OPTIONS].map((opt) => {
                            const isSelected = (selectedSetter ?? null) === opt.id;
                            return (
                                <button
                                    key={opt.id ?? 'ALL'}
                                    onClick={() => {
                                        onSelectSetter?.(opt.id);
                                        onClose();
                                    }}
                                    className={cn(
                                        "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                        isSelected ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-700"
                                    )}
                                >
                                    <span>{opt.label}</span>
                                    {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* 6. PAÍS */}
                {anchor.colKey === 'pais' && (
                    <div className="space-y-2">
                        <div className="relative">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder="Buscar país..."
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                            />
                        </div>

                        <div className="space-y-1 max-h-52 overflow-y-auto pr-1">
                            <button
                                onClick={() => {
                                    onSelectCountry(null);
                                    onClose();
                                }}
                                className={cn(
                                    "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                    !selectedCountry ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-600"
                                )}
                            >
                                <span>Todos los países</span>
                                {!selectedCountry && <Check className="w-3.5 h-3.5 text-blue-600" />}
                            </button>
                            {filteredCountries.map((c) => {
                                const isSelected = selectedCountry === c.id;
                                return (
                                    <button
                                        key={c.id}
                                        onClick={() => {
                                            onSelectCountry(isSelected ? null : c.id);
                                            onClose();
                                        }}
                                        className={cn(
                                            "w-full px-2.5 py-1.5 text-left text-xs font-medium rounded-lg transition-colors flex items-center justify-between cursor-pointer",
                                            isSelected ? "bg-blue-50 text-blue-700 font-bold" : "hover:bg-slate-50 text-slate-700"
                                        )}
                                    >
                                        <span className="truncate">{c.nombre}</span>
                                        {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* 7. CIUDAD */}
                {anchor.colKey === 'ciudad' && (
                    <div className="space-y-3">
                        <div className="relative">
                            <MapPin className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder="Escribir nombre de ciudad..."
                                value={cityInput}
                                onChange={(e) => setCityInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        onSelectCity(cityInput.trim() || null);
                                        onClose();
                                    }
                                }}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                            />
                        </div>

                        <div>
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Ciudades frecuentes</p>
                            <div className="flex flex-wrap gap-1.5">
                                {POPULAR_CITIES.map((city) => {
                                    const isSelected = selectedCity?.toLowerCase() === city.toLowerCase();
                                    return (
                                        <button
                                            key={city}
                                            onClick={() => {
                                                const next = isSelected ? null : city;
                                                setCityInput(next || '');
                                                onSelectCity(next);
                                                onClose();
                                            }}
                                            className={cn(
                                                "px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer",
                                                isSelected
                                                    ? "bg-blue-50 border-blue-300 text-blue-700 font-bold"
                                                    : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                                            )}
                                        >
                                            {city}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex gap-2">
                            <button
                                onClick={() => {
                                    setCityInput('');
                                    onSelectCity(null);
                                    onClose();
                                }}
                                className="flex-1 py-1.5 bg-slate-100 text-slate-600 rounded-lg text-xs font-semibold hover:bg-slate-200 transition-colors cursor-pointer"
                            >
                                Limpiar
                            </button>
                            <button
                                onClick={() => {
                                    onSelectCity(cityInput.trim() || null);
                                    onClose();
                                }}
                                className="flex-1 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-semibold hover:bg-blue-700 transition-colors shadow-xs cursor-pointer"
                            >
                                Aplicar
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Footer info */}
            <div className="px-4 py-2 bg-slate-50/70 border-t border-slate-200/60 text-[10px] text-slate-400 flex items-center justify-between">
                <span>Consulta directa en Supabase</span>
                <span className="font-bold text-blue-600">Catálogo maestro</span>
            </div>
        </div>
    );
}
