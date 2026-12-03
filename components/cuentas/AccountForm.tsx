"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useLiveQuery } from "dexie-react-hooks";
import { db, LocalCuenta } from "@/lib/db";
import { useAccounts } from "@/lib/hooks/useAccounts";
import { useState, useEffect, useRef, useMemo } from "react";
import { Loader2, User, Building2, Medal, Trash2, Check } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useFormDraft } from "@/lib/hooks/useFormDraft";
import AccountContactsTab from "./AccountContactsTab";
import AccountOpportunitiesTab from "./AccountOpportunitiesTab";
import { AccountDeleteModal } from "./AccountDeleteModal";
import { Briefcase } from "lucide-react";
import { cn } from "@/components/ui/utils";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { loadLocalUserDirectory, resolveUserDisplayName } from "@/lib/localUserDirectory";
import { AccountAssignedTab } from "./AccountAssignedTab";
import AccountBranchesTab from "./AccountBranchesTab";
import AccountActivitiesTab from "./AccountActivitiesTab";
import { ListTodo, History } from "lucide-react";
import { EntityAuditHistoryTab } from "@/components/shared/EntityAuditHistoryTab";
import { useFormAutoSave } from "@/lib/hooks/useFormAutoSave";
import { AutoSaveIndicator } from "@/components/ui/AutoSaveIndicator";
import { isProvisionalNit, sanitizeNitInput, validateColombianNit, buildBranchNit } from "@/lib/nitUtils";
import { DuplicateAccountModal, type DuplicateAccountInfo } from "./DuplicateAccountModal";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { ParentAccountCombobox, type ParentAccountOption } from "@/components/accounts/ParentAccountCombobox";

// Schema factory: permite conservar NIT legado sin romper edición de otros campos, pero valida estrictamente cualquier NIT nuevo o modificado
const buildAccountSchema = (existingNit?: string | null) => z.object({
    nombre: z.string().min(2, "Nombre requerido"),
    nit_base: z.string().optional().nullable(),
    is_child: z.boolean(),
    id_cuenta_principal: z.string().nullable().optional(),
    canal_id: z.string().min(1, "Canal de venta requerido"),
    subclasificacion_id: z.string().optional().nullable(),
    telefono: z.string().nullable().optional(),
    email: z.string().optional().nullable().refine(val => {
        if (!val || val.trim() === "" || val === "*****") return true;
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());
    }, { message: "Email inválido" }),
    direccion: z.string().nullable().optional(),
    pais_id: z.string().nullable().optional(),
    departamento_id: z.string().nullable().optional(),
    ciudad_id: z.string().nullable().optional(),
    ciudad: z.string().nullable().optional(), // Keep for backward compat
    es_premium: z.boolean().optional(),
    nivel_premium: z.enum(['PREMIUM', 'DESTACADO', 'ACTIVO']).nullable().optional(),
    ignorar_limites_descuento: z.boolean().optional(),
    comentarios: z.string().nullable().optional(),
    origen_cuenta: z.string().nullable().optional(),
}).superRefine((data, ctx) => {
    const val = data.nit_base;
    if (!val || val.trim() === "") return;
    if (isProvisionalNit(val)) return;
    if (existingNit && val.trim() === existingNit.trim()) return;
    if (!validateColombianNit(val, { allowBranchSuffix: data.is_child })) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["nit_base"],
            message: data.is_child
                ? "NIT de sucursal inválido (ej. 900510728-6#2)"
                : "NIT inválido: solo números y máximo un guion con 1 dígito de verificación (ej. 900123456-7)",
        });
    }
});

const accountSchema = buildAccountSchema();

type AccountFormData = z.infer<typeof accountSchema>;

interface AccountFormProps {
    onSuccess: () => void;
    onCancel: () => void;
    onDelete?: (account: LocalCuenta) => void;
    account?: LocalCuenta; // Existing account to edit
}

export function AccountForm({ onSuccess, onCancel, onDelete, account }: AccountFormProps) {
    const { createAccount, updateAccount, deleteAccount } = useAccounts();
    const { role: userRole, isAdmin, isCoordinador, user: currentUser } = useCurrentUser();
    // Eliminar: admin, coordinador o el dueño/creador de la cuenta (no abre otros privilegios de admin)
    const canDeleteAccount = isAdmin || isCoordinador || (!!currentUser?.id && (account?.owner_user_id === currentUser.id || (account as { created_by?: string } | undefined)?.created_by === currentUser.id));
    const [parents, setParents] = useState<any[]>([]);
    const [activeTab, setActiveTab] = useState<'info' | 'contacts' | 'opportunities' | 'branches' | 'assigned' | 'activities' | 'history'>('info');
    const [hasBranches, setHasBranches] = useState(false);
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [manualSaveSuccess, setManualSaveSuccess] = useState(false);

    // Live Query for Subclassifications from local DB
    const subclassifications = useLiveQuery(() => db.subclasificaciones.toArray()) || [];
    const countriesList = useLiveQuery(() => db.countries.toArray()) || [];
    const departmentsList = useLiveQuery(() => db.departments.toArray()) || [];
    const citiesList = useLiveQuery(() => db.cities.toArray()) || [];

    const [isSubmitting, setIsSubmitting] = useState(false);
    const [assignedUserName, setAssignedUserName] = useState<string | null>(null);
    const [assigneeResolved, setAssigneeResolved] = useState(false);
    const [duplicateModalData, setDuplicateModalData] = useState<DuplicateAccountInfo[]>([]);
    const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
    const [fallbackSubclassifications, setFallbackSubclassifications] = useState<any[]>([]);
    const [fallbackCountries, setFallbackCountries] = useState<any[]>([]);
    const [fallbackDepartments, setFallbackDepartments] = useState<any[]>([]);
    const [fallbackCities, setFallbackCities] = useState<any[]>([]);

    useEffect(() => {
        if (subclassifications.length === 0) {
            console.log('[AccountForm] INFO - Local subclasificaciones empty, fetching fallback from server...');
            supabase
                .from('CRM_Subclasificacion')
                .select('id, nombre, canal_id')
                .then(({ data }) => {
                    if (data) setFallbackSubclassifications(data);
                });
        }

        if (countriesList.length === 0) {
            console.log('[AccountForm] INFO - Local countries empty, fetching fallback...');
            supabase
                .from('CRM_Paises')
                .select('*')
                .then(({ data }) => {
                    if (data) setFallbackCountries(data);
                });
        }

        if (departmentsList.length === 0) {
            console.log('[AccountForm] INFO - Local departments empty, fetching fallback...');
            supabase
                .from('CRM_Departamentos')
                .select('*')
                .then(({ data }) => {
                    if (data) setFallbackDepartments(data);
                });
        }

        if (citiesList.length === 0) {
            console.log('[AccountForm] INFO - Local cities empty, fetching fallback...');
            supabase
                .from('CRM_Ciudades')
                .select('*')
                .then(({ data }) => {
                    if (data) setFallbackCities(data);
                });
        }
    }, [subclassifications.length, countriesList.length, departmentsList.length, citiesList.length]);

    const displaySubclassifications = subclassifications.length > 0 ? subclassifications : fallbackSubclassifications;
    const displayCountries = countriesList.length > 0 ? countriesList : fallbackCountries;
    const displayDepartments = departmentsList.length > 0 ? departmentsList : fallbackDepartments;
    const displayCities = citiesList.length > 0 ? citiesList : fallbackCities;

    // Fetch assigned user name if exists
    useEffect(() => {
        let active = true;
        const finish = (name: string | null) => {
            if (!active) return;
            setAssignedUserName(name);
            setAssigneeResolved(true);
        };

        const providedOwner = typeof (account as any)?.owner_name === 'string' ? (account as any).owner_name.trim() : '';
        if (providedOwner) {
            finish(providedOwner);
            return () => { active = false; };
        }

        const providedCreator = typeof (account as any)?.creator_name === 'string' ? (account as any).creator_name.trim() : '';
        if (providedCreator) {
            finish(providedCreator);
            return () => { active = false; };
        }

        const ownerId = (account as any)?.owner_user_id || account?.created_by;
        if (!ownerId) {
            finish(null);
            return () => { active = false; };
        }

        setAssigneeResolved(false);
        (async () => {
            const directory = await loadLocalUserDirectory({
                database: db,
                sessionUser: currentUser
                    ? { id: currentUser.id, full_name: currentUser.full_name, email: currentUser.email }
                    : null,
            });
            const localName = resolveUserDisplayName(
                directory,
                (account as any)?.owner_user_id,
                account?.created_by
            );
            if (localName) {
                finish(localName);
                return;
            }

            const { data } = await supabase
                .from('CRM_Usuarios')
                .select('full_name')
                .eq('id', ownerId)
                .single();
            finish(typeof data?.full_name === 'string' ? data.full_name.trim() || null : null);
        })().catch(() => finish(null));

        return () => { active = false; };
    }, [account?.created_by, (account as any)?.creator_name, (account as any)?.owner_user_id, (account as any)?.owner_name, currentUser]);

    // Fetch potential parents (server-side lite fetch)
    useEffect(() => {
        supabase
            .from('CRM_Cuentas')
            .select('id, nombre, nit_base')
            .is('id_cuenta_principal', null) // Only parents
            .order('nombre')
            .limit(100)
            .then(({ data }) => {
                if (data) setParents(data);
            });

    }, []);

    // Check if this account has branches (is a parent)
    useEffect(() => {
        if (!account?.id) {
            setHasBranches(false);
            return;
        }

        supabase
            .from('CRM_Cuentas')
            .select('id', { count: 'exact', head: true })
            .eq('id_cuenta_principal', account.id)
            .limit(1)
            .then(({ count }) => {
                setHasBranches(!!count && count > 0);
            });
    }, [account?.id]);

    // Tab State
    // Tab State moved to top

    const activeAccountSchema = useMemo(
        () => buildAccountSchema(account?.nit_base),
        [account?.nit_base]
    );

    const form = useForm<AccountFormData>({
        resolver: zodResolver(activeAccountSchema),
        shouldUnregister: false,
        defaultValues: {
            nombre: account?.nombre || "",
            nit_base: account?.nit_base || "",
            is_child: account?.id_cuenta_principal ? true : false,
            id_cuenta_principal: account?.id_cuenta_principal || "",
            canal_id: account?.canal_id || "DIST_NAC",
            subclasificacion_id: (account?.subclasificacion_id !== undefined && account?.subclasificacion_id !== null) ? String(account.subclasificacion_id) : "",
            telefono: account?.telefono || "",
            email: (account as any)?.email || "",
            direccion: account?.direccion || "",
            pais_id: account?.pais_id ? String(account.pais_id) : "1",
            departamento_id: account?.departamento_id ? String(account.departamento_id) : "",
            ciudad_id: account?.ciudad_id ? String(account.ciudad_id) : "",
            ciudad: account?.ciudad || "",
            es_premium: account?.es_premium || false,
            nivel_premium: account?.nivel_premium || null,
            ignorar_limites_descuento: account?.ignorar_limites_descuento || false,
            comentarios: account?.comentarios || "",
            origen_cuenta: (account as any)?.origen_cuenta || ""
        }
    });

    const {
        register,
        handleSubmit,
        watch,
        setValue,
        reset,
        formState: { errors, isDirty },
    } = form;

    const { clearDraft } = useFormDraft(form, 'crm_draft_account', !account);

    const lastSyncedAccountIdRef = useRef<string | null>(account?.id || null);
    const lastSyncedUpdatedAtRef = useRef<string | null>(account?.updated_at || null);

    const onAutoSave = async (data: AccountFormData) => {
        if (!account?.id) return;
        const payload: any = {
            nombre: data.nombre,
            nit_base: data.nit_base,
            id_cuenta_principal: data.is_child ? data.id_cuenta_principal : null,
            canal_id: data.canal_id,
            subclasificacion_id: data.subclasificacion_id ? Number(data.subclasificacion_id) : null,
            telefono: data.telefono || null,
            email: data.email || null,
            direccion: data.direccion || null,
            pais_id: data.pais_id ? Number(data.pais_id) : null,
            departamento_id: data.departamento_id ? Number(data.departamento_id) : null,
            ciudad_id: data.ciudad_id ? Number(data.ciudad_id) : null,
            ciudad: data.ciudad_id ? citiesList.find(c => String(c.id) === data.ciudad_id)?.nombre : (data.ciudad || null),
            es_premium: !!data.nivel_premium,
            nivel_premium: data.nivel_premium || null,
            ignorar_limites_descuento: data.ignorar_limites_descuento || false,
            comentarios: data.comentarios || null,
            origen_cuenta: data.origen_cuenta || null
        };
        await updateAccount(account.id, payload);
        lastSyncedAccountIdRef.current = account.id;
        lastSyncedUpdatedAtRef.current = payload.updated_at || new Date().toISOString();
    };

    const { status: autoSaveStatus, errorMessage: autoSaveError } = useFormAutoSave({
        form,
        onSave: onAutoSave,
        isEnabled: !!account?.id
    });

    // Update form when account prop changes from outside (e.g. user selects a different account or fresh remote version)
    useEffect(() => {
        if (!account) return;

        const isNewAccount = account.id !== lastSyncedAccountIdRef.current;
        const isNewerExternalVersion = Boolean(
            account.updated_at &&
            lastSyncedUpdatedAtRef.current &&
            new Date(account.updated_at).getTime() > new Date(lastSyncedUpdatedAtRef.current).getTime()
        );

        if ((isNewAccount || isNewerExternalVersion) && !isDirty) {
            console.log('[AccountForm] DEBUG - Syncing form with fresh account data from prop');
            lastSyncedAccountIdRef.current = account.id;
            lastSyncedUpdatedAtRef.current = account.updated_at || null;
            reset({
                nombre: account.nombre || "",
                nit_base: account.nit_base || "",
                is_child: account.id_cuenta_principal ? true : false,
                id_cuenta_principal: account.id_cuenta_principal || "",
                canal_id: account.canal_id || "DIST_NAC",
                subclasificacion_id: (account.subclasificacion_id !== undefined && account.subclasificacion_id !== null) ? String(account.subclasificacion_id) : "",
                telefono: account.telefono || "",
                email: (account as any)?.email || "",
                direccion: account.direccion || "",
                pais_id: account.pais_id ? String(account.pais_id) : "1",
                departamento_id: account.departamento_id ? String(account.departamento_id) : "",
                ciudad_id: account.ciudad_id ? String(account.ciudad_id) : "",
                ciudad: account.ciudad || "",
                es_premium: account.es_premium || false,
                nivel_premium: account.nivel_premium || null,
                ignorar_limites_descuento: account.ignorar_limites_descuento || false,
                comentarios: account.comentarios || "",
                origen_cuenta: (account as any)?.origen_cuenta || ""
            });
        }
    }, [account, reset, isDirty]);

    const isChild = watch("is_child");
    const selectedParentId = watch("id_cuenta_principal");
    const selectedChannel = watch("canal_id");

    // Reset subclasificacion when channel changes (ONLY if it's a manual change, not initial load)
    const [lastProcessedChannel, setLastProcessedChannel] = useState<string | null>(account?.canal_id || null);

    useEffect(() => {
        // If channel changed manually
        if (selectedChannel && lastProcessedChannel && selectedChannel !== lastProcessedChannel) {
            const currentSubId = watch("subclasificacion_id");

            // CRITICAL: Only validate if we actually have options loaded. 
            // If they are empty, it might be a sync delay, so we WAIT.
            if (currentSubId && subclassifications.length > 0) {
                const isValidForChannel = subclassifications.some(
                    sub => sub.canal_id === selectedChannel && String(sub.id) === currentSubId
                );

                if (!isValidForChannel) {
                    console.log('[AccountForm] DEBUG - Resetting subclasificacion_id because channel changed and current is invalid');
                    setValue("subclasificacion_id", "", { shouldDirty: true });
                }
            } else if (currentSubId && displaySubclassifications.length > 0) {
                // Secondary check with fallback data if local sync is pending
                const isValidInFallback = displaySubclassifications.some(
                    sub => sub.canal_id === selectedChannel && String(sub.id) === currentSubId
                );
                if (!isValidInFallback) {
                    setValue("subclasificacion_id", "", { shouldDirty: true });
                }
            }
            setLastProcessedChannel(selectedChannel);
        } else if (selectedChannel && !lastProcessedChannel) {
            setLastProcessedChannel(selectedChannel);
        }
    }, [selectedChannel, lastProcessedChannel, subclassifications, displaySubclassifications, setValue, watch]);

    const [selectedParentOption, setSelectedParentOption] = useState<ParentAccountOption | null>(null);

    const handleParentSelect = (parentId: string, parent: ParentAccountOption | null) => {
        setValue("id_cuenta_principal", parentId, { shouldDirty: true, shouldValidate: true });
        setSelectedParentOption(parent);
        if (parent) {
            setParents((prev) => (prev.some((p) => p.id === parent.id) ? prev : [parent, ...prev]));
            const optimisticNit = buildBranchNit(parent.nit_base || "", []);
            setValue("nit_base", optimisticNit || parent.nit_base || "", { shouldDirty: true, shouldValidate: true });
            void (async () => {
                try {
                    const { data: nextNit, error } = await supabase.rpc("get_next_branch_nit", {
                        p_parent_id: parent.id,
                    });
                    if (!error && typeof nextNit === "string" && nextNit.trim() !== "") {
                        setValue("nit_base", nextNit.trim(), { shouldDirty: true, shouldValidate: true });
                    }
                } catch {
                    // Keep optimistic branch NIT when offline
                }
            })();
        }
    };

    const [nitError, setNitError] = useState<string | null>(null);

    const onSubmit = async (data: AccountFormData) => {
        setIsSubmitting(true);
        setNitError(null);
        try {
            const formData = data;

            // PRE-VALIDATION: Check for duplicates (Name, NIT, Phone, Email)
            // Only checks against SERVER (Supabase) to ensure global uniqueness.
            // Excludes current account ID if editing.

            const checkDuplicates = async () => {
                let query = supabase.from('CRM_Cuentas').select('id, nombre, nit_base, canal_id, owner_user_id, telefono, email, created_at');

                if (account?.id) {
                    query = query.neq('id', account.id);
                }

                const conditions: string[] = [];
                if (formData.nombre) conditions.push(`nombre.ilike.${formData.nombre}`);
                if (formData.nit_base && !isProvisionalNit(formData.nit_base) && !formData.is_child) conditions.push(`nit_base.eq.${formData.nit_base}`);
                if (formData.telefono) conditions.push(`telefono.eq.${formData.telefono}`);
                if (formData.email) conditions.push(`email.eq.${formData.email}`);

                if (conditions.length === 0) return [];

                const { data: duplicates, error: checkError } = await query.or(conditions.join(','));
                if (checkError) {
                    console.error("Error checking duplicates:", checkError);
                    return null;
                }
                return duplicates;
            };

            const duplicates = await checkDuplicates();

            if (duplicates && duplicates.length > 0) {
                const duplicateInfos: DuplicateAccountInfo[] = [];

                for (const dup of duplicates) {
                    const conflicts: string[] = [];
                    if (formData.nombre && dup.nombre.toLowerCase() === formData.nombre.toLowerCase()) {
                        conflicts.push(`Nombre "${formData.nombre}" ya existe`);
                    }
                    if (formData.nit_base && !isProvisionalNit(formData.nit_base) && !formData.is_child && dup.nit_base === formData.nit_base.trim()) {
                        conflicts.push(`NIT "${formData.nit_base}" ya existe`);
                    }
                    if (formData.telefono && dup.telefono === formData.telefono) {
                        conflicts.push(`Teléfono "${formData.telefono}" ya existe`);
                    }
                    if (formData.email && dup.email === formData.email) {
                        conflicts.push(`Email "${formData.email}" ya existe`);
                    }

                    if (conflicts.length > 0) {
                        let ownerInfo = null;
                        if (dup.owner_user_id) {
                            const { data: userData } = await supabase
                                .from('CRM_Usuarios')
                                .select('full_name, email')
                                .eq('id', dup.owner_user_id)
                                .maybeSingle();
                            if (userData) {
                                ownerInfo = userData;
                            }
                        }

                        duplicateInfos.push({
                            account: dup,
                            owner: ownerInfo,
                            conflicts,
                        });
                    }
                }

                if (duplicateInfos.length > 0) {
                    setDuplicateModalData(duplicateInfos);
                    setIsDuplicateModalOpen(true);
                    setIsSubmitting(false);
                    return;
                }
            }

            if (formData.is_child && formData.id_cuenta_principal) {
                const parent =
                    (selectedParentOption?.id === formData.id_cuenta_principal ? selectedParentOption : null) ||
                    parents.find(a => a.id === formData.id_cuenta_principal);
                if ((!formData.nit_base || !formData.nit_base.includes("#")) && parent?.nit_base) {
                    formData.nit_base = buildBranchNit(parent.nit_base, []);
                }
            }

            const payload: any = {
                nombre: data.nombre,
                nit_base: data.nit_base,
                id_cuenta_principal: data.is_child ? data.id_cuenta_principal : null,
                canal_id: data.canal_id,
                subclasificacion_id: data.subclasificacion_id ? Number(data.subclasificacion_id) : null,
                telefono: data.telefono || null,
                email: data.email || null,
                direccion: data.direccion || null,
                pais_id: data.pais_id ? Number(data.pais_id) : null,
                departamento_id: data.departamento_id ? Number(data.departamento_id) : null,
                ciudad_id: data.ciudad_id ? Number(data.ciudad_id) : null,
                ciudad: data.ciudad_id ? citiesList.find(c => String(c.id) === data.ciudad_id)?.nombre : (data.ciudad || null),
                es_premium: !!data.nivel_premium,
                nivel_premium: data.nivel_premium || null,
                ignorar_limites_descuento: data.ignorar_limites_descuento || false,
                comentarios: data.comentarios || null,
                origen_cuenta: data.origen_cuenta || null
            };

            // DEBUG: Log the final payload
            console.log('--- SUBMITTING ACCOUNT PAYLOAD ---');
            console.table(payload);
            console.log('---------------------------------');

            if (account?.id) {
                console.log('[AccountForm] DEBUG - Calling updateAccount with id:', account.id);
                await updateAccount(account.id, payload);
                lastSyncedAccountIdRef.current = account.id;
                lastSyncedUpdatedAtRef.current = new Date().toISOString();
                reset(data);
                setManualSaveSuccess(true);
                setTimeout(() => setManualSaveSuccess(false), 4000);
            } else {
                await createAccount(payload);
                clearDraft(); // Limpiar borrador si es creación exitosa
                onSuccess();
            }
        } catch (error) {
            console.error(error);
            const msg = error instanceof Error ? error.message : String(error);
            alert(`Error guardando cuenta: ${msg}`);
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="bg-white rounded-lg">
            {/* Tabs Header */}
            <div className="flex border-b border-gray-200 mb-4 items-center justify-between gap-2 overflow-x-auto">
                <div className="flex items-center shrink-0">
                    <button
                        type="button"
                        onClick={() => setActiveTab('info')}
                        className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'info'
                            ? "border-blue-600 text-blue-600"
                            : "border-transparent text-gray-500 hover:text-gray-700"
                            }`}
                    >
                        <Building2 size={16} />
                        Información General
                    </button>

                    {account?.id && (
                        <button
                            type="button"
                            onClick={() => setActiveTab('contacts')}
                            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'contacts'
                                ? "border-blue-600 text-blue-600"
                                : "border-transparent text-gray-500 hover:text-gray-700"
                                }`}
                        >
                            <User size={16} />
                            Contactos
                        </button>
                    )}

                    {account?.id && (
                        <button
                            type="button"
                            onClick={() => setActiveTab('opportunities')}
                            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'opportunities'
                                ? "border-blue-600 text-blue-600"
                                : "border-transparent text-gray-500 hover:text-gray-700"
                                }`}
                        >
                            <Briefcase size={16} />
                            Oportunidades
                        </button>
                    )}

                    {account?.id && hasBranches && (
                        <button
                            type="button"
                            onClick={() => setActiveTab('branches')}
                            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'branches'
                                ? "border-blue-600 text-blue-600"
                                : "border-transparent text-gray-500 hover:text-gray-700"
                                }`}
                        >
                            <Building2 size={16} />
                            Sucursales
                        </button>
                    )}

                    {account?.id && (userRole === 'ADMIN' || userRole === 'COORDINADOR') && (
                        <button
                            type="button"
                            onClick={() => setActiveTab('assigned')}
                            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'assigned'
                                ? "border-blue-600 text-blue-600"
                                : "border-transparent text-gray-500 hover:text-gray-700"
                                }`}
                        >
                            <User size={16} />
                            Asignado
                        </button>
                    )}

                    {account?.id && (
                        <button
                            type="button"
                            onClick={() => setActiveTab('activities')}
                            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'activities'
                                ? "border-blue-600 text-blue-600"
                                : "border-transparent text-gray-500 hover:text-gray-700"
                                }`}
                        >
                            <ListTodo size={16} />
                            Actividades
                        </button>
                    )}

                    {account?.id && (
                        <button
                            type="button"
                            onClick={() => setActiveTab('history')}
                            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'history'
                                ? "border-blue-600 text-blue-600"
                                : "border-transparent text-gray-500 hover:text-gray-700"
                                }`}
                        >
                            <History size={16} />
                            Historial
                        </button>
                    )}
                </div>

                {account?.id && (
                    <div className="pr-3 shrink-0 py-2 flex items-center gap-3">
                        <AutoSaveIndicator status={autoSaveStatus} errorMessage={autoSaveError} />
                        {manualSaveSuccess && (
                            <span className="text-xs font-bold text-green-700 bg-green-50 px-2.5 py-1 rounded-lg border border-green-200 flex items-center gap-1 animate-in fade-in">
                                <Check size={14} /> Guardado
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={handleSubmit((data) => onSubmit(data as AccountFormData))}
                            disabled={isSubmitting}
                            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50"
                        >
                            {isSubmitting ? (
                                <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>Guardando...</span>
                                </>
                            ) : (
                                <>
                                    <Check size={14} />
                                    <span>Guardar Cambios</span>
                                </>
                            )}
                        </button>
                    </div>
                )}
            </div>

            {activeTab === 'info' ? (
                <form data-testid="accounts-form" onSubmit={handleSubmit((data) => onSubmit(data as AccountFormData))} className="space-y-4 p-4">

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Nombre */}
                        <div className="space-y-1">
                            <label className="text-sm font-medium">Nombre de Cuenta</label>
                            <input data-testid="accounts-input-nombre" {...register("nombre")} className="w-full border p-2 rounded" placeholder="Ej. Constructora XYZ" />
                            {errors.nombre && <span className="text-red-500 text-xs">{errors.nombre.message}</span>}
                        </div>

                        {/* Hierarchy Switch */}
                        <div className="flex items-center space-x-2 pt-6">
                            <input
                                type="checkbox"
                                id="is_child"
                                {...register("is_child")}
                                className="w-4 h-4"
                            />
                            <label htmlFor="is_child" className="text-sm cursor-pointer select-none">
                                Es cuenta hija / sucursal
                            </label>
                        </div>

                        {/* Premium Tiers (Medals) */}
                        <div className="pt-6">
                            <label className="text-sm font-bold text-slate-700 block mb-2">
                                Nivel de Cliente (Premium)
                            </label>

                            <div className="flex gap-3">
                                {/* ORO */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        const current = watch("nivel_premium");
                                        const newVal = current === 'PREMIUM' ? null : 'PREMIUM';
                                        setValue("nivel_premium", newVal);
                                        setValue("es_premium", !!newVal);
                                    }}
                                    className={cn(
                                        "flex-1 flex flex-col items-center justify-center p-3 rounded-lg border-2 transition-all",
                                        watch("nivel_premium") === 'PREMIUM'
                                            ? "bg-amber-50 border-amber-400 text-amber-700 shadow-sm"
                                            : "bg-white border-slate-100 text-slate-400 hover:border-amber-200 hover:text-amber-600/70"
                                    )}
                                >
                                    <Medal className={cn("w-6 h-6 mb-1", watch("nivel_premium") === 'PREMIUM' ? "fill-amber-400 text-amber-500" : "fill-none")} />
                                    <span className="text-xs font-bold uppercase transition-colors">Premium</span>
                                </button>

                                {/* PLATA */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        const current = watch("nivel_premium");
                                        const newVal = current === 'DESTACADO' ? null : 'DESTACADO';
                                        setValue("nivel_premium", newVal);
                                        setValue("es_premium", !!newVal);
                                    }}
                                    className={cn(
                                        "flex-1 flex flex-col items-center justify-center p-3 rounded-lg border-2 transition-all",
                                        watch("nivel_premium") === 'DESTACADO'
                                            ? "bg-slate-100 border-slate-400 text-slate-700 shadow-sm"
                                            : "bg-white border-slate-100 text-slate-400 hover:border-slate-300 hover:text-slate-600/70"
                                    )}
                                >
                                    <Medal className={cn("w-6 h-6 mb-1", watch("nivel_premium") === 'DESTACADO' ? "fill-slate-300 text-slate-500" : "fill-none")} />
                                    <span className="text-xs font-bold uppercase transition-colors">Destacado</span>
                                </button>

                                {/* BRONCE */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        const current = watch("nivel_premium");
                                        const newVal = current === 'ACTIVO' ? null : 'ACTIVO';
                                        setValue("nivel_premium", newVal);
                                        setValue("es_premium", !!newVal);
                                    }}
                                    className={cn(
                                        "flex-1 flex flex-col items-center justify-center p-3 rounded-lg border-2 transition-all",
                                        watch("nivel_premium") === 'ACTIVO'
                                            ? "bg-orange-50 border-orange-400 text-orange-700 shadow-sm"
                                            : "bg-white border-slate-100 text-slate-400 hover:border-orange-200 hover:text-orange-600/70"
                                    )}
                                >
                                    <Medal className={cn("w-6 h-6 mb-1", watch("nivel_premium") === 'ACTIVO' ? "fill-orange-400 text-orange-600" : "fill-none")} />
                                    <span className="text-xs font-bold uppercase transition-colors">Activo</span>
                                </button>
                            </div>

                            {/* Hidden field for es_premium compatibility */}
                            <input type="hidden" {...register("es_premium")} />
                        </div>

                        {/* Toggle Ignorar Límites de Descuento (SOLO ADMIN) */}
                        {isAdmin && (
                            <div className="pt-6">
                                <label className="text-sm font-bold text-slate-700 flex items-center gap-2 mb-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        {...register("ignorar_limites_descuento")}
                                        className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 cursor-pointer"
                                    />
                                    Ignorar reglas de límite de descuento en oportunidades
                                </label>
                                <p className="text-xs text-slate-500">
                                    Si está activado, en las cotizaciones de esta cuenta no se aplicará la restricción del porcentaje máximo de descuento.
                                </p>
                            </div>
                        )}
                    </div>

                    {/* Sales Channel Selector (NEW) */}
                    <div className="space-y-1 bg-slate-50 p-4 rounded border border-slate-200">
                        <label className="text-sm font-bold text-slate-700 flex items-center gap-1">
                            Canal de Venta <span className="text-red-500">*</span>
                        </label>
                        <p className="text-xs text-slate-500 mb-2">Define las listas de precios y fases de oportunidad disponibles.</p>
                        <SearchableSelect
                            value={selectedChannel || ""}
                            onChange={(val) => setValue("canal_id", val, { shouldDirty: true, shouldValidate: true })}
                            allowClear={false}
                            placeholder="Seleccione canal..."
                            searchPlaceholder="Buscar canal de venta..."
                            triggerClassName="border-slate-300 font-medium text-slate-900"
                            options={[
                                { value: "OBRAS_NAC", label: "Obras Nacional", searchValue: "OBRAS_NAC" },
                                { value: "OBRAS_INT", label: "Obras Internacional", searchValue: "OBRAS_INT" },
                                { value: "DIST_NAC", label: "Distribución Nacional (Default)", searchValue: "DIST_NAC" },
                                { value: "DIST_INT", label: "Distribución Internacional", searchValue: "DIST_INT" },
                                { value: "PROPIO", label: "Canal Propio", searchValue: "PROPIO" },
                            ]}
                        />
                        {errors.canal_id && <span className="text-red-500 text-xs">{errors.canal_id.message}</span>}
                    </div>

                    <div className="space-y-1">
                        <label className="text-sm font-medium">Subclasificación</label>
                        <SearchableSelect
                            value={watch("subclasificacion_id") || ""}
                            onChange={(val) => setValue("subclasificacion_id", val, { shouldDirty: true, shouldValidate: true })}
                            disabled={!selectedChannel}
                            placeholder={displaySubclassifications.length > 0 ? "Seleccione..." : "Cargando opciones..."}
                            searchPlaceholder="Buscar subclasificación..."
                            options={displaySubclassifications
                                .filter(sub => sub.canal_id === selectedChannel)
                                .map(sub => ({
                                    value: String(sub.id),
                                    label: sub.nombre,
                                }))}
                        />
                        <p className="text-xs text-slate-500">Opciones disponibles según el canal seleccionado.</p>
                    </div>

                    {isChild ? (
                        <div className="space-y-3 bg-slate-50 p-3 rounded border border-slate-200">
                            <div className="space-y-1">
                                <label className="text-sm font-medium text-blue-700">Cuenta Principal (Padre)</label>
                                <ParentAccountCombobox
                                    value={selectedParentId || ""}
                                    onChange={handleParentSelect}
                                    excludeAccountId={account?.id}
                                    initialParent={selectedParentOption}
                                    placeholder="Seleccione cuenta principal..."
                                    searchPlaceholder="Buscar cuenta principal por nombre o NIT..."
                                    dataTestId="accounts-parent-combobox"
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-sm font-medium text-blue-700">NIT de Sucursal (con #)</label>
                                <input
                                    data-testid="accounts-input-nit"
                                    {...register("nit_base")}
                                    className="w-full border p-2 rounded bg-white font-mono border-slate-200"
                                    placeholder="Ej. 900510728-6#2"
                                    onChange={(e) => {
                                        const sanitized = sanitizeNitInput(e.target.value, { allowBranchSuffix: true });
                                        e.target.value = sanitized;
                                        setValue("nit_base", sanitized, { shouldDirty: true, shouldValidate: true });
                                        if (nitError) setNitError(null);
                                    }}
                                />
                                <p className="text-xs text-slate-500">
                                    Formato de sucursal: NIT padre + <strong>#2</strong> (o consecutivo).
                                </p>
                                {errors.nit_base && <span className="text-red-500 text-xs">{errors.nit_base.message}</span>}
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-1">
                            <div className="flex items-center justify-between">
                                <label className="text-sm font-medium">NIT (Opcional · ej. 900123456-7)</label>
                                {isProvisionalNit(watch("nit_base")) && (
                                    <span className="text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                                        Provisional (Requerirá NIT real para pedidos)
                                    </span>
                                )}
                            </div>
                            <input
                                data-testid="accounts-input-nit"
                                inputMode="numeric"
                                {...register("nit_base")}
                                className={cn("w-full border p-2 rounded", nitError ? "border-red-500 bg-red-50" : "border-slate-200")}
                                placeholder="Ej. 900123456-7 (solo números, guion y DV opcional)"
                                onChange={(e) => {
                                    const sanitized = sanitizeNitInput(e.target.value);
                                    e.target.value = sanitized;
                                    setValue("nit_base", sanitized, { shouldDirty: true, shouldValidate: true });
                                    if (nitError) setNitError(null);
                                }}
                            />
                            <p className="text-[11px] text-slate-500">
                                Solo números y máximo un guion con 1 dígito de verificación. Sin puntos ni espacios.
                            </p>
                            {errors.nit_base && <span className="text-red-500 text-xs">{errors.nit_base.message}</span>}
                            {nitError && <div className="text-red-600 text-xs font-bold mt-1 bg-red-50 p-2 rounded border border-red-100">{nitError}</div>}
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                            <label className="text-sm font-medium block mb-1">País</label>
                            <SearchableSelect
                                value={watch("pais_id") || ""}
                                onChange={(val) => {
                                    setValue("pais_id", val, { shouldDirty: true, shouldValidate: true });
                                    setValue("departamento_id", "", { shouldDirty: true });
                                    setValue("ciudad_id", "", { shouldDirty: true });
                                }}
                                placeholder="Seleccione País..."
                                searchPlaceholder="Buscar país..."
                                options={displayCountries.map(p => ({
                                    value: String(p.id),
                                    label: p.nombre,
                                }))}
                            />
                        </div>
                        <div>
                            <label className="text-sm font-medium block mb-1">Departamento</label>
                            <SearchableSelect
                                value={watch("departamento_id") || ""}
                                disabled={!watch("pais_id")}
                                onChange={(val) => {
                                    setValue("departamento_id", val, { shouldDirty: true, shouldValidate: true });
                                    setValue("ciudad_id", "", { shouldDirty: true });
                                }}
                                placeholder="Seleccione Departamento..."
                                searchPlaceholder="Buscar departamento..."
                                options={displayDepartments
                                    .filter(dep => String(dep.pais_id) === watch("pais_id") || (!dep.pais_id && watch("pais_id") === "1"))
                                    .map(dep => ({
                                        value: String(dep.id),
                                        label: dep.nombre,
                                    }))}
                            />
                        </div>
                        <div>
                            <label className="text-sm font-medium block mb-1">Ciudad</label>
                            <SearchableSelect
                                value={watch("ciudad_id") || ""}
                                disabled={!watch("departamento_id")}
                                onChange={(val) => setValue("ciudad_id", val, { shouldDirty: true, shouldValidate: true })}
                                placeholder="Seleccione Ciudad..."
                                searchPlaceholder="Buscar ciudad..."
                                options={displayCities
                                    .filter(c => String(c.departamento_id) === watch("departamento_id"))
                                    .map(city => ({
                                        value: String(city.id),
                                        label: city.nombre,
                                    }))}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="text-sm font-medium">Teléfono</label>
                            <input {...register("telefono")} className="w-full border p-2 rounded" />
                        </div>
                        <div>
                            <label className="text-sm font-medium">Dirección</label>
                            <input {...register("direccion")} className="w-full border p-2 rounded" />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="text-sm font-medium">Email</label>
                            <input {...register("email")} type="email" className="w-full border p-2 rounded" placeholder="correo@ejemplo.com" />
                            {errors.email && <span className="text-red-500 text-xs">{errors.email.message}</span>}
                        </div>
                        <div>
                            <label className="text-sm font-medium">Origen de la Cuenta <span className="text-slate-400 font-normal text-xs">(Opcional)</span></label>
                            <input {...register("origen_cuenta")} className="w-full border p-2 rounded" placeholder="Ej. Referido, Feria, Publicidad, Web..." />
                        </div>
                    </div>

                    {/* Comentarios */}
                    <div className="space-y-1">
                        <label className="text-sm font-medium">Comentarios</label>
                        <textarea
                            {...register("comentarios")}
                            rows={3}
                            className="w-full border p-2 rounded bg-white focus:ring-2 focus:ring-blue-500 outline-none resize-none"
                            placeholder="Agregue información adicional aquí..."
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    e.currentTarget.form?.requestSubmit();
                                }
                            }}
                        />
                    </div>

                    {assigneeResolved && ((account as any)?.owner_user_id || account?.created_by || assignedUserName) && (
                        <div className="mt-4 p-3 bg-slate-50 rounded-lg border border-slate-100 flex items-center gap-3">
                            <div className="p-2 bg-white rounded-full border border-slate-200 shadow-sm text-blue-600">
                                <User size={16} />
                            </div>
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider leading-none">Vendedor Asignado</p>
                                <p className="text-sm font-bold text-slate-700 mt-1">{assignedUserName?.trim() || "—"}</p>
                            </div>
                        </div>
                    )}

                    <div className="flex justify-between items-center gap-4 pt-4 border-t border-slate-100">
                        {account?.id ? (
                            <>
                                {canDeleteAccount ? (
                                    <button
                                        type="button"
                                        onClick={() => setShowDeleteModal(true)}
                                        className="px-3.5 py-2 text-sm font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-2 transition-all active:scale-95"
                                        title="Eliminar esta cuenta y sus registros vinculados"
                                    >
                                        <Trash2 size={16} />
                                        <span>Eliminar Cuenta</span>
                                    </button>
                                ) : (
                                    <div />
                                )}
                                <div className="flex items-center gap-3">
                                    <AutoSaveIndicator status={autoSaveStatus} errorMessage={autoSaveError} />
                                    {manualSaveSuccess && (
                                        <span className="text-xs font-bold text-green-700 bg-green-50 px-3 py-1.5 rounded-lg border border-green-200 flex items-center gap-1 animate-in fade-in">
                                            <Check size={14} /> ¡Cambios guardados correctamente!
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        onClick={handleSubmit((data) => onSubmit(data as AccountFormData))}
                                        disabled={isSubmitting}
                                        className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold rounded-xl shadow-sm flex items-center gap-2 transition-all disabled:opacity-50"
                                    >
                                        {isSubmitting ? (
                                            <>
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                                <span>Guardando...</span>
                                            </>
                                        ) : (
                                            <>
                                                <Check size={16} />
                                                <span>Guardar Cambios</span>
                                            </>
                                        )}
                                    </button>
                                    <button data-testid="accounts-form-cancel" type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-xl font-medium">
                                        Cerrar
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                <div />
                                <div className="flex items-center gap-3">
                                    <button data-testid="accounts-form-cancel" type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                                        Cancelar
                                    </button>
                                    <button
                                        data-testid="accounts-form-save"
                                        type="submit"
                                        disabled={isSubmitting}
                                        className="px-4 py-2 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 flex items-center font-medium"
                                    >
                                        {isSubmitting && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                                        Guardar Cuenta
                                    </button>
                                </div>
                            </>
                        )}
                    </div>

                </form>
            ) : activeTab === 'contacts' ? (
                <div className="p-4">
                    {account?.id && <AccountContactsTab accountId={account.id} />}
                    <div className="flex justify-between items-center pt-4 border-t mt-4">
                        {canDeleteAccount && account?.id ? (
                            <button
                                type="button"
                                onClick={() => setShowDeleteModal(true)}
                                className="px-3.5 py-2 text-sm font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-2 transition-all active:scale-95"
                                title="Eliminar esta cuenta y sus registros vinculados"
                            >
                                <Trash2 size={16} />
                                <span>Eliminar Cuenta</span>
                            </button>
                        ) : <div />}
                        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                            Cerrar
                        </button>
                    </div>
                </div>
            ) : activeTab === 'assigned' ? (
                <div className="p-4">
                    {account?.id && <AccountAssignedTab accountId={account.id} currentOwnerId={(account as { owner_user_id?: string; created_by?: string }).owner_user_id || account.created_by || null} />}
                    <div className="flex justify-between items-center pt-4 border-t mt-4">
                        {canDeleteAccount && account?.id ? (
                            <button
                                type="button"
                                onClick={() => setShowDeleteModal(true)}
                                className="px-3.5 py-2 text-sm font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-2 transition-all active:scale-95"
                                title="Eliminar esta cuenta y sus registros vinculados"
                            >
                                <Trash2 size={16} />
                                <span>Eliminar Cuenta</span>
                            </button>
                        ) : <div />}
                        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                            Cerrar
                        </button>
                    </div>
                </div>
            ) : activeTab === 'branches' ? (
                <div className="p-4">
                    {account?.id && <AccountBranchesTab accountId={account.id} onSelectAccount={(branch) => {
                        // Logic to open branch account
                    }} />}
                    <div className="flex justify-between items-center pt-4 border-t mt-4">
                        {canDeleteAccount && account?.id ? (
                            <button
                                type="button"
                                onClick={() => setShowDeleteModal(true)}
                                className="px-3.5 py-2 text-sm font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-2 transition-all active:scale-95"
                                title="Eliminar esta cuenta y sus registros vinculados"
                            >
                                <Trash2 size={16} />
                                <span>Eliminar Cuenta</span>
                            </button>
                        ) : <div />}
                        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                            Cerrar
                        </button>
                    </div>
                </div>
            ) : activeTab === 'activities' ? (
                <div className="p-4">
                    {account?.id && <AccountActivitiesTab accountId={account.id} />}
                    <div className="flex justify-between items-center pt-4 border-t mt-4">
                        {canDeleteAccount && account?.id ? (
                            <button
                                type="button"
                                onClick={() => setShowDeleteModal(true)}
                                className="px-3.5 py-2 text-sm font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-2 transition-all active:scale-95"
                                title="Eliminar esta cuenta y sus registros vinculados"
                            >
                                <Trash2 size={16} />
                                <span>Eliminar Cuenta</span>
                            </button>
                        ) : <div />}
                        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                            Cerrar
                        </button>
                    </div>
                </div>
            ) : activeTab === 'history' ? (
                <div className="p-4">
                    {account?.id && (
                        <EntityAuditHistoryTab
                            entityType="CUENTA"
                            entityId={account.id}
                            entityName={account.nombre}
                        />
                    )}
                    <div className="flex justify-end items-center pt-4 border-t mt-4">
                        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                            Cerrar
                        </button>
                    </div>
                </div>
            ) : (
                <div className="p-4">
                    {account?.id && <AccountOpportunitiesTab accountId={account.id} />}
                    <div className="flex justify-between items-center pt-4 border-t mt-4">
                        {canDeleteAccount && account?.id ? (
                            <button
                                type="button"
                                onClick={() => setShowDeleteModal(true)}
                                className="px-3.5 py-2 text-sm font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center gap-2 transition-all active:scale-95"
                                title="Eliminar esta cuenta y sus registros vinculados"
                            >
                                <Trash2 size={16} />
                                <span>Eliminar Cuenta</span>
                            </button>
                        ) : <div />}
                        <button type="button" onClick={onCancel} className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded font-medium">
                            Cerrar
                        </button>
                    </div>
                </div>
            )}

            {showDeleteModal && account && (
                <AccountDeleteModal
                    account={account}
                    onClose={() => setShowDeleteModal(false)}
                    onConfirm={async (id) => {
                        if (onDelete) {
                            await onDelete(account);
                        } else {
                            await deleteAccount(id);
                            onSuccess();
                        }
                        setShowDeleteModal(false);
                    }}
                />
            )}

            <DuplicateAccountModal
                isOpen={isDuplicateModalOpen}
                onClose={() => setIsDuplicateModalOpen(false)}
                duplicates={duplicateModalData}
                title="Cliente ya registrado en el CRM"
            />
        </div>
    );
}
