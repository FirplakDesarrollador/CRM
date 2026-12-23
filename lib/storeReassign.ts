/**
 * Pasar un lead de e-commerce a una tienda.
 *
 * El asesor de e-commerce responde si la oportunidad va para una tienda y a cuál. Al confirmar,
 * la oportunidad queda a nombre de Daniela Castro, que la reparte entre las personas de la tienda.
 *
 * Columnas en CRM_Oportunidades: `reasignar_a_tienda` (null = sin responder) y `tienda_reasignada`.
 */

import { B2C_CHANNEL_ID } from '@/lib/b2c';
import { isTiendaUser } from '@/lib/tiendaVisibility';

export const REASSIGN_STORES = ['Medellín', 'Bogotá', 'Cali'] as const;
export type ReassignStore = (typeof REASSIGN_STORES)[number];

/** Quien recibe todas las oportunidades que e-commerce pasa a tienda (CRM_Usuarios). */
export const STORE_REASSIGN_OWNER = {
    id: '91f047df-bd95-4f5e-a275-ba3e2ef74a94',
    name: 'Daniela Castro',
} as const;

export type StoreReassignChanges = {
    reasignar_a_tienda: boolean;
    tienda_reasignada: ReassignStore | null;
    owner_user_id?: string;
};

type UserLike = {
    id?: string | null;
    role?: string | null;
    canales?: string[] | null;
    es_tienda?: boolean | null;
} | null | undefined;

/** Asesor de e-commerce: vendedor del Canal Propio que no es usuario de tienda. */
export function canReassignToStore(user: UserLike): boolean {
    return user?.role === 'VENDEDOR'
        && Array.isArray(user.canales)
        && user.canales.includes(B2C_CHANNEL_ID)
        && !isTiendaUser(user);
}

/** Daniela Castro ve la tienda elegida (sin poder cambiarla) para saber a quién repartir el lead. */
export function isStoreReassignOwner(user: UserLike): boolean {
    return user?.id === STORE_REASSIGN_OWNER.id;
}

/** Con tienda, la oportunidad pasa a Daniela Castro. Con null (respuesta "No") el dueño no cambia. */
export function buildStoreReassignChanges(store: ReassignStore | null): StoreReassignChanges {
    if (!store) return { reasignar_a_tienda: false, tienda_reasignada: null };
    return { reasignar_a_tienda: true, tienda_reasignada: store, owner_user_id: STORE_REASSIGN_OWNER.id };
}
