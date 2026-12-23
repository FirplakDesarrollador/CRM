import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    EMPTY_PERSON_LABEL,
    mergeUserDirectory,
    personInitials,
    personLabel,
    readCachedCrmUsers,
    readDexieUsers,
    resolveUserDisplayName,
    LOCAL_USERS_CACHE_KEY,
} from '@/lib/localUserDirectory';

const root = process.cwd();

const FILES_WITH_FIXED_OFFLINE_LABEL = [
    'lib/hooks/useAccountsServer.ts',
    'lib/hooks/useAccountsServer-isazaale.ts',
    'lib/hooks/useActivitiesServer.ts',
    'lib/auditHooks.ts',
];

describe('Etiqueta fija Usuario Offline', () => {
    it('no aparece como vendedor, creador ni autor de auditoría', () => {
        for (const file of FILES_WITH_FIXED_OFFLINE_LABEL) {
            const source = readFileSync(path.join(root, file), 'utf8');
            expect(source, file).not.toContain('Usuario Offline');
        }
    });

    it('las listas offline resuelven el nombre por id y dejan vacío lo que no está en el directorio', () => {
        for (const file of [
            'lib/hooks/useAccountsServer.ts',
            'lib/hooks/useAccountsServer-isazaale.ts',
            'lib/hooks/useActivitiesServer.ts',
        ]) {
            const source = readFileSync(path.join(root, file), 'utf8');
            expect(source, file).toContain('loadLocalUserDirectory');
            expect(source, file).toContain('resolveUserDisplayName');
        }
    });
});

describe('Directorio local de usuarios', () => {
    it('resuelve dueño y, si no está, creador; si ninguno está, queda vacío', () => {
        const directory = mergeUserDirectory([
            { id: 'owner-1', full_name: 'Ana López' },
            { id: 'creator-1', full_name: '  Carlos Pérez  ' },
            { id: 'nameless', full_name: '   ' },
        ]);

        expect(resolveUserDisplayName(directory, 'owner-1', 'creator-1')).toBe('Ana López');
        expect(resolveUserDisplayName(directory, 'missing', 'creator-1')).toBe('Carlos Pérez');
        expect(resolveUserDisplayName(directory, 'nameless', null)).toBe('');
        expect(resolveUserDisplayName(directory, null, undefined)).toBe('');
    });

    it('prefiere el nombre de la tabla Dexie sobre la caché cuando ambos existen', async () => {
        const dexie = await readDexieUsers({
            tables: [
                {
                    name: 'accounts',
                    toArray: async () => [{ id: 'acc-1', full_name: 'No es un usuario' }],
                },
                {
                    name: 'users',
                    toArray: async () => [{ id: 'owner-1', full_name: 'Desde Dexie' }],
                },
            ],
        });
        const directory = mergeUserDirectory(
            [{ id: 'owner-1', full_name: 'Desde caché' }],
            dexie
        );
        expect(resolveUserDisplayName(directory, 'owner-1')).toBe('Desde Dexie');
        expect(dexie.map((user) => user.id)).toEqual(['owner-1']);
    });

    it('lee la caché local ya existente y no inventa filas', () => {
        window.localStorage.setItem(LOCAL_USERS_CACHE_KEY, JSON.stringify([
            { id: 'owner-1', full_name: 'Ana López', email: 'ana@firplak.com' },
            { id: '', full_name: 'Inválido' },
        ]));
        expect(readCachedCrmUsers()).toEqual([
            { id: 'owner-1', full_name: 'Ana López', email: 'ana@firplak.com' },
        ]);
        window.localStorage.setItem(LOCAL_USERS_CACHE_KEY, '{');
        expect(readCachedCrmUsers()).toEqual([]);
    });

    it('un nombre vacío se muestra como guion y sin iniciales', () => {
        expect(personLabel('')).toBe(EMPTY_PERSON_LABEL);
        expect(personLabel('   ')).toBe('—');
        expect(personLabel(null)).toBe('—');
        expect(personInitials('')).toBeNull();
        expect(personInitials(null)).toBeNull();
        expect(personInitials('   ')).toBeNull();
        expect(personLabel('Ana López')).toBe('Ana López');
        expect(personInitials('Ana López')).toBe('AL');
    });
});
