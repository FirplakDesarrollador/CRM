"use client";

import { useState } from "react";
import { Check, Loader2, Store } from "lucide-react";
import { cn } from "@/lib/utils";
import {
    REASSIGN_STORES,
    STORE_REASSIGN_OWNER,
    buildStoreReassignChanges,
    canReassignToStore,
    isStoreReassignOwner,
    type ReassignStore,
    type StoreReassignChanges,
} from "@/lib/storeReassign";

interface StoreReassignCardProps {
    opportunity: {
        owner_user_id?: string | null;
        reasignar_a_tienda?: boolean | null;
        tienda_reasignada?: string | null;
    };
    user: Parameters<typeof canReassignToStore>[0];
    /** Debe rechazar si el servidor no guardó el cambio. */
    onSave: (changes: StoreReassignChanges) => Promise<void>;
}

const optionClass = (selected: boolean) => cn(
    "px-4 py-2.5 rounded-xl border text-sm font-bold transition-all disabled:opacity-60",
    selected
        ? "bg-blue-600 border-blue-600 text-white"
        : "bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50"
);

const labelClass = "text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5";

/** Pregunta al asesor de e-commerce si el lead va para una tienda. Ver lib/storeReassign.ts. */
export function StoreReassignCard({ opportunity, user, onSave }: StoreReassignCardProps) {
    const [draftAnswer, setDraftAnswer] = useState<boolean | null>(null);
    const [store, setStore] = useState<ReassignStore | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const isReadOnlyViewer = isStoreReassignOwner(user);
    if (isReadOnlyViewer ? !opportunity.tienda_reasignada : !canReassignToStore(user)) return null;

    const isReassigned = isReadOnlyViewer
        || (!!opportunity.tienda_reasignada && opportunity.owner_user_id === STORE_REASSIGN_OWNER.id);
    // "Sí" sin confirmar vive solo en pantalla; lo guardado que cuenta aquí es el "No".
    const answer = draftAnswer ?? (opportunity.reasignar_a_tienda === false ? false : null);

    const save = async (nextStore: ReassignStore | null) => {
        setIsSaving(true);
        setError(null);
        try {
            await onSave(buildStoreReassignChanges(nextStore));
        } catch (err) {
            console.error("[StoreReassignCard] No se guardó la reasignación:", err);
            setDraftAnswer(nextStore ? true : null);
            setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all space-y-4" data-testid="store-reassign-card">
            <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                    <Store className="w-6 h-6" />
                </div>
                <div>
                    <h3 className="font-bold text-slate-900 text-lg">Reasignar a tienda</h3>
                    <p className="text-xs text-slate-500">{isReadOnlyViewer ? "Lead enviado por e-commerce" : "Pasar este lead a una tienda física"}</p>
                </div>
            </div>

            {isReassigned ? (
                <div className="p-3 bg-green-50 text-green-700 text-sm font-medium rounded-xl flex items-center gap-2" role="status">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>Reasignada a la tienda de <strong>{opportunity.tienda_reasignada}</strong>{isReadOnlyViewer ? "." : `, a nombre de ${STORE_REASSIGN_OWNER.name}.`}</span>
                </div>
            ) : (
                <>
                    <div>
                        <span className={labelClass}>¿Vas a reasignar a tienda?</span>
                        <div className="grid grid-cols-2 gap-2">
                            <button
                                type="button"
                                aria-pressed={answer === true}
                                disabled={isSaving}
                                onClick={() => { setDraftAnswer(true); setError(null); }}
                                className={optionClass(answer === true)}
                            >
                                Sí
                            </button>
                            <button
                                type="button"
                                aria-pressed={answer === false}
                                disabled={isSaving}
                                onClick={() => { setDraftAnswer(false); setStore(null); void save(null); }}
                                className={optionClass(answer === false)}
                            >
                                No
                            </button>
                        </div>
                    </div>

                    {answer === true && (
                        <>
                            <div>
                                <span className={labelClass}>¿A qué tienda?</span>
                                <div className="grid grid-cols-3 gap-2">
                                    {REASSIGN_STORES.map((name) => (
                                        <button
                                            key={name}
                                            type="button"
                                            aria-pressed={store === name}
                                            disabled={isSaving}
                                            onClick={() => setStore(name)}
                                            className={optionClass(store === name)}
                                        >
                                            {name}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <button
                                type="button"
                                disabled={!store || isSaving}
                                onClick={() => { if (store) void save(store); }}
                                className="w-full py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-all bg-blue-600 text-white hover:bg-blue-700 shadow-sm disabled:bg-slate-100 disabled:text-slate-400 disabled:shadow-none disabled:cursor-not-allowed"
                            >
                                {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                                {store ? `Reasignar a tienda ${store}` : "Reasignar a tienda"}
                            </button>
                            <p className="text-xs text-slate-500">
                                La oportunidad quedará a nombre de {STORE_REASSIGN_OWNER.name} y dejará de aparecer en tu lista.
                            </p>
                        </>
                    )}

                    {error && (
                        <p role="alert" className="p-3 bg-red-50 text-red-700 text-sm font-medium rounded-xl">{error}</p>
                    )}
                </>
            )}
        </div>
    );
}
