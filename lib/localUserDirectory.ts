/**
 * Directorio local de usuarios para pintar dueño/creador sin un texto fijo.
 * No crea tablas: lee una tabla Dexie de usuarios solo si ya está declarada,
 * la caché `crm_cached_users` que ya escribe `useUsers`, y el usuario de la sesión
 * que le pase quien llama.
 */

export const LOCAL_USERS_CACHE_KEY = 'crm_cached_users';
export const EMPTY_PERSON_LABEL = '—';

const DEXIE_USER_TABLES = new Set(['users', 'usuarios']);

export interface NamedLocalUser {
    id: string;
    full_name?: string | null;
    email?: string | null;
}

export interface DexieUserTable {
    name: string;
    toArray: () => Promise<unknown[]>;
}

export function userDisplayName(user: { full_name?: string | null } | null | undefined): string {
    return typeof user?.full_name === 'string' ? user.full_name.trim() : '';
}

export function personLabel(name: string | null | undefined): string {
    return userDisplayName({ full_name: name }) || EMPTY_PERSON_LABEL;
}

/** Iniciales solo cuando hay un nombre real. Vacío no produce avatar (p. ej. «UO»). */
export function personInitials(name: string | null | undefined): string | null {
    const trimmed = userDisplayName({ full_name: name });
    if (!trimmed) return null;
    const initials = trimmed
        .split(/\s+/)
        .map((part) => part[0] || '')
        .join('')
        .slice(0, 2)
        .toUpperCase();
    return initials || null;
}

export function readCachedCrmUsers(): NamedLocalUser[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = window.localStorage.getItem(LOCAL_USERS_CACHE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.flatMap((row) => {
            if (!row || typeof row !== 'object') return [];
            const record = row as NamedLocalUser;
            if (typeof record.id !== 'string' || !record.id) return [];
            return [record];
        });
    } catch {
        return [];
    }
}

export async function readDexieUsers(
    database: { tables?: DexieUserTable[] }
): Promise<NamedLocalUser[]> {
    const tables = database.tables ?? [];
    const found: NamedLocalUser[] = [];
    for (const table of tables) {
        if (!DEXIE_USER_TABLES.has(table.name)) continue;
        const rows = await table.toArray();
        for (const row of rows) {
            if (!row || typeof row !== 'object') continue;
            const record = row as NamedLocalUser;
            if (typeof record.id !== 'string' || !record.id) continue;
            found.push(record);
        }
    }
    return found;
}

export function mergeUserDirectory(...groups: NamedLocalUser[][]): Map<string, NamedLocalUser> {
    const map = new Map<string, NamedLocalUser>();
    for (const group of groups) {
        for (const user of group) {
            if (!user?.id) continue;
            const previous = map.get(user.id);
            const nextName = userDisplayName(user);
            const previousName = userDisplayName(previous);
            map.set(user.id, {
                id: user.id,
                full_name: nextName || previousName || null,
                email: (typeof user.email === 'string' && user.email.trim()) || previous?.email || null,
            });
        }
    }
    return map;
}

/** Primer nombre real entre los ids, en el orden dado (dueño y luego creador). */
export function resolveUserDisplayName(
    directory: Map<string, NamedLocalUser>,
    ...ids: Array<string | null | undefined>
): string {
    for (const id of ids) {
        if (!id) continue;
        const name = userDisplayName(directory.get(id));
        if (name) return name;
    }
    return '';
}

export async function loadLocalUserDirectory(sources: {
    database?: { tables?: DexieUserTable[] } | null;
    sessionUser?: NamedLocalUser | null;
} = {}): Promise<Map<string, NamedLocalUser>> {
    const sessionUsers = sources.sessionUser?.id ? [sources.sessionUser] : [];
    const dexieUsers = sources.database ? await readDexieUsers(sources.database) : [];
    return mergeUserDirectory(sessionUsers, readCachedCrmUsers(), dexieUsers);
}
