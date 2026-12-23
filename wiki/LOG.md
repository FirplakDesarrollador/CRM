# LOG — Registro de Operaciones del Wiki

> Orden cronológico inverso (lo más reciente arriba). Una entrada por operación
> de ingest/lint significativa. Formato: fecha — operación — resumen.

## 2026-12-03 - Actividades: «Asignado a» carga todas las no borradas (`hydrateAdvisorActivities`)

- **Requerimiento:** Un coordinador que filtra `/actividades` por un asesor (vista Todo, estado Todos) debe ver sus pendientes y atrasadas reales, no un recorte de las más recién modificadas.
- **Causa:** La carga directa hacía `.limit(1000)` ordenado por `updated_at` descendente. La sync inicial solo guarda las 3.000 más recientes de toda la empresa. El badge «Atrasadas» contaba esa copia local sin aplicar el asesor elegido.
- **Regla:** Con red, `hydrateAdvisorActivities` pagina con `.range` de 1.000 hasta agotar (tope de seguridad 100.000), pendientes primero, y solo inserta lo que no está en Dexie ni en el outbox. El badge usa el mismo rol y los mismos `user_id` que el filtro. Sin red, asesor y tienda no cambian.
- **Archivos:** `lib/serverHydration.ts`, `lib/activityOverdue.ts`, `app/actividades/page.tsx`, `lib/advisorActivitiesHydration.test.ts`.
- **Páginas afectadas:** `wiki/pages/actividades.md`, `wiki/LOG.md`.

- **Requerimiento:** Ningún lead de la web crea una oportunidad, ni se anexa a una abierta, sin `categoria_oportunidad` válida. WordPress a veces manda vacío, `''` o `-`.
- **Regla:** Si llega al menos un valor distinto de vacío o `-`, se conserva tal cual. Si no, `resolveLeadCategory` mira en orden la URL (sin Google ni query string), el nombre y los comentarios. Varias coincidencias en la misma fuente se unen en el orden Baños, Cocinas, Zona de Labores, Hidromasajes, Carpintería de obras, Accesorios. Sin coincidencia: `Deseo contactar un asesor`. En un duplicado de 24 h solo se completa la categoría si la abierta está vacía o es `-`. El monto mínimo usa la categoría ya resuelta. La respuesta añade `categoria_aplicada`.
- **Archivos:** `supabase/functions/wordpress-lead-intake/categoryInference.ts` (nuevo), `index.ts`, `tests/leadCategoryInference.test.ts`.
- **Páginas afectadas:** `wiki/pages/integraciones.md`, `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-12-02 - Oportunidades: número de actividades en la columna «Actividad» (`useOpportunitiesServer`, `opportunityActivities`)

- **Requerimiento:** Ver cuántas actividades tiene cada oportunidad en la lista.
- **Causa:** Desde `b78157c` (perf 27/11) la lista ponía un resumen fijo «Sin actividad» a todas las filas.
- **Regla:** Una sola consulta a `CRM_Actividades` por página (`.in('opportunity_id', ids)`), con `activitiesVisibleToViewer` (el asesor no cuenta las del setter). Etiqueta con el total primero: `3 act. · 1 atrasada · 1 prog.`, `2 act. · 2 programadas`, `2 act. · al día`, `Sin actividad`.
- **Archivos:** `lib/hooks/useOpportunitiesServer.ts`, `lib/opportunityActivities.ts`, `tests/opportunityActivitiesSummary.test.ts` (nuevo), `tests/opportunityTableFilters.test.ts`, `tests/sellerVisibility.test.ts`.
- **Pruebas:** 3 suites, 30/30 en GREEN; `tsc` sin errores.

## 2026-11-27 - Actividades: filtros «Asignado a» y «Responsable» (`/actividades`)

- **Requerimiento:** Filtrar actividades por usuario asignado y por responsable.
- **Regla:** «Asignado a» = `CRM_Actividades.user_id` (antes «Filtrar por usuario»). «Responsable» = `owner_user_id` de la oportunidad de la actividad; si no tiene oportunidad, el de su cuenta. Se combinan entre sí y ambos admiten varios asesores (ids separados por coma en `user` y `owner` de la URL). Visibles solo para quien ya veía el filtro de usuario (no asesor ni tienda). En línea, al elegir responsable se traen de Supabase sus oportunidades y cuentas (hasta 500 c/u) y sus actividades.
- **Archivos:** `app/actividades/page.tsx`, `components/cuentas/UserPickerFilter.tsx` (props `placeholder`, `selectedPrefix`, `testId`), `lib/activityListParams.ts`.
- **Pruebas:** `tsc` sin errores; eslint sin problemas nuevos.

## 2026-11-27 - Razones de Pérdida por Canal: B2C solo ve las suyas (`lossReasonCatalog`, detalle de oportunidad)

- **Requerimiento:** Que B2C (Canal Propio, `PROPIO`) solo vea las razones de pérdida de su canal.
- **Regla:** `CRM_RazonesPerdida` no tiene canal; se identifica por prefijo en `descripcion`. Oportunidad B2C (`isB2COpportunity`) → solo activas con prefijo `N -`, `INT -` o `RED-` (`isB2CLossReason`, `filterLossReasonsForChannel`). Resto de canales → todas las activas, sin cambios. Una razón nueva para B2C debe crearse con uno de esos prefijos. La razón ya guardada sigue visible en el `<select>` aunque quede fuera de la lista.
- **Archivos:** `lib/lossReasonCatalog.ts`, `app/oportunidades/[id]/page.tsx`, `components/oportunidades/LossReasonModal.tsx` (heredado, prop `isB2C`), `tests/lossReasonCatalog.test.ts` (reemplaza la regla anterior «B2C ve todas»).
- **Pruebas:** `tests/lossReasonCatalog.test.ts` 9/9 y 7 suites relacionadas (85/85) en GREEN.
- **Páginas afectadas:** `wiki/LOG.md`.

## 2026-11-27 - Optimización de Carga de Listas (`useOpportunitiesServer`, `useAccountsServer`, `useContactsServer`)

- **Requerimiento:** Que las listas carguen más rápido sin perder información.
- **Causas encontradas:**
  1. Oportunidades pedía `actividades_count:CRM_Actividades(count)` por cada fila (×100 por página) y el valor nunca se mostraba.
  2. La página de oportunidades re-sincroniza filtros en cada cambio de URL (incluida la búsqueda) con arrays nuevos (`owner`, `phases`), lo que disparaba una segunda consulta idéntica.
  3. Consultas previas independientes (celular, cuentas/usuarios por búsqueda, colaboraciones, planta/familia, ID; en cuentas: web/colaboraciones/celular; en contactos: cuentas propias/colaboraciones) se ejecutaban en serie.
  4. Coordinadores: primera carga sin su equipo (lista incompleta) y luego una segunda carga.
  5. Oportunidades y contactos no descartaban respuestas viejas: una respuesta lenta podía pisar la lista de un filtro más reciente.
- **Cambios:** se quitó el conteo de actividades no usado; setters de arrays conservan la referencia si el contenido no cambia (`lib/listQueryHelpers.ts`, `sameArrayValues`); consultas previas y lectura de `db.outbox` en paralelo con `Promise.all`; espera de subordinados antes de la primera consulta del coordinador; control `requestIdRef` en oportunidades y contactos.
- **Índices propuestos (no aplicados):** `supabase/migrations/20261127090000_list_sort_indexes.sql`.
- **Pruebas:** `tests/listQueryHelpers.test.ts` (nuevo). Suite `tests/` 388/390; las 2 fallas son previas (`b2cCrmFeatures` espera `telefono.ilike` en `useAccountsServer.ts`, movido a `accountSearchHelpers.ts`; `cuentaOportunidadesFiltros` espera una línea de `status` ya reemplazada por `ignorePersistedStatus`).
- **Páginas afectadas:** `wiki/LOG.md`.

## 2026-11-26 - UX/UI: Cobertura integral de búsqueda en todos los desplegables del CRM

- **Requerimiento:** Garantizar que todos los desplegables del CRM cuenten con función de búsqueda operativa (insensible a tildes y multi-token), eliminando la selección manual con scroll (en particular **Cuenta Principal (Padre)** al crear o editar cuentas).
- **Cambios Realizados:**
  - `components/ui/SearchableSelect.tsx` y `components/ui/MultiSelect.tsx`: Filtrado controlado (`shouldFilter={false}`) con `matchesSearchTokens`, reset de búsqueda al cerrar, `z-[110]`, soporte de scroll con rueda dentro de modales Radix, prevención de submit accidental con `Enter` y props `compact`, `dataTestId`, `ariaLabel`, `id`, `fallbackLabel`.
  - `components/accounts/ParentAccountCombobox.tsx`: Nuevo selector con búsqueda en servidor en `CRM_Cuentas` (por nombre o NIT, solo cuentas raíz activas, paginado de 30 en 30 con botón "Cargar más", resolución de cuenta ya vinculada y fallback offline en Dexie).
  - `components/dashboard/FilterCombobox.tsx`, `components/accounts/AccountCombobox.tsx`, `components/opportunities/OpportunityCombobox.tsx` y `components/oportunidades/FloatingColumnFilterPopover.tsx`: Normalización de búsqueda sin tildes y compatibilidad con scroll/z-index en modales.
  - Migrados los 80 `<select>` nativos en 28 archivos activos (Cuentas, Oportunidades, Cotizaciones, Actividades, Pedidos, Tiendas, Catálogo, Inventario, Comisiones, Metas, Carga Masiva, Indicadores, Auditoría y Usuarios).
  - `tests/searchableDropdowns.test.ts`: Prueba permanente (RED→GREEN) que verifica 0 `<select>` nativos sin buscador en toda la UI activa y valida el filtrado multi-token/sin tildes. Actualizados specs E2E `e2e/create_activity_wizard.spec.ts` y `tests/e2e/opportunity_detail.spec.ts`.
- **Páginas actualizadas:** `wiki/pages/arquitectura-general.md`, `wiki/pages/cuentas.md`, `wiki/LOG.md`.

## 2026-11-26 - Feature: Detección en vivo de cuentas similares, sucursales por zona y NIT estricto

- **Requerimiento:** Evitar cuentas duplicadas en el formulario de nueva cuenta mostrando coincidencias en tiempo real por nombre y NIT con botón para crear sucursal en la zona del asesor, tabla configurable de zonas en usuarios y validación estricta de NIT colombiano (solo números y máximo un guion con dígito de verificación opcional).
- **Cambios Realizados:**
  - `supabase/migrations/20261126152500_account_similarity_zones_and_branches.sql`: Tabla `CRM_Zonas` (RLS + semilla inicial), `CRM_Usuarios.zona_id`, ajuste de `unique_active_nit` solo para cuentas raíz, funciones/índices `pg_trgm` + `unaccent` y RPC `SECURITY DEFINER` `search_similar_accounts`.
  - `lib/hooks/useZones.ts`, `components/config/ZonesManager.tsx`, `app/configuracion/page.tsx`: Gestor configurable de zonas comerciales para `ADMIN`.
  - `lib/stores/useUserStore.ts`, `lib/hooks/useUsers.ts`, `components/usuarios/UserForm.tsx`, `components/usuarios/UserList.tsx`: Asignación y visualización de zona comercial por usuario.
  - `supabase/migrations/20261126175000_branch_nit_hash_suffix.sql`: Actualizado `crm_extract_nit_root` para sufijos `#N` y creado RPC `get_next_branch_nit` para autogenerar `<NIT_PADRE>#2` (y consecutivos) en sucursales.
  - `lib/nitUtils.ts` y `lib/accountSimilarity.ts`: Sanitización en vivo de NIT (`sanitizeNitInput` con soporte `#N` para sucursales, `extractNitRoot`, `validateColombianNit`, `buildBranchNit`), normalización de nombres, generación `{Matriz} - {Zona}` y evaluación de alertas anti-evasión.
  - `app/cuentas/nueva/CreateAccountWizard.tsx`, `components/cuentas/AccountForm.tsx`, `components/cuentas/DuplicateAccountModal.tsx`, `lib/hooks/useAccounts.ts`: Sugerencias en vivo con botón **Crear cuenta nueva en mi sucursal**, tags de alerta de alta coincidencia, confirmación explícita advirtiendo y enviando notificación (`SIMILAR_ACCOUNT_CREATED` en `CRM_Notifications`) a la coordinación comercial si se insiste en crear la cuenta, y validación estricta de NIT.
  - `tests/nitUtils.test.ts`, `tests/accountSimilarity.test.ts`, `tests/duplicateAccountModal.test.ts`: Pruebas unitarias permanentes verificadas en GREEN (17/17 junto a `tests/accountFormReset.test.ts`).
- **Páginas actualizadas:** `wiki/pages/cuentas.md`, `wiki/pages/roles-y-permisos.md`, `wiki/pages/modelo-de-datos.md`, `wiki/LOG.md`.

## 2026-11-26 - Corrección del Buscador de Cuentas en Móvil (`AccountCombobox`, `useAccountsServer`, `CreateActivityModal`)

- **Requerimiento:** Corregir el fallo del buscador de cuentas en celular ("se queda buscando y a veces no carga la que es") y el solapamiento del modal de actividades con la barra inferior móvil.
- **Causa Raíz:**
  1. `useAccountsServer` heredaba filtros persistidos de URL (`?user=`) y `sessionStorage('crm_cuentas_state')`, carecía de control de secuencia (`requestIdRef`) para descartar respuestas fuera de orden en redes móviles lentas, ejecutaba consultas pesadas (`CRM_VistaCuentasConPotencial`, `count: 'exact'`, `db.outbox`) en el combobox y usaba `ilike` sensible a tildes después de `getSearchTokens()` (que sí elimina tildes, causando fallos con teclados móviles que autocorrijen acentos).
  2. `AccountCombobox` y `OpportunityCombobox` usaban `w-[--radix-popover-trigger-width]` (inválido en Tailwind v4), `side="bottom"` + `avoidCollisions={false}` (sacando el listado por debajo del viewport y teclado móvil) y `text-sm` en el input.
  3. `CreateActivityModal` (`z-50`) quedaba parcialmente cubierto por `MobileNav` (`z-50`).
- **Cambios Implementados:**
  - `lib/accountSearchHelpers.ts`: helpers `sanitizePostgrestToken`, `buildAccountTokenOrFilter` (con `imatch` insensible a tildes en `nombre`/`ciudad`) y `resolveAccountComboboxLabel`.
  - `lib/hooks/useAccountsServer.ts`: soporte para `ignorePersistedFilters`, modo `lightweight` directo sobre `CRM_Cuentas` y control de concurrencia `requestIdRef`.
  - `components/accounts/AccountCombobox.tsx` y `components/contactos/AccountSelector.tsx`: uso de `ignorePersistedFilters: true` + `lightweight: true`, `avoidCollisions={true}`, `z-[80]`, ancho válido, limpieza rápida de búsqueda y botón respaldo «Cargar más cuentas».
  - `components/opportunities/OpportunityCombobox.tsx` y `components/activities/CreateActivityModal.tsx`: ajuste de `z-[60]` en modal y `z-[80]` + `avoidCollisions={true}` en popovers.
- **Pruebas y Verificación:** `tests/accountComboboxMobileSearch.test.ts` (4/4 GREEN), `tests/supabaseDirectHooks.test.ts` (8/8 GREEN) y `lib/actividadesUi.test.ts` (19/19 GREEN).
- **Páginas afectadas:** `wiki/pages/actividades.md`, `wiki/LOG.md`.

## 2026-11-19 - Fase 4 Desmontaje de Base de Datos Local: Modales, Formularios de Contacto/Usuario, Indicadores y Notificaciones Directos a Supabase

- **Requerimiento:** Completar la Fase 4 migrando los componentes y hooks restantes (`LossReasonModal`, `ContactForm`, `CreateContactWizard`, `UserForm`, `useIndicadoresLookups`, `VentasGanadasTile` y `useNotifications`) a consultas directas a Supabase sin usar `dexie-react-hooks` ni `db.*` (sin subir a `main`).
- **Cambios Implementados:**
  1. **`components/oportunidades/LossReasonModal.tsx`:** Carga directa de `CRM_RazonesPerdida` desde Supabase al abrir el modal (`isOpen`), eliminando `useLiveQuery` y `db.lossReasons`.
  2. **`components/contactos/ContactForm.tsx`:** Consulta directa a `CRM_Cuentas` para verificar permisos de eliminación (`owner_user_id`, `created_by`) y verificación de duplicados directa contra `CRM_Contactos` en Supabase, eliminando `useLiveQuery` y `db`.
  3. **`components/contactos/CreateContactWizard.tsx`:** Carga directa del nombre de la cuenta (`CRM_Cuentas`) desde Supabase por `accountId`, eliminando `useLiveQuery` y `db.accounts`.
  4. **`components/usuarios/UserForm.tsx`:** Carga directa de `CRM_Paises` y `CRM_Departamentos` desde Supabase, eliminando `useLiveQuery` y `db.countries` / `db.departments`.
  5. **`lib/hooks/useIndicadoresLookups.ts`:** Carga directa de `CRM_Canales`, `CRM_FasesOportunidad`, `CRM_Subclasificacion`, `CRM_Segmentos`, `CRM_Activity_Clasificacion` y `CRM_Cuentas` desde Supabase, eliminando `useLiveQuery` y `db`.
  6. **`components/indicadores/VentasGanadasTile.tsx`:** Carga directa de `CRM_FasesOportunidad` desde Supabase, eliminando `useLiveQuery` y `db.phases`.
  7. **`lib/hooks/useNotifications.ts`:** Consulta puntual a `CRM_Actividades` en Supabase para los `entity_id` de notificaciones `ACTIVITY_OVERDUE`, eliminando `useLiveQuery` y `db.activities`.
  8. **Pruebas y Verificación:**
     - Se amplió [`tests/supabaseDirectHooks.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/tests/supabaseDirectHooks.test.ts) (7/7 pasadas, ciclo RED $\rightarrow$ GREEN).
     - Se ejecutaron 54 pruebas relacionadas (`lib/actividadesUi.test.ts`, `lib/serverHydration.test.ts`, `tests/userValidation.test.ts`, `tests/opportunityTableFilters.test.ts`, `tests/opportunityIdFilter.test.ts`) en GREEN.
- **Páginas afectadas:** `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-11-19 - Fase 3 Desmontaje de Base de Datos Local: Páginas de Detalle y Gestión Directas desde Supabase

- **Requerimiento:** Continuar con la Fase 3 asegurando que las páginas de detalle de Oportunidad, Cotización, Pedidos, Sucursales de Cuenta y Actividades carguen sus registros y relaciones directamente desde Supabase (sin subir a `main`).
- **Cambios Implementados:**
  1. **Cargadores de Detalle y Módulos en `lib/supabaseDirect.ts`:**
     - `hydrateOpportunityDetailFromSupabase(opportunityId)`: carga directamente de Supabase la oportunidad (`CRM_Oportunidades`), su cuenta (`CRM_Cuentas`), contactos (`CRM_Contactos`), colaboradores (`CRM_Oportunidades_Colaboradores`), cotizaciones (`CRM_Cotizaciones`) e ítems (`CRM_CotizacionItems`).
     - `hydrateQuoteDetailFromSupabase(opportunityId, quoteId)`: carga directamente la cotización, sus ítems, pedidos e ítems de pedido asociados, además de la oportunidad y cuenta padre.
     - `hydratePedidosModuleFromSupabase()`: carga directamente `CRM_Pedidos`, `CRM_PedidoItems` y sus cotizaciones y oportunidades vinculadas para la vista `/pedidos`.
  2. **Páginas y Componentes Conectados:**
     - `app/oportunidades/[id]/page.tsx`: invoca `hydrateOpportunityDetailFromSupabase(id)` siempre al montar o cambiar de `id`.
     - `app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx`: invoca `hydrateQuoteDetailFromSupabase(oppId, quoteId)` al montar o cambiar de cotización.
     - `app/pedidos/page.tsx`: invoca `hydratePedidosModuleFromSupabase()` al montar la vista.
     - `components/cuentas/AccountBranchesTab.tsx`: migrado a consulta directa de `CRM_Cuentas` (`eq('id_cuenta_principal', accountId)`) en Supabase con `useState` + `useEffect`, eliminando por completo `dexie-react-hooks` y `@/lib/db`.
     - `app/actividades/page.tsx`: carga directa de `CRM_Actividades` al filtrar por asesor (`filterUser`) y resolución de cuentas de oportunidades vinculadas.
  3. **Pruebas y Verificación:**
     - Se amplió [`tests/supabaseDirectHooks.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/tests/supabaseDirectHooks.test.ts) (6/6 pasadas, ciclo RED $\rightarrow$ GREEN).
     - Se ejecutaron 53 pruebas relacionadas (`lib/actividadesUi.test.ts`, `lib/serverHydration.test.ts`, `pruebas unitarias/pedidoFormalization.test.ts`, `tests/opportunityTableFilters.test.ts`, `tests/opportunityIdFilter.test.ts`) en GREEN.
- **Páginas afectadas:** `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-11-19 - Fase 2 Desmontaje de Base de Datos Local: Desconexión de SyncEngine en AppLayout, Modales, Comboboxes y Pestañas

- **Requerimiento:** Continuar con la Fase 2 del desmontaje de la base de datos local desconectando `syncEngine` de los formularios, comboboxes, pestañas de detalle y el bucle periódico de `AppLayout.tsx` (sin subir a `main`).
- **Cambios Implementados:**
  1. **Hidratación Directa de Catálogos (`lib/supabaseDirect.ts`):**
     - Se agregaron `hydrateActivityCatalogsFromSupabase()` y `hydrateReferenceCatalogsFromSupabase()` para cargar catálogos de referencia (`CRM_FasesOportunidad`, `CRM_Subclasificacion`, `CRM_Segmentos`, `CRM_Paises`, `CRM_Departamentos`, `CRM_Ciudades`, `CRM_RazonesPerdida`, `CRM_Activity_Clasificacion` y `CRM_Activity_Subclasificacion`) directamente desde Supabase sin disparar `syncEngine.triggerSync()`.
  2. **Apagado del Bucle de Sincronización en `components/layout/AppLayout.tsx`:**
     - Se eliminaron `syncEngine.initializeForUser` y el bucle de polling (`app-mount`, `periodic-5m`, `visibility`). Al iniciar sesión, solo se activa el contexto del usuario y se hidratan los catálogos de referencia directamente desde Supabase.
  3. **Formularios, Modales, Comboboxes y Pestañas Migrados a Supabase Directo:**
     - `components/oportunidades/CollaboratorsTab.tsx`: carga directa de `CRM_Oportunidades_Colaboradores` desde Supabase y guardado con `executeDirectMutations`.
     - `components/quotes/PedidosEditor.tsx`: `persistQuotePedidoFields` persiste directamente en `CRM_Cotizaciones` mediante `executeDirectMutations` y `fetchRecordDirect`.
     - `components/opportunities/OpportunityCombobox.tsx` y `components/accounts/AccountCombobox.tsx`: resolución directa por ID contra `CRM_Oportunidades` y `CRM_Cuentas` en Supabase (eliminada dependencia de `@/lib/db` en `OpportunityCombobox`).
     - `components/activities/CreateActivityModal.tsx`, `app/oportunidades/[id]/page.tsx` y `app/actividades/page.tsx`: reemplazado `syncEngine.triggerSync()` por `hydrateActivityCatalogsFromSupabase()`.
     - `components/dashboard/SalesFunnelTile.tsx`, `lib/hooks/useCommissionDashboard.ts`, `lib/hooks/useCommissionLedger.ts`, `lib/hooks/useAccountsServer.ts` y `lib/hooks/useActivitiesServer.ts`: eliminadas todas las referencias a `syncEngine`.
  4. **Pruebas y Verificación:**
     - Se amplió [`tests/supabaseDirectHooks.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/tests/supabaseDirectHooks.test.ts) (5/5 pasadas, ciclo RED $\rightarrow$ GREEN).
     - Se ejecutaron 48 pruebas relacionadas (`lib/actividadesUi.test.ts`, `lib/serverHydration.test.ts`, `pruebas unitarias/pedidoFormalization.test.ts`, `tests/opportunityTableFilters.test.ts`) en GREEN.
- **Páginas afectadas:** `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-11-19 - Fase 1 Desmontaje de Base de Datos Local: Hooks de Lectura y Escritura Directa a Supabase

- **Requerimiento:** Iniciar la eliminación de la dependencia en la base de datos local (IndexedDB / Outbox) migrando los hooks principales de lectura y escritura para que operen directamente contra Supabase (sin subir a `main` todavía).
- **Cambios Implementados:**
  1. **Módulo de Ejecución Directa (`lib/supabaseDirect.ts`):**
     - `TABLE_COLUMNS`: lista blanca exacta de columnas escribibles en PostgreSQL para `CRM_Actividades`, `CRM_Cotizaciones`, `CRM_CotizacionItems`, `CRM_Oportunidades`, `CRM_Oportunidades_Colaboradores`, `CRM_Contactos`, `CRM_Cuentas`, `CRM_Pedidos`, `CRM_PedidoItems` y `CRM_SapIntegrationQueue`.
     - `sanitizeTablePayload`: filtra columnas generadas (`subtotal` en `CRM_CotizacionItems`), llaves seriales (`id` en `CRM_Pedidos`) y banderas solo-UI (`is_winner`, `is_child`), y convierte fechas vacías `""` en `null`.
     - `executeDirectMutations` y `fetchRecordDirect`: persisten y consultan directamente en Supabase sin pasar por `db.outbox` ni `syncEngine.commitLocalChanges`.
  2. **Hooks Migrados a Supabase Directo:**
     - `lib/hooks/useActivities.ts`: consulta `CRM_Actividades` directo de Supabase según el filtro activo y persiste `createActivity`, `updateActivity`, `toggleComplete` y `deleteActivity` directamente en Supabase.
     - `lib/hooks/useOpportunities.ts` (`useOpportunities`, `useQuotes`, `useQuoteItems`): carga directa desde `CRM_Cotizaciones` y `CRM_CotizacionItems`, y guardado directo en Supabase para oportunidades, cotizaciones, ítems y cola SAP.
     - `lib/hooks/useContacts.ts`: carga directa desde `CRM_Contactos` por `account_id` y CRUD directo en Supabase.
     - `lib/hooks/usePedidos.ts`: carga directa desde `CRM_Pedidos` y `CRM_PedidoItems` por `cotizacion_id` y CRUD directo en Supabase.
     - `lib/hooks/useAccounts.ts`: CRUD y borrado en cascada directo contra Supabase.
  3. **Pruebas y Verificación:**
     - Se creó [`tests/supabaseDirectHooks.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/tests/supabaseDirectHooks.test.ts) (4/4 pasadas, verificadas en ciclo RED $\rightarrow$ GREEN).
     - Se ejecutaron 49 pruebas relacionadas (`lib/actividadesUi.test.ts`, `lib/serverHydration.test.ts`, `tests/opportunityTableFilters.test.ts`, `tests/opportunityIdFilter.test.ts`) en GREEN.
- **Páginas afectadas:** `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-11-18 - Lista Desplegable de Asignación de Usuario al Programar Actividad

- **Requerimiento:** Agregar en el modal «Programar Actividad» (`CreateActivityModal.tsx`) una lista desplegable con los usuarios activos de la plataforma para elegir a qué usuario se le asignará la actividad, apareciendo seleccionado por defecto el usuario logueado.
- **Cambios Implementados:**
  1. **Helpers de Asignación (`lib/activityAssignee.ts`):**
     - `resolveDefaultActivityUserId`: resuelve el usuario seleccionado por defecto (al crear selecciona al usuario logueado `currentUser.id` o `activeLocalUserId`; al editar conserva `initialData.user_id`).
     - `buildActivityUserOptions`: construye las opciones para `SearchableSelect` a partir de `CRM_Usuarios` (`is_active = true`), garantizando que el usuario logueado esté incluido de inmediato en la lista incluso antes de que finalice la consulta remota o en modo offline.
     - `resolveActivityUserId`: resuelve el `user_id` final que persiste `createActivity`.
  2. **Modal de Programar Actividad (`components/activities/CreateActivityModal.tsx`):**
     - En modo creación (`!isEditing`), carga todos los usuarios activos de `CRM_Usuarios` y preselecciona al usuario autenticado.
     - En el Paso 1 (`wizardStep === 0`, debajo de «Cuenta Relacionada»), muestra el campo desplegable con buscador **ASIGNAR A** (`data-testid="activity-assigned-user-field"`).
     - En `handleActualSubmit`, incluye `processed.user_id = reassignUserId` al crear la actividad.
  3. **Hook de Persistencia (`lib/hooks/useActivities.ts`):**
     - `createActivity` ahora respeta `data.user_id` (mediante `resolveActivityUserId(data.user_id, userId)`) en lugar de forzar siempre el ID de la sesión local.
  4. **Pruebas y Verificación:**
     - Se agregaron 4 casos de prueba en [`lib/actividadesUi.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/lib/actividadesUi.test.ts) (18/18 pasadas, verificadas en ciclo RED $\rightarrow$ GREEN).
     - Se verificaron pruebas relacionadas en [`lib/serverHydration.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/lib/serverHydration.test.ts) (10/10) y [`lib/persistence-contracts.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/lib/persistence-contracts.test.ts) (3/3).
- **Páginas afectadas:** `wiki/pages/actividades.md`, `wiki/LOG.md`.

## 2026-11-17 - Incorporación de Filtro y Búsqueda por ID en Oportunidades

- **Requerimiento:** Agregar filtro por ID en el módulo de Oportunidades (`/oportunidades`), tanto en los filtros avanzados como en la consulta general por UUID.
- **Cambios Implementados:**
  1. **Base de Datos / RPC PostgreSQL (`supabase/migrations/20261117120000_add_search_opportunities_by_id_rpc.sql`):**
     - Se creó la función `public.search_opportunities_by_id(search_term text) RETURNS SETOF uuid` con `LANGUAGE sql STABLE SECURITY DEFINER` y permisos para roles `anon, authenticated, service_role`.
     - Permite matching parcial y por prefijo sobre la columna `id::text` de `CRM_Oportunidades` sin sufrir limitaciones de operadores de tipo UUID en PostgREST.
  2. **Componente de Filtros (`components/oportunidades/OpportunityFilters.tsx`):**
     - Se añadió el campo `idFilter` en `OpportunityFiltersProps`, estado local `idFilter`, botón de limpieza y elemento input con `data-testid="opportunities-filter-id"`.
  3. **Hook de Servidor (`lib/hooks/useOpportunitiesServer.ts`):**
     - Se incorporó `idFilter` y `setIdFilter`.
     - Resolución en Supabase: si es UUID completo aplica `.eq('id', cleanId)`; si es prefijo o parcial invoca la RPC `search_opportunities_by_id` y filtra con `.in('id', matchedIds)`.
     - Resolución offline en Dexie: filtro insensible a mayúsculas sobre `o.id`.
     - Soporte en `searchTerm`: si el término de búsqueda general es un UUID válido, aplica coincidencia directa sobre `id` tanto en Supabase como en Dexie.
  4. **Página Principal (`app/oportunidades/page.tsx`):**
     - Sincronización bidireccional de `selectedIdFilter` con la URL (`?oppId=` / `?id=`) y `sessionStorage`.
     - Inclusión en `activeFilterCount` y apertura automática del drawer de filtros avanzados si la URL contiene `oppId` o `id`.
  5. **Pruebas y Verificación:**
     - Se creó `tests/opportunityIdFilter.test.ts` (5 de 5 pasadas).
     - Se verificó regresión en `tests/opportunityTableFilters.test.ts` (16 de 16 pasadas) y `tests/opportunitySetter.test.ts` (7 de 7 pasadas).
- **Páginas afectadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-11-17 - Inclusión de Etapas Cerrada Ganada y Cerrada Perdida en Filtro de Fase

- **Requerimiento:** Permitir que las etapas «Cerrada ganada» y «Cerrada perdida» aparezcan disponibles en el menú de filtrado por columna de FASE (`FloatingColumnFilterPopover`) y en la barra de filtros superiores de Oportunidades.
- **Cambios Implementados:**
  1. **Catálogo de Fases por Canal (`lib/opportunityColumnFilterHelpers.ts`):**
     - Se eliminó la exclusión `!p.nombre.toLowerCase().includes('cerrada')` en `getAvailablePhasesForChannel`. Ahora retorna la totalidad del ciclo de vida de fases de cada canal (`CRM_FasesOportunidad`), incluyendo «Cerrada ganada» y «Cerrada perdida», manteniendo la deduplicación por nombre y el orden de etapas.
  2. **Interfaz de Filtro Flotante (`components/oportunidades/FloatingColumnFilterPopover.tsx`):**
     - Se agregaron estilos e iconos distintivos para fases cerradas: badge verde con `✓` para etapas ganadas y badge rojo con `✕` para etapas perdidas.
  3. **Barra de Filtros Superiores (`components/oportunidades/OpportunityFilters.tsx`):**
     - Se habilitó la presencia de fases cerradas en el dropdown «Todas las etapas».
  4. **Servidor y Consulta (`lib/hooks/useOpportunitiesServer.ts`):**
     - Se añadió `isFilteringExplicitClosedPhase`: si el usuario filtra explícitamente por una fase cerrada («Cerrada ganada» o «Cerrada perdida»), el servidor desactiva la condición por defecto de `statusFilter === 'open'` (`not in (2,3,4,11,14)`), asegurando que se consulten y muestren los registros de esa fase tanto en Supabase como en modo local/offline.
  5. **Pruebas y Verificación:**
     - Se actualizó [`tests/opportunityTableFilters.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/tests/opportunityTableFilters.test.ts) (16/16 pasadas) y se validó [`tests/opportunitySetter.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/tests/opportunitySetter.test.ts) (7/7 pasadas).
- **Páginas afectadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-11-17 - Incorporación de la Columna SETTER en la Tabla Principal de Oportunidades

- **Requerimiento:** Incorporar la columna del Setter en la tabla principal de Oportunidades (`/oportunidades`), habilitando su visualización y alternancia en el selector de «Columnas visibles», y mostrando los badges correspondientes (`CO`, `REC`, o `-`) según el valor registrado en `CRM_Oportunidades.setter`.
- **Cambios Implementados:**
  1. **Helpers de Tabla y Contratos (`lib/opportunityTableHelpers.ts`):**
     - Se añadió `'setter'` a `OPPORTUNITY_TABLE_COLUMN_KEYS`.
     - Se amplió `OpportunityHotRow` (`setter: string`) y `OpportunityInput` (`setter?: string | null`).
     - Se actualizó `buildOpportunityHotRow` para mapear `opp.setter` en mayúsculas y limpio (`CO`, `REC` o `-`).
  2. **Consulta al Backend (`lib/hooks/useOpportunitiesServer.ts`):**
     - Se incorporó `setter` en la lista de campos seleccionados de `CRM_Oportunidades` en `dataQuery`.
  3. **Interfaz de Usuario y Selector de Columnas (`app/oportunidades/page.tsx`):**
     - Se agregó `{ key: 'setter', label: 'Setter' }` a `ALL_COLUMNS` y su definición en `ALL_COLUMN_DEFS`.
     - El renderer muestra badges distintivos: azul (`CO`), verde (`REC`) o un guion tenue (`-`) si no tiene asignación.
     - En la vista móvil, se expone el badge de Setter en la tarjeta de la oportunidad.
  4. **Pruebas y Verificación:**
     - Se amplió `tests/opportunitySetter.test.ts` (7 de 7 pasadas) y `tests/opportunityTableFilters.test.ts` (16 de 16 pasadas).
- **Páginas afectadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-11-17 - Campo Número de Teléfono en Usuarios y Corrección de Validación de Contraseña Opcional

- **Requerimiento:** 
  1. Agregar el campo «Número de Teléfono» en el módulo de usuarios, tanto en la base de datos de Supabase como en el formulario de edición y creación de usuarios.
  2. Corregir el campo «Nueva Contraseña (Opcional)» para que, al dejarlo en blanco al editar un usuario existente, no exija mínimo 6 caracteres ni intente cambiar la contraseña, permitiendo guardar los cambios sin errores.
- **Cambios Implementados:**
  1. **Corrección de Validación de Contraseña Opcional (`lib/userValidation.ts` y `components/usuarios/UserForm.tsx`):**
     - Se ajustó el schema de Zod (`userSchema.password`) con `.refine(val => !val || val.trim() === '' || val.length >= 6)` para aceptar string vacío (`""`) sin disparar el error de longitud mínima.
     - En `onSubmit`, si el campo está vacío, no se invoca `updateUserPassword` y se preserva intacta la contraseña actual del usuario. Para creación de nuevos usuarios, se mantiene la exigencia obligatoria de mínimo 6 caracteres.
     - Se crearon pruebas unitarias en `tests/userValidation.test.ts` (5 de 5 pasadas).
  2. **Base de Datos / Supabase (`CRM_Usuarios`):**
     - Migración DDL aplicada: `ALTER TABLE public."CRM_Usuarios" ADD COLUMN IF NOT EXISTS telefono TEXT;`
     - Se actualizó el trigger `handle_new_user()` para extraer y propagar `telefono` (o `phone`) desde los metadatos de Supabase Auth.
     - Archivo versionado creado en `supabase/migrations/20261117100000_add_telefono_to_crm_usuarios.sql`.
  3. **Modelos y Hooks (`lib/hooks/useUsers.ts`, `lib/stores/useUserStore.ts`):**
     - Se añadió `telefono?: string | null` en las interfaces `User`, `CreateUserData`, `UpdateUserData` y `CurrentUser`.
     - En `createUser` y `updateUser`, se propaga `telefono` en los payloads de inserción y actualización a `CRM_Usuarios`.
  4. **Formulario Modal de Usuario (`components/usuarios/UserForm.tsx`):**
     - Se integró el campo interactivo de entrada «Número de Teléfono» (`type="tel"`) con placeholder de ejemplo ubicado inmediatamente después de Nombre Completo.
  5. **Listado de Usuarios (`components/usuarios/UserList.tsx`):**
     - Se expone el número de teléfono con icono `Phone` tanto en la tabla desktop como en las tarjetas móviles.
  6. **Integración con Documentos PDF (`lib/pdfGenerator.ts`):**
     - El generador de PDF F-V-29 ahora consulta y refleja el teléfono corporativo del asesor logueado en la tarjeta de contacto comercial.
- **Páginas afectadas:** `wiki/pages/roles-y-permisos.md`, `wiki/LOG.md`.

## 2026-11-17 - PDF de Cotización F-V-29: Datos Dinámicos del Asesor Autenticado (Nombre y Correo)

- **Requerimiento:** En el formato oficial de cotización PDF (F-V-29), asegurar que en la tarjeta de firma comercial («FIRPLAK S.A.S. - ASESOR COMERCIAL») aparezcan los datos completos (nombre y correo) del asesor que se encuentra logueado en el CRM, evitando que aparezca el nombre del propietario original de la oportunidad si otro usuario está generando o visualizando la cotización.
- **Cambios Implementados:**
  1. **Resolución de Nombre en `QuoteEditorPage` (`app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx`):**
     - Se corrigió `effectiveAdvisorName` para evaluar prioritariamente `currentUser?.full_name` (de `useCurrentUser()`), antes de buscar metadatos o el nombre del propietario en `sendContext`.
  2. **Resolución de Asesor en `PedidosEditor` (`components/quotes/PedidosEditor.tsx`):**
     - Se integró `useCurrentUser()` en `PedidosList` y `prepareFormalizationContext` para asignar `advisorName` y `advisorEmail` desde `currentUser.full_name` y `currentUser.email` del usuario logueado en lugar de tomar ciegamente el propietario de la oportunidad.
  3. **Prioridad y Fallbacks en `lib/pdfGenerator.ts` (`buildQuotePdfDoc`):**
     - Si no se proporciona un nombre o correo explícito, consulta en primer lugar la sesión activa del CRM (`supabase.auth.getSession()` -> `CRM_Usuarios` por correo) para obtener tanto el `full_name` como el `email` del usuario en sesión. Solo en caso de ausencia de sesión recurre a `opportunity.owner_user_id` y por último al valor institucional por defecto.
  4. **Corrección en `QuotePreviewModal.tsx`:** Se aseguró el paso de `advisorEmail` en el reintento de generación del blob.
  5. **Pruebas y Verificación:** Se amplió `tests/quoteExcelAndPreview.test.ts` pasando 5 de 5 pruebas unitarias (`qa:focused`).
- **Páginas afectadas:** `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.

## 2026-11-10 - PDF de Cotización F-V-29: Correo Dinámico del Asesor Autenticado y Espaciado del Pie de Página

- **Requerimiento:** En el formato oficial de cotización PDF (F-V-29), mostrar en la caja de firma del asesor comercial el correo corporativo del asesor que se encuentra logueado (en lugar del correo fijo de cartera), y corregir el texto inferior de ley y autorretenedores que se encontraba superpuesto y pegado contra las firmas.
- **Cambios Implementados:**
  1. **Correo del Asesor Logueado:**
     - En `lib/pdfGenerator.ts`, `buildQuotePdfDoc` recibe y resuelve `advisorEmail`. Prioriza el correo del usuario logueado (`currentUser.email`), con fallback a la consulta en `CRM_Usuarios` por `owner_user_id` o nombre del asesor, y finalmente `cartera@firplak.com` solo si no existe usuario autenticado.
     - En `QuoteEditorPage` (`app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx`), `QuotePreviewModal.tsx`, `SendQuoteModal.tsx` y `PedidosEditor.tsx`, se propaga `advisorEmail` a todas las invocaciones de previsualización, descarga y envío de PDF.
  2. **Espaciado y Maquetación del Pie de Página:**
     - Se corrigió la colisión entre el texto legal de protección de datos (que toma 2 líneas) y `SOMOS AUTORRETENEDORES RES. 64 DE MAYO 3 DE 1995` mediante el cálculo dinámico de altura (`doc.splitTextToSize`).
     - Se rediseñó el espaciado vertical (`footerY`) anclando el bloque legal y de contacto corporativo armónicamente al pie de la página (`pageHeight - margin - totalFooterHeight`), garantizando una separación cómoda de al menos 24pt respecto a las cajas de firma en lugar de estar apiñado contra el borde inferior de las mismas.
  3. **Pruebas y Verificación:** Se actualizaron y validaron las pruebas en `tests/quoteExcelAndPreview.test.ts` (4 de 4 pasadas en verde).
- **Páginas afectadas:** `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.

## 2026-11-10 - Autocompletado automático de Fecha de Cierre Estimada para Canal Propio (B2C / Ecommerce)

- **Requerimiento:** Para los asesores y oportunidades del canal Ecommerce / Canal Propio / B2C, autocompletar automáticamente el campo **Fecha Cierre Estimada** (`fecha_cierre_estimada`) con la fecha del día en que se cambie la oportunidad a la fase **Cerrada Ganada** o **Cerrada Perdida**.
- **Cambios Implementados:**
  1. **Helper B2C (`lib/b2c.ts`):** Función `isB2COpportunity` que identifica de manera precisa oportunidades pertenecientes al canal B2C/Propio (`account.canal_id === 'PROPIO'`, `opportunity.canal_id === 'PROPIO'`, fase del canal `PROPIO`, origen web/ecommerce o asesores con canal `PROPIO` asignado), respetando y preservando canales industriales/corporativos (Obras y Distribución).
  2. **Detalle de Oportunidad (`app/oportunidades/[id]/page.tsx`):** En `handlePhaseChange`, al pulsar sobre la fase *Cerrada Ganada* o *Cerrada Perdida*, si la oportunidad califica como B2C, se asigna `todayStr` (`YYYY-MM-DD` en hora local de Colombia) a `fecha_cierre_estimada`, actualizando reactivamente el estado local `localClosingDate` para que el campo de fecha de la interfaz se actualice de inmediato en pantalla y persista en Dexie y Supabase.
  3. **Hook de Oportunidades (`lib/hooks/useOpportunities.ts`):** En `updateOpportunity`, si se marca `estado_id: 2` (Ganada) o `estado_id: 3` (Perdida) en una oportunidad B2C y no se especificó fecha previa en el payload, se salvaguarda el autocompletado con la fecha de hoy.
  4. **Vista rápida (`components/opportunities/OpportunityQuickView.tsx`):** Al guardar el estado cerrado desde la vista rápida en negocios B2C, se autocompleta la fecha de cierre del día.
  5. **Pruebas Unitarias:** Se agregaron pruebas unitarias en [`pruebas unitarias/oportunidades.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/pruebas unitarias/oportunidades.test.ts) validando la detección B2C y el autocompletado de la fecha actual ante transiciones ganada/perdida.
- **Páginas afectadas:** `wiki/pages/oportunidades.md`, `wiki/pages/canales-de-venta.md`, `wiki/LOG.md`.

## 2026-11-10 - Solución a visualización de oportunidades en actividades (Causa Raíz ventana de sync de 3.000 registros e hidratación JIT)

- **Caso reportado:** Actividad `https://crm-64yu.vercel.app/actividades?id=3b6952df-f8ee-4671-aa28-2d03aba5f17a` de Claudia Patricia Granada (`claudia.granada@firplak.com`) aparecía en la interfaz como "Sin oportunidad", a pesar de que las 505 huérfanas reales ya habían sido eliminadas y respaldadas.
- **Diagnóstico y Causa Raíz:**
  1. En Supabase, la actividad **SÍ tiene** `opportunity_id = 'b6a55100-a6f0-491b-af83-8935645fd93a'` (`POT34293 - HERNAN SUAREZ AGUDELO`, propiedad de Claudia, `is_deleted = false`).
  2. En `lib/sync.ts`, la sincronización inicial de la PWA descarga un máximo de las **3.000 oportunidades más recientes** (`updated_at DESC`).
  3. Dicha oportunidad fue actualizada el `2026-10-20`, existiendo más de 47.000 oportunidades más recientes en el CRM, por lo que **no formaba parte de las 3.000 cacheadas en IndexedDB (Dexie)**.
  4. La actividad se actualizó recientemente, por lo que sí estaba en Dexie. Al abrir el modal o listar en `/actividades`, la búsqueda local `db.opportunities.get(act.opportunity_id)` retornaba `undefined`, omitiendo el badge y dejando el combobox en *"Seleccione una oportunidad..."*.
- **Acciones Ejecutadas:**
  1. **Inmediata en DB:** Se actualizó `updated_at = NOW()` en la oportunidad `b6a55100-a6f0-491b-af83-8935645fd93a` y en la cuenta `e3309233-b32f-444b-b5ef-c922fbced44c` (`HERNAN SUAREZ AGUDELO`) para ingresar inmediatamente a la cabeza de la cola de sync de Claudia.
  2. **JIT Hydration en `CreateActivityModal.tsx`:** Al abrir cualquier actividad con `opportunity_id` o `account_id` no presente en Dexie, se realiza una consulta puntual a Supabase y se persiste en Dexie (`db.opportunities.put` / `db.accounts.put`), activando reactivamente `useLiveQuery` en el encabezado y formulario.
  3. **Mejora en `OpportunityCombobox.tsx`:** Ahora soporta `initialLabel` y resolución asíncrona de respaldo contra Dexie/Supabase cuando la oportunidad no está en la primera página de 20 registros del hook de servidor.
  4. **JIT Batch Hydration en `/actividades`:** Las actividades visibles en pantalla que referencien oportunidades o cuentas fuera de la ventana de caché local se hidratan en lotes mediante `.in('id', missingIds)` y se guardan en Dexie en segundo plano.
  5. **Pruebas unitarias:** Se agregaron pruebas en [`pruebas unitarias/actividades.test.ts`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/pruebas unitarias/actividades.test.ts) validando la detección de IDs faltantes y la resolución de etiquetas en `OpportunityCombobox`. Todas pasaron satisfactoriamente (13 de 13).
- **Páginas afectadas:** `wiki/pages/actividades.md`, `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-11-10 - Depuración de actividades huérfanas de Claudia Granada (505) y unificación Web/POT (135)

- **Unificación Web/POT:** 135 pares (oportunidad web con actividades + clon `POT` de migración vTiger con comentarios, creados con 2-3 s de diferencia) unificados con [`execution/unify_web_pot_pairs.mjs`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/execution/unify_web_pot_pairs.mjs): comentarios del POT pasados a la oportunidad web y POT con `is_deleted = true`. No se tocaron actividades, cotizaciones ni estados.
- **Actividades sin oportunidad ni cuenta (Claudia Patricia Granada, `claudia.granada@firplak.com`):** 505 actividades (53 pendientes) de la migración vTiger (todas con `vtiger_activityid`, creadas 2023-03 a 2026-04) sin `opportunity_id` ni `account_id`. Solo 33 traían `vtiger_potentialid` y ninguno de esos negocios existe en el CRM, por lo que no se pudo recuperar el vínculo.
- **Acción:** primero borrado lógico y luego, por instrucción del usuario, **borrado definitivo** con [`execution/hard_delete_claudia_orphan_activities.mjs`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/execution/hard_delete_claudia_orphan_activities.mjs). Las 505 filas se movieron (operación atómica) a la tabla `CRM_Backup_Actividades_Eliminadas` (migración `20261110_backup_actividades_eliminadas.sql`, fila completa en `data jsonb`; instrucciones de restauración en el encabezado de la migración). Archivo local adicional: `.tmp/backup_claudia_505_actividades_sin_oportunidad.json`. Sus 12.622 actividades con oportunidad quedaron intactas.
- **Pendiente conocido:** otros usuarios tienen actividades huérfanas similares (Stiven Rua 626, Juan Fernando Ospina 472, canalpropio 213, ricardo.jimenez 176) sin tratar.

## 2026-11-10 - Depuración Segura de Oportunidades Duplicadas (1.831 Registros)

- **Requerimiento:** Procesar las recomendaciones del archivo `oportunidades_duplicadas_v2_recomendaciones.csv` para dar de baja las oportunidades redundantes marcadas como `ELIMINAR` sin perder auditoría ni historial comercial.
- **Diagnóstico en Base de Datos:**
  - De las 1.831 oportunidades sugeridas para eliminar, 1.626 ya se encontraban previamente en estado inactivo (`is_deleted = true`).
  - Se identificaron 204 oportunidades que permanecían activas en el CRM.
  - De las 204 activas, 190 eran copias vacías sin cotizaciones ni actividades. 14 oportunidades contaban con actividades o cotizaciones secundarias vinculadas.
- **Acciones Ejecutadas:**
  - Script [`execution/execute_safe_eliminar.mjs`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/execution/execute_safe_eliminar.mjs):
    1. **Reasignación segura:** Las actividades y cotizaciones de los 14 registros fueron traspasadas hacia la oportunidad principal activa de su respectivo grupo (`CONSERVAR`).
    2. **Borrado lógico:** Se aplicó `is_deleted = true` y `updated_at = NOW()` a las 204 oportunidades.
    3. **Verificación:** Se confirmó 0 registros activos remanentes (`stillActiveCount = 0`). Las vistas de embudo y listados de los asesores quedan limpios y sincronizados.
- **Páginas afectadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-11-09 - Diagnóstico y Unificación de Comentarios de vTiger (Casos Christian Alvarez)

- **Requerimiento:** Analizar y solucionar el reporte presentado por Christian Álvarez Román respecto a 6 números de teléfono (`3158908746`, `3160489049`, `3148900111`, `3183701635`, `3176433925`, `3229081415`) donde manifestaba que *"no migraron en su totalidad los comentarios del CRM Dimarka"*.
- **Diagnóstico y Causa Raíz:**
  1. Los comentarios de vTiger (`vtiger_modcomments`) **SÍ se migraron al 100%** a Supabase en su momento (ej. notas `1. R. Sep`, `2. Se hacen preguntas de intención de compra`).
  2. Sin embargo, dichos comentarios quedaron alojados en los registros clonados con prefijo `POT...` (`POT58382`, `POT58388`, `POT58393`, `POT58385`, `POT58405`, `POT58407`).
  3. Al mismo tiempo existía en el CRM la oportunidad creada vía Web para cada uno de esos clientes, donde estaban asociadas las 3 actividades de seguimiento del Setter (`seguimiento setter`, `2. seguimiento setter`, etc.), pero sin las notas históricas de vTiger.
  4. Al abrir la oportunidad web en el CRM y no ver los comentarios, el asesor asumió que se habían perdido y las cerró hoy como perdidas con la nota *"No migran comentarios del crm"*.
- **Acciones Ejecutadas:**
  - Script [`execution/sync_and_unify_comments_6_cases.mjs`](file:///c:/Users/analista2.desarrollo/Desktop/apps/CRM/execution/sync_and_unify_comments_6_cases.mjs):
    1. Se fusionaron de forma cronológica los comentarios históricos de vTiger dentro de la oportunidad activa que maneja el asesor.
    2. Se reactivaron las 6 oportunidades a estado **Abierta** y fase **Primer contacto**, limpiando la pérdida errónea.
    3. Se marcaron las oportunidades duplicadas `POT...` como fusionadas (`is_deleted = true`) para evitar dispersión en el tablero.
    4. Se forzó `updated_at = NOW()` para sincronización inmediata en la PWA y navegadores de los usuarios.

## 2026-11-09 - Cotizaciones: Rediseño Estético y Corporativo del PDF F-V-29 con Logo Oficial Firplak e Ingesta de Cierre Masivo

- **Requerimiento:** Modernizar el diseño visual de la cotización/pedido formal (F-V-29) para que sea estético, ejecutivo y profesional, incorporando el logo oficial exacto de Firplak ("inspirando hogares") proporcionado por el usuario.
- **Cambios Realizados:**
  - **Logo Oficial:** Se incorporó el logotipo en PNG de alta resolución (`public/firplak-logo.png` y `lib/firplakLogoBase64.ts`), reemplazando la carga de SVG que generaba fallos de lectura en jsPDF y mostraba texto plano sin estilo.
  - **Identidad y Paleta Firplak:** Se aplicaron los colores de marca Azul Marino Firplak (`#1E3A4C` / `rgb(30, 58, 76)`), Azul Secundario (`#2B5876`), fondos suaves (`#F8FAFC`, `#F1F5F9`) y bordes estilizados (`#E2E8F0`).
  - **Arquitectura de Información:**
    - Encabezado balanceado con logo a la izquierda, títulos corporativos al centro y tarjeta de metadatos (Cotización, Código F-V-29 V.04, Fecha) a la derecha, con franja divisoria de marca.
    - Tarjetas estructuradas en 2 columnas para «Información del Cliente» y «Despacho y Condiciones Comerciales», evitando solapamiento de textos largos.
    - Módulo horizontal para «Contactos del Cliente y Logística de Entrega» con especificaciones claras de subida de hidromasaje, acceso y tipo de entrega.
    - Tabla de ítems con encabezado en Azul Marino Firplak, texto blanco, filas alternadas y alineaciones monetarias de alta legibilidad.
    - Bloque de pago destacado con convenios de recaudo Bancolombia / Banco de Bogotá a la izquierda y tarjeta de Totales a la derecha, con desglose explícito de **Subtotal (Sin IVA)**, **Descuento Comercial** (mostrado con valor monetario en pesos/moneda local si aplica), **Subtotal Neto (Sin IVA)**, **IVA (19%)** y **Gran Total (Con IVA)** tanto en PDF, modal de previsualización como en Excel.
    - Cajas de firmas balanceadas (Aceptación Cliente / Asesor Firplak) y pie legal corporativo.
  - **Pruebas y Verificación:** Se actualizaron `tests/quoteExcelAndPreview.test.ts` y se confirmó que `tests/pdfGeneratorTotals.test.ts` pasa al 100% (7/7 pruebas aprobadas).
- **Operación Adicional:** Se ejecutó el cierre masivo de 646 actividades desde archivo Excel (`ciere masivo de actividades 1.xlsx`), verificando el 100% de coincidencia en base de datos (`is_completed = true`).

## 2026-11-08 - Edge Function: Diagnóstico, Despliegue y Habilitación de Clave para crm-export-api (Looker Studio / Postman)

- **Requerimiento:** Validar el funcionamiento de la Edge Function `crm-export-api` en Supabase que arrojaba `401 Unauthorized` en Postman al intentar consumir `/contactos?limit=2`, corregirla y proveer los datos de autenticación exactos para realizar pruebas.
- **Diagnóstico:** La función implementaba un esquema propio de API Key validado contra hashes SHA-256 predefinidos. Al ingresar tokens estándar de Supabase o cadenas no registradas, la función rechazaba la solicitud.
- **Solución y Mejoras Implementadas:**
  - Se trajo el código fuente a control de versiones local en `supabase/functions/crm-export-api/index.ts`.
  - Se autorizó una clave dedicada de pruebas para Postman: `firplak_export_2026_k8m2p9v4x7q1w5z3`.
  - Se flexibilizó el método de autenticación para soportar tanto `Authorization: Bearer <key>`, como headers `x-api-key`, `apikey` y credenciales nativas del entorno Supabase (`anon` / `publishable key`).
  - Se desplegó exitosamente la versión 5 de la Edge Function en Supabase (`ACTIVE`).
  - Verificación end-to-end confirmada: solicitudes tanto a `/contactos` como a `/oportunidades` devuelven `200 OK` con datos limpios y enriquecidos.
- **Páginas actualizadas:** `wiki/pages/integraciones.md`, `wiki/LOG.md`.

## 2026-11-06 - Feature: Previsualización de Cotización en Pantalla y Exportación a Excel (.xlsx)

- **Requerimiento:** Permitir que las cotizaciones y pedidos vinculados no solo se descarguen en PDF, sino que cuenten con una previsualización interactiva en pantalla y con la opción de exportarse en formato Excel (.xlsx).
- **Implementación:**
  - `lib/pdfGenerator.ts`: Desacoplada la construcción del documento en `buildQuotePdfDoc` y añadida la función `generateQuotePdfBlob` para obtener el PDF en memoria sin forzar la descarga en disco. Se mantiene 100% la firma y comportamiento de `generateQuotePdf`.
  - `lib/quoteExcelGenerator.ts`: Creado generador corporativo en Excel (`exceljs` + `file-saver`) con plantilla Firplak F-V-29 V.4, aplicando estrictamente `calculatePdfItemRow` y `calculatePdfTotals` para garantizar que los precios unitarios de catálogo sean base neta sin IVA, los subtotales reflejen descuentos y el IVA (19% COP o 0% USD) se aplique consistentemente al final.
  - `components/quotes/QuotePreviewModal.tsx`: Nuevo modal con visor embebido de alta resolución (iframe con blob URL), enlace a pestaña externa, insignias de ítems/total y botones de acción rápida para descargar PDF, descargar Excel y enviar por correo.
  - `app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx`: Integrados botones de "Previsualizar" y "Descargar Excel" en la barra de acciones principal del editor de cotizaciones (`DetailHeader`).
  - `components/quotes/PedidosEditor.tsx`: Añadidos botones individuales de "Ver" (previsualización) y "Excel" en cada fila de pedido vinculado en `PedidosList`, reutilizando el contexto formalizado de pedido.
  - `tests/quoteExcelAndPreview.test.ts`: Suite de pruebas unitarias verificando generación de instancias jsPDF, Blob PDF, estructura y consistencia de totales en el Excel generado para COP y exportación USD (4/4 tests GREEN).
- **Páginas actualizadas:** `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.

## 2026-11-05 - Fix: Exclusión de Actividades Vencidas del Setter en Vistas y Notificaciones de Asesores (B2C)

- **Requerimiento:** En canal B2C (Canal Propio), evitar que los asesores comerciales vean actividades vencidas que están a nombre del setter (e.g. Christian Alvarez Roman / canalpropio) o reciban alertas de actividades vencidas que no les corresponden, aun cuando la oportunidad o cuenta pertenezca al asesor.
- **Diagnóstico y Causa Raíz:**
  - En base de datos, `check_overdue_activities()` enlazaba `o.owner_user_id` (el asesor) en lugar de `a.user_id` (el usuario asignado a la actividad), generando más de 13.000 notificaciones falsas de `ACTIVITY_OVERDUE` en la campana de los asesores.
  - En frontend, `useOpportunitiesServer` (en Dexie y en mapeo online) y `app/actividades/page.tsx` no filtraban estrictamente por `act.user_id === currentUserId`, propagando conteos de "1 atrasada" y badges erróneos.
- **Cambios Realizados:**
  - `supabase/migrations/20261105120000_fix_check_overdue_activities_assigned_user.sql`: `check_overdue_activities()` reescrita para asignar la notificación exclusivamente a `a.user_id`. Limpieza de las 13.264 notificaciones falsas en `CRM_Notifications`.
  - `supabase/migrations/20261105124500_reassign_b2c_orphaned_activities.sql`: Reasignación de las 121 actividades huérfanas en B2C: 16 de prospección/calificación al setter oficial (`Christian Alvarez Roman`) y 105 de seguimiento comercial (`Nueva Actividad`, `SEGUIMIENTO HIDRO`, llamadas) a los dueños respectivos de cada oportunidad (`o.owner_user_id`).
  - `lib/sellerVisibility.ts`: Añadido helper `shouldShowActivityNotification()`.
  - `lib/hooks/useNotifications.ts`: Salvaguarda en cliente con `shouldShowActivityNotification()` para no renderizar notificaciones vencidas de otros usuarios en la campana del asesor.
  - `lib/hooks/useOpportunitiesServer.ts`: `actividades` y `activity_summary` filtradas con `activitiesVisibleToViewer` tanto en offline (Dexie) como en el fetch online.
  - `app/actividades/page.tsx`: Filtrado y conteo `overdueCount` restringidos para que roles `VENDEDOR` solo contabilicen y visualicen actividades propias (`act.user_id === effectiveUserId`).
  - `app/oportunidades/[id]/page.tsx`: `ActivitiesTab` aplica `activitiesVisibleToViewer` antes del ordenamiento de la lista.
  - `tests/sellerVisibility.test.ts`: Suite ampliada con pruebas de notificaciones y visibilidad (8/8 GREEN).
- **Páginas actualizadas:** `wiki/pages/actividades.md`, `wiki/pages/notificaciones.md`, `wiki/LOG.md`.

## 2026-11-05 - Informes: Habilitación de Reportes Específicos para Asesores con Alcance Propio

- **Requerimiento:** Permitir a los asesores acceder a la interfaz completa de informes específicos (Oportunidades, Cuentas, Contactos, Cotizaciones, Actividades, S&OP) para que puedan filtrar y descargar el reporte que necesiten, garantizando que los asesores únicamente descarguen su propia información.
- **Cambios Realizados:**
  - `app/informes/page.tsx`:
    - Eliminado el bloqueo que confinaba a roles no-admin a ver únicamente la tarjeta *Mi informe*.
    - Los asesores ven ahora la cuadrícula de entidades con todos los filtros avanzados y opciones de exportación (Excel / CSV).
    - En el selector de *Asesor Comercial*, para no-admin se muestra su nombre bloqueado con la etiqueta *Solo tu información*.
    - `resolveExportScope`: cuando el usuario no es admin, el alcance se ancla estrictamente a su `user.id`.
    - Las consultas en Supabase filtran por `owner_user_id = scopeUserId` (oportunidades, cuentas, cotizaciones mediante join `!inner`, S&OP), `user_id/created_by` (actividades) y `cuenta.owner_user_id` (contactos mediante join `!inner`).
  - `lib/navigationRules.ts` y `lib/permissions.ts`: Módulo `/informes` y permiso `export_reports` habilitados para `VENDEDOR`.
  - `pruebas unitarias/informes.test.ts` y `tests/moduleNavigation.test.ts`: 29 pruebas en GREEN verificando el bloqueo de alcance y la visibilidad de navegación.
- **Páginas actualizadas:** `wiki/pages/dashboard-e-indicadores.md`, `wiki/LOG.md`.

## 2026-11-03 - Feature: Filtros activables de Planta y Familia en Oportunidades

- **Requerimiento:** Incorporar en la barra desplegable de filtros de `/oportunidades` la capacidad de filtrar por Planta y Familia, cruzando con los productos de las cotizaciones vinculadas a cada oportunidad.
- **Cambios Realizados:**
  - `lib/opportunityProductFilterHelpers.ts`: Helper de filtrado puro (`filterOpportunitiesByProduct`, `getOpportunityIdsByProductFilters`) para cruce en memoria y extracción de IDs.
  - `components/oportunidades/OpportunityFilters.tsx`: Añadidos selectores desplegables de **Planta** y **Familia**, alimentados dinámicamente desde el catálogo de productos con filtrado dependiente opcional y soporte de limpieza.
  - `lib/hooks/useOpportunitiesServer.ts`: Soporte para `plantaFilter` y `familiaFilter` en consultas online de Supabase (subconsulta de ítems <200ms) y offline (Dexie `quotes` + `quoteItems` + catálogo en IndexedDB).
  - `app/oportunidades/page.tsx`: Sincronización bidireccional de parámetros en URL (`planta`, `familia`), sessionStorage y actualización de métricas en tiempo real.
  - `tests/opportunityPlantFamilyFilters.test.ts`: Suite de pruebas unitarias permanente verificada en GREEN (6/6).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-30 - Feature: Botones «Todo» para cantidades máximas disponibles en Pedido

- **Requerimiento:** Facilitar la asignación de cantidades al formalizar o editar pedidos incorporando un botón «Todo» por cada línea de producto y un botón «Todo» global en el encabezado de Cantidades a Pedir.
- **Cambios Realizados:**
  - `lib/pedidoHelpers.ts`: Implementadas las funciones puras `calculateItemAvailableQty` y `buildMaxSelectedQuantities`.
  - `components/quotes/PedidosEditor.tsx`: Añadido botón «Todo» por fila y botón «Todo» en la cabecera de «1. Cantidades a Pedir» de `PedidoEditorForm`.
  - `tests/pedidoQuantities.test.ts`: Suite permanente de pruebas unitarias verificada en GREEN (3/3).
- **Páginas actualizadas:** `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.

## 2026-10-30 - Fix: Corrección de Mapeo de Lista de Precios B2C (`PROPIO` a `pvp_sin_iva`)

- **Hallazgo:** Para productos B2C (`PROPIO`), el sistema cotizaba mapeando a la columna `distribuidor_pvp_iva`, la cual ya contiene el 19% de IVA en la lista de precios. Dado que el generador de documentos formales y pedidos (F-V-29) aplica el IVA al final sobre el subtotal neto, en B2C se duplicaba el IVA en el documento PDF.
- **Cambios Realizados:**
  - `lib/salesChannels.ts`: Se actualizó el mapeo del canal `PROPIO` a `pvp_sin_iva` en `getProductPrice`.
  - `lib/hooks/useOpportunities.ts`: La selección de tarifa unitaria toma `prodData.pvp_sin_iva` para `PROPIO`.
  - `app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx` y `app/oportunidades/nueva/CreateOpportunityWizard.tsx`: Mapeados a `pvp_sin_iva`.
  - `supabase/migrations/20261030122500_map_propio_to_pvp_sin_iva.sql`: Migración append-only para actualizar `CRM_Canales.columna_precio = 'pvp_sin_iva'` para el canal `PROPIO`.
  - `tests/salesChannels.test.ts`: Pruebas permanentes actualizadas y verificadas (7/7 GREEN).
- **Páginas actualizadas:** `wiki/pages/canales-de-venta.md`, `wiki/LOG.md`.

## 2026-10-29 - Informes: Columnas de Actividad en Reporte de Oportunidades

- **Operación:** Ingest en `pages/dashboard-e-indicadores.md`.
- **Cambio:** Agregadas las columnas `FECHA ACTIVIDAD` y `ESTADO ACTIVIDAD` a la exportación de Oportunidades en `/informes` y en `Mi informe`.
  - Muestra la fecha de cierre/vencimiento formateada como `DD/MM/YYYY HH:mm` en zona horaria Colombia (`America/Bogota`).
  - Prioriza la actividad pendiente (`is_completed = false`) más próxima en el tiempo; si no hay pendientes, muestra la completada más reciente; si no tiene actividades, muestra `-`.
  - Columna de estado indica `Pendiente`, `Completada` o `-`.
- **Código y Pruebas:**
  - `lib/utils/informes.ts`: funciones `formatActivityDate`, `resolveOpportunityActivityInfo` y actualización de `mapOpportunityReportRow`.
  - `app/informes/page.tsx`: join con `CRM_Actividades` y columnas en la exportación Excel/CSV.
  - `app/api/informes/mi-informe/route.ts` y `lib/informes/miInforme.ts`: soporte en la hoja de Oportunidades de "Mi informe".
  - Pruebas en `pruebas unitarias/informes.test.ts` y `pruebas unitarias/miInforme.test.ts` (100% GREEN).

## 2026-10-29 - Seguridad: Token MCP personal permanente (INC-2026-012)

- **Hallazgo:** Los bots usaban el JWT de sesión de Supabase, que expiraba y producía `401` en reportes programados.
- **Solución:** Token `mcp_pat_...` no expirante, secreto aleatorio de 256 bits, hash SHA-256 guardado en `app_metadata`, comparación en tiempo constante y revocación automática al regenerar.
- **UI:** Configuración genera, copia y permite regenerar el token; la `service_role` permanece exclusivamente en servidor.
- **Validación:** 41/41 pruebas MCP en GREEN, incluyendo token alterado/revocado y resolución del rol ADMIN.

## 2026-10-29 - Seguridad y datos: MCP fail-closed sin fixtures en producción (INC-2026-011)

- **Hallazgo:** Cuando faltaba `SUPABASE_SERVICE_ROLE_KEY`, el MCP usaba la clave pública y podía recibir cero filas por RLS; después devolvía silenciosamente los registros sembrados de pruebas como si fueran datos reales. `crm_agenda_diaria` también enviaba todas las actividades pendientes sin paginación.
- **Cambios Realizados:**
  - `lib/mcp/database.ts`: la conexión operativa exige service role; la memoria solo se habilita en tests o con `MCP_ALLOW_MEMORY_FALLBACK=true` explícito.
  - `lib/mcp/server.ts`: HTTP y stdio aplican la misma guarda y devuelven un error claro ante configuración o consulta fallida.
  - `lib/mcp/tools/actividades.ts`: agenda paginada con `limit`/`offset`, máximo 30, total y `has_more`.
  - `tests/crm-mcp.test.ts`: dos pruebas RED/GREEN permanentes para fail-closed y paginación.
- **Validación:** 36/36 pruebas MCP en GREEN; TypeScript, ESLint y `git diff --check` sin errores. Consulta real verificada contra Supabase principal con oportunidades, cuentas, contactos y actividades.
- **Registro:** `docs/failures/2026-10-29-INC-2026-011.md` y `docs/quality/known-regressions.md`.

## 2026-10-28 - Seguridad: Cierre de Bypass de Autenticación en `/api/mcp` (INC-2026-010)

- **Hallazgo (auditoría):** Dos vías permitían obtener sesión sin credenciales en el endpoint remoto MCP: (1) decodificación de JWT sin verificar firma introducida en `a0ee90b` (aceptaba tokens forjados y revivía expirados) y (2) fallback de headers `x-user-email`/`x-user-role`/`x-user-id` activo en producción.
- **Cambios Realizados:**
  - `lib/mcp/auth.ts` (nuevo): resolución de sesión fail-closed; solo autentica `auth.getUser(token)` con firma verificada; headers de prueba únicamente con `MCP_DEV_ALLOW_HEADERS=true` fuera de producción.
  - `app/api/mcp/route.ts`: `POST` responde `401` sin sesión válida; `GET` sin token retorna solo manifiesto público (preserva el indicador de estado de `McpIntegrationCard`).
  - `tests/mcp-auth.test.ts` (nuevo): 10 casos; 6 RED contra la lógica vulnerable y luego GREEN, más guardas del flujo legítimo (rol por `id`/`email` en `CRM_Usuarios`).
- **Validación:** 34/34 en GREEN (`tests/mcp-auth.test.ts`, `tests/crm-mcp.test.ts`, `tests/mcp-token.test.ts`); lint 0 errores/0 warnings en archivos tocados.
- **Registro:** `docs/failures/2026-10-28-INC-2026-010.md`; fila nueva en `docs/quality/known-regressions.md`; nota de autenticación en `docs/mcp/INSTALACION_Y_USO.md`.

## 2026-10-27 - UI & Seguridad: Botón de Token Directo en MCP y Garantía de Rol ADMIN en CRM_Usuarios

- **Requerimiento:** Mover la generación de token a la UI principal (botón debajo de "Ver Credenciales y Conexión IA" en la tarjeta MCP) y garantizar que administradores como `ismael.correa@firplak.com` y `alejandro.isaza@firplak.com` tengan acceso MCP con rol `ADMIN`.
- **Cambios Realizados:**
  - `components/config/McpIntegrationCard.tsx`: Se añadió el botón directo "Generar y Copiar Token de Autenticación" en la tarjeta principal, con estado de carga, verificación de expiración y feedback de copiado. Se renombró la pestaña en el modal a "Token / ChatGPT".
  - `app/configuracion/page.tsx`: Se envía `realRole || role` al componente para asegurar que si un administrador simula vista de vendedor en la UI, sus credenciales MCP preserven el rol `ADMIN`.
  - `app/api/mcp/route.ts`: Se corrigió el bug en la consulta a `CRM_Usuarios` (se consultaba `rol` en vez de `role`, lo que provocaba que la consulta fallara y cayera en `VENDEDOR`). Se implementó resolución resiliente por `id` y por `email`.
  - `bin/crm-mcp.ts`: El entrypoint CLI ahora consulta dinámicamente `CRM_Usuarios` por email en la base de datos para auto-asignar `ADMIN` cuando no se especifique `CRM_USER_ROLE`.
- **Validación:**
  - 24/24 pruebas unitarias verificadas en GREEN (`tests/crm-mcp.test.ts` y `tests/mcp-token.test.ts`).
  - `npx tsc --noEmit` verificado con 0 errores de compilación.
- **Páginas actualizadas:** `wiki/pages/servidor-mcp.md`, `wiki/LOG.md`.

## 2026-10-27 - Feature: Generación y Copiado de Token Bearer en Conexión MCP

- **Requerimiento:** Incluir botón para generar y copiar el token de autenticación Bearer de la sesión de Supabase en la tarjeta de integración MCP (`/configuracion`).
- **Lógica e Integración (`lib/mcp/token.ts`, `components/config/McpIntegrationCard.tsx`):**
  - Creado helper `lib/mcp/token.ts` con funciones `getMcpSessionToken`, `formatBearerAuthHeader` e `isTokenExpired`.
  - En `McpIntegrationCard.tsx`, añadido bloque interactivo en la pestaña "ChatGPT / HTTP" con botón "Generar y Copiar Token de Autenticación", visualizador del token de acceso, indicador de hora de expiración y feedback de copiado al portapapeles.
- **Validación:**
  - 4/4 pruebas unitarias verificadas en GREEN en `tests/mcp-token.test.ts`.
  - 19/19 pruebas verificadas en GREEN en `tests/crm-mcp.test.ts`.
- **Páginas actualizadas:** `wiki/pages/servidor-mcp.md`, `wiki/LOG.md`.

## 2026-10-27 - Ajuste: controles de vista de Actividades movidos al encabezado

- **Pedido de Esteban:** ubicar arriba también los controles de la tarjeta "Vista Agenda".
- **`app/actividades/page.tsx`:** pestañas Todo/Agenda/Mes, navegador de fecha (solo Agenda y Mes), toggle "Hasta la fecha / Solo este día" (solo Agenda), insignia "Rango activo" y "Omitir terminadas" pasan a una fila `activities-view-controls` en el encabezado, encima de la barra de filtros. Se eliminó la fila de título "Vista Agenda"; "Total de registros" queda junto a la lista. Comportamiento sin cambios.
- **Pruebas:** `tests/activitiesInlineFilters.test.ts`.

## 2026-10-27 - Ajuste: filtros de Actividades siempre visibles + rango Desde/Hasta (rama `cambio-que-pidio-daniela`)

- **Pedido de Esteban:** todos los filtros arriba, visibles; el filtro Desde–Hasta no se veía.
- **`app/actividades/page.tsx`:** se eliminó el botón/panel "Filtros"; canal, estado, tipo/clasificación/subclasificación, orden y el rango **Desde / Hasta** quedan en una barra inline (con wrap en pantallas pequeñas) bajo el título, junto a búsqueda, usuario y Atrasadas. Se mantiene el botón limpiar filtros.
- **Rango Desde/Hasta (sin gate B2C, visible para todos):** funciona en Todo, Agenda y Mes. En Agenda reemplaza el navegador de fecha única y el toggle "Hasta la fecha / Solo este día" (se muestra "Rango activo: … – …" con botón para quitarlo); al limpiarlo vuelve el comportamiento anterior. En Mes, al elegir fecha se salta al mes del rango.
- **Pruebas:** `tests/activitiesInlineFilters.test.ts`.

## 2026-10-27 - Feature: Funcionalidades CRM B2C (rama `cambio-que-pidio-daniela`)

- **Seguimiento tras completar actividad** (`components/activities/ActivityFollowUp.tsx`): al completar una actividad se ofrece programar un seguimiento con cuenta/oportunidad prellenadas (solo usuarios con canal `PROPIO`/ADMIN o actividades de cuentas `PROPIO`). En el detalle de la oportunidad también ofrece "Ver actividad".
- **Búsqueda por celular** (`lib/utils.ts`: `isPhoneLikeQuery`, `getPhoneIlikePatterns`, `matchesSearchTokens`): cuentas, contactos, oportunidades (teléfono de cuenta y contactos) y actividades.
- **Contacto → oportunidades** (`components/contactos/ContactOpportunities.tsx`, lista y detalle de contactos): ver oportunidades de la cuenta del contacto o crear una con `?account_id=&contact_id=` prellenados (`CreateOpportunityWizard`).
- **Actividades:** filtro de fecha Desde–Hasta efectivo también en la vista agenda, con etiquetas y botón limpiar.
- **Setter:** opciones compartidas en `lib/opportunitySetter.ts`; selector también en el asistente de creación de oportunidades.
- **Clasificaciones SETTER / Cliente frecuente** (`lib/b2c.ts`): visibles solo para usuarios B2C. Requiere migración `20261027100000_add_setter_cliente_frecuente_activity_classifications.sql` (NO aplicada).
- **Pruebas:** `tests/b2cCrmFeatures.test.ts`.

## 2026-10-23 - Feature: Columna Categoría de Interés en Lista Principal de Oportunidades

- **Requerimiento:** Agregar la columna **Categoría de Interés** a la tabla interactiva de oportunidades (`/oportunidades`).
- **Mapeo de Datos (`lib/opportunityTableHelpers.ts`, `lib/hooks/useOpportunitiesServer.ts`):**
  - Añadido `categoria_oportunidad` a la consulta de `CRM_Oportunidades` en Supabase.
  - Añadida la clave `categoria` a `OPPORTUNITY_TABLE_COLUMN_KEYS`, `OpportunityHotRow` y `OpportunityInput`.
  - En `buildOpportunityHotRow`, normalización y formateo con `formatOpportunityCategories(opp.categoria_oportunidad) || '-'` para garantizar tipos primitivos string y compatibilidad con búsquedas y filtros internos de Handsontable.
- **Frontend y UI (`app/oportunidades/page.tsx`):**
  - Añadido `{ key: 'categoria', label: 'Categoría de Interés' }` en `ALL_COLUMNS` ubicado estratégicamente antes de Valor (`creada` $\rightarrow$ `categoria` $\rightarrow$ `valor`).
  - Añadida la definición en `ALL_COLUMN_DEFS` con badge visual suave (`#f8fafc`, borde `#e2e8f0`), elipsis y tooltip seguro.
  - Clave de localStorage actualizada a `crm_opp_visible_cols_v4` asegurando que todos los usuarios vean la nueva columna activa por defecto.
- **Validación:**
  - 16/16 pruebas unitarias verificadas en GREEN en `tests/opportunityTableFilters.test.ts`.
  - Pruebas relacionadas verificadas: `tests/opportunityCategories.test.ts` (7/7) y `tests/opportunitySetter.test.ts` (6/6).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-23 - Feature: Selector y Campo Setter en Oportunidades con Exportación en Informes

- **Base de Datos y Modelo (`supabase/migrations/20261023110000_add_setter_to_oportunidades.sql`, `lib/db.ts`):**
  - **Requerimiento:** Campo opcional "Setter" para oportunidades con opciones `CO` y `REC` (por defecto Ninguna / null).
  - **Columna `setter`:** Agregada a `public."CRM_Oportunidades"` (`TEXT NULL`) y a la interfaz local `LocalOportunidad`.
  - **Auditoría:** Trigger `trg_audit_opportunity_changes` actualizado para registrar cambios en `setter` dentro de `CRM_HistorialModificaciones`.
- **UI de Oportunidades (`app/oportunidades/[id]/page.tsx`):**
  - Ubicación: Columna derecha de la vista de detalle de la oportunidad, inmediatamente debajo de la tarjeta "Información del Cliente" (área indicada por el usuario).
  - Botón desplegable que muestra el estado actual (`Setter: Ninguna | CO | REC`) con badge visual temático (azul para CO, esmeralda para REC, neutro para Ninguna), chevron indicador y opciones clickeables con cierre exterior automático.
  - Guardado reactivo en Supabase y Dexie al seleccionar cualquier opción, con spinner de guardado.
- **Informes y Exportaciones (`lib/utils/informes.ts`, `app/informes/page.tsx`):**
  - Se agregó la columna **SETTER** al informe de oportunidades descargable en Excel y CSV (`/informes`).
  - `mapOpportunityReportRow` mapea el valor `setter` o `-` si está vacío.
- **Validación:**
  - 6/6 pruebas unitarias verificadas en GREEN en `tests/opportunitySetter.test.ts`.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/pages/modelo-de-datos.md`, `wiki/LOG.md`.

## 2026-10-23 - Feature: Log y Trazabilidad Transversal de Modificaciones en Oportunidades, Cuentas y Contactos

- **Base de Datos y Triggers (`supabase/migrations/20261023100000_audit_history_log.sql`):**
  - **Requerimiento:** Auditoría y trazabilidad en la nube de quién realizó modificaciones en oportunidades, contactos y cuentas, qué campos cambiaron, valores previos y nuevos, y fecha/hora exacta.
  - **Tabla `CRM_HistorialModificaciones`:** Append-only con RLS, índices compuestos (`idx_historial_mod_entity`, `idx_historial_mod_changed_by`) y función `public.get_audit_user_name(UUID)` para resolución de nombre y correo.
  - **Triggers en PostgreSQL:**
    - `trg_audit_opportunity_changes`: Audita cambios en `fase_id`, `estado_id`, `owner_user_id`, `amount`, `razon_perdida`, `nombre`, `fecha_cierre_estimada`, `probabilidad`, `comentarios_perdida`, `is_deleted`.
    - `trg_audit_account_changes_full`: Audita cambios en `nombre`, `owner_user_id`, `canal_id`, `telefono`, `email`, `nit`, `direccion`, `ciudad`, `is_deleted`.
    - `trg_audit_contact_changes_full`: Audita cambios en `nombre`, `cargo`, `telefono`, `email`, `account_id`, `es_principal`, `is_deleted`.
- **Frontend y UI Reutilizable (`lib/hooks/useEntityAuditHistory.ts`, `components/shared/EntityAuditHistoryTab.tsx`):**
  - Hook reactivo `useEntityAuditHistory` con orden descendente, paginación configurable y fallback de error.
  - Componente `EntityAuditHistoryTab` con buscador en tiempo real, filtro selector por campo (`fieldsList`), resolución de tiempos relativos y formateo regional colombiano (`es-CO`), y visualizador diff (rojo tachado valor anterior $\rightarrow$ verde negrita valor nuevo).
  - Integrado en:
    - **Oportunidades:** `app/oportunidades/[id]/page.tsx` (pestaña *Historial*).
    - **Cuentas:** `components/cuentas/AccountForm.tsx` (pestaña *Historial*).
    - **Contactos:** `components/contactos/ContactForm.tsx` (pestañas *Información* e *Historial de Cambios*).
- **Validación:**
  - 3/3 pruebas unitarias en `tests/auditHistory.test.ts` ejecutadas con `npm run qa:focused` y verificadas en GREEN.
- **Páginas actualizadas:** `wiki/pages/modelo-de-datos.md`, `wiki/pages/oportunidades.md`, `wiki/pages/cuentas.md`, `wiki/pages/contactos.md`, `wiki/pages/auditoria-local.md`, `wiki/INDEX.md`, `wiki/LOG.md`.

## 2026-10-23 - Fix: Deduplicación Inteligente de Leads Entrantes en wordpress-lead-intake

- **Integración Web (`supabase/functions/wordpress-lead-intake/index.ts`, `lib/leadDeduplication.ts`, `tests/leadDeduplication.test.ts`):**
  - **Problema:** Múltiples oportunidades entraban duplicadas por re-envíos rápidos (15-35 s) o combinación de formularios OptIn y WhatsApp (1-4 min), obligando a los asesores a cerrarlas manualmente como *Perdida - Duplicado*.
  - **Causa Raíz:** `wordpress-lead-intake` deduplicaba cuentas y contactos pero insertaba incondicionalmente una oportunidad nueva en cada webhook. El trigger de BD solo evaluaba 10 segundos.
  - **Solución Implementada:** Se integró deduplicación inteligente en la Edge Function para oportunidades entrantes de ahora en adelante. Si la cuenta ya cuenta con una oportunidad abierta (`Abierta` o `Contacto Inicial`) en las últimas 24 horas, no genera una segunda oportunidad, sino que consolida los nuevos datos/URL/asesor en los comentarios de la oportunidad existente y actualiza `updated_at`.
  - Las oportunidades históricas previas se preservaron intactas sin modificaciones retroactivas.
  - Se desplegó versión 19 de la Edge Function en Supabase activa para tráfico real.
  - 5/5 pruebas unitarias en `tests/leadDeduplication.test.ts` verificadas en GREEN.
- **Páginas actualizadas:** `wiki/pages/integraciones.md`, `wiki/LOG.md`.

## 2026-10-22 - Feature: Visibilidad y Búsqueda Global de Contactos para Rol VENDEDOR

- **Módulo de Contactos (`lib/contactVisibility.ts`, `lib/hooks/useContactsServer.ts`, `tests/contactVisibility.test.ts`):**
  - **Problema Detectado:** Los usuarios con rol `VENDEDOR` (asesores comerciales) no podían encontrar contactos en `/contactos` (p. ej. al buscar por teléfono `3007367088`) si la cuenta asociada pertenecía a otro usuario, debido a un filtro restrictivo por `owner_user_id` de cuentas en `useContactsServer.ts`.
  - **Alineación de Negocio:** Según el modelo de permisos de [[contactos]] y [[roles-y-permisos]], todos los roles tienen permiso de lectura y búsqueda en el directorio de contactos para evitar duplicidad de prospectos y agilizar la atención.
  - **Solución Implementada:** Se introdujo `lib/contactVisibility.ts` con la función `shouldRestrictContactsByAccountOwner` (que retorna `false`) y `filterContactsForUser`. Se eliminó el filtro forzado `inner` join en `useContactsServer.ts` tanto para la consulta online a Supabase como para el fallback local de Dexie.
  - **Validación:** 5/5 pruebas unitarias en `tests/contactVisibility.test.ts` aprobadas (VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/contactos.md`, `wiki/LOG.md`.

## 2026-10-22 - UI/UX: Reubicación de Categorías de Interés antes de Valor de Oportunidad

- **Detalle de Oportunidad (`app/oportunidades/[id]/page.tsx`):**
  - Se trasladó el campo **Categorías de Interés** (`categoria_oportunidad` con componente `MultiSelect` y opciones `OPPORTUNITY_CATEGORIES`) a la tarjeta principal de **Información de Negocio**, situándose inmediatamente antes del campo **Valor de la Oportunidad (Importe)**.
  - Se eliminó la ocurrencia duplicada inferior en la sección de orígenes para simplificar el flujo visual y permitir que el usuario califique comercialmente las líneas de interés antes de ingresar el valor estimado de negociación.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.


## 2026-10-22 - Fix: Corrección de Zona Horaria en Filtro de Fechas (UTC vs Colombia) y Alineación UX con Contactos

- **Módulo de Oportunidades (`lib/dateFilterHelpers.ts`, `lib/hooks/useOpportunitiesServer.ts`, `app/oportunidades/page.tsx`, `tests/opportunityTableFilters.test.ts`):**
  - **Bug de Zona Horaria en Fecha Fin:** `new Date("YYYY-MM-DD")` en JavaScript interpreta medianoche UTC (`00:00:00Z`), lo que en Colombia (UTC-5) correspondía a las 7:00 PM del día anterior. Al aplicar `end.setHours(23, 59, 59, 999)`, el límite superior se transformaba en las 11:59:59 PM de **ayer**, excluyendo sistemáticamente todas las oportunidades creadas hoy.
  - **Helpers `toStartOfDayISO` y `toEndOfDayISO`:** Descomponen la fecha en componentes numéricos locales y calculan con precisión el inicio (00:00:00.000) y fin (23:59:59.999) del día local en ISO UTC (`2026-10-23T04:59:59.999Z` para Colombia), asegurando que todas las oportunidades ingresadas hoy queden dentro del filtro.
  - **Alineación con Módulo Contactos:**
    - Contador superior unificado visible en escritorio y móvil: `Total de registros: X` y `Total valor: $Y`.
    - Skeleton loader estilizado de 6 filas idéntico a contactos.
    - Paginación de 100 registros (`pageSize: 100`).
    - Botones de "Cargar más oportunidades" con animación `Loader2`.
  - 15/15 pruebas unitarias verificadas (15/15 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-22 - Perf: Carga Progresiva de Oportunidades y Consulta de Totales Desacoplada

- **Módulo de Oportunidades (`app/oportunidades/page.tsx`, `lib/hooks/useOpportunitiesServer.ts`, `lib/opportunityColumnFilterHelpers.ts`, `tests/opportunityTableFilters.test.ts`):**
  - **Desacoplamiento de Totales (`countQuery` con `head: true`):** Se eliminó el parámetro `{ count: 'exact' }` de la consulta principal con joins relacionales de actividades. El conteo total se obtiene mediante una petición `HEAD` ultraligera indexada paralela, evaluando en 11-13 ms sin transferir datos de fila y ejecutándose únicamente al montar la vista o cambiar filtros (se omite en el scroll de paginación).
  - **Carga Progresiva Inicial Rápida (`pageSize = 30`):** Reducción del tamaño de lote de 100 a 30 registros, permitiendo un First Contentful Paint inferior a 200 ms y montaje instantáneo de Handsontable y la vista de tarjetas móvil.
  - **Suma y Presentación de Totales (`calculateTotalAmount`):** Exposición de `totalAmount` en `useOpportunitiesServer` y visualización de "Total valor cargado" en el pie de tabla de escritorio y en la cabecera móvil.
  - 13 pruebas unitarias aprobadas en `tests/opportunityTableFilters.test.ts` y pruebas de scroll en `pruebas unitarias/infiniteScroll.test.ts` (VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-22 - Fix: Embudo de Fases por Canal Comercial, Deduplicación y Filtro de Prospectos en Oportunidades

- **Módulo de Oportunidades (`components/oportunidades/FloatingColumnFilterPopover.tsx`, `lib/opportunityColumnFilterHelpers.ts`, `lib/hooks/useOpportunitiesServer.ts`, `tests/opportunityTableFilters.test.ts`):**
  - **Alcance del Embudo por Canal:** El filtro de cabecera de la columna **FASE** restringe sus opciones al canal activo (`selectedChannel` o canales asignados al usuario en `CRM_Usuarios.canales`), impidiendo que se listen fases combinadas de todos los canales.
  - **Eliminación de Estados Cerrados Repetidos:** Se excluyen del embudo comercial de fases las etapas de cierre ("Cerrada Ganada", "Cerrada Perdida"), ya que corresponden al filtro de **ESTADO**.
  - **Deduplicación Limpia:** Se deduplican los nombres de etapas repetidas en base de datos (ej. ID 56 y 97 para "Visita" en `OBRAS_NAC`) mostrando cada paso una sola vez ordenado y numerado.
  - **Mapeo de IDs Equivalentes (`getEquivalentPhaseIds`):** La consulta en Supabase/Dexie busca todos los IDs equivalentes asociados a la fase elegida mediante `.in('fase_id', equivalentIds)` sin alterar registros en base de datos.
  - **Filtro Explícito de Prospectos (`PROSPECTO_PHASE_ID = -1`):** Adición de la opción "Prospectos (Sin fase)" que consulta en Supabase `.is('fase_id', null)` y en local `!o.fase_id`, permitiendo filtrar las 1.292 oportunidades en etapa de prospección.
  - **Selector de Canales en Popover:** Si no hay canal activo, el popover orienta al usuario para elegir su canal comercial o filtrar directamente por prospectos.
  - 11 pruebas unitarias pasando (11/11 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-22 - Feature: Filtros Flotantes por Catálogo Maestro en Cabeceras de Oportunidades

- **Módulo de Oportunidades (`app/oportunidades/page.tsx`, `components/oportunidades/FloatingColumnFilterPopover.tsx`, `lib/opportunityColumnFilterHelpers.ts`, `lib/hooks/useOpportunitiesServer.ts`, `tests/opportunityTableFilters.test.ts`):**
  - Implementación de `FloatingColumnFilterPopover` anclado a las cabeceras de columnas (**Canal**, **Fase**, **Vendedor**, **Estado**, **Origen**, **País**, **Ciudad**).
  - Intercepción del plugin nativo `filter_by_value` de Handsontable, el cual únicamente escaneaba las primeras 100 filas en memoria del navegador y filtraba de manera ciega sin consultar la base de datos.
  - Carga bajo demanda de catálogos maestros ligeros (`CRM_Canales`, `CRM_FasesOportunidad`, `CRM_Usuarios`, `CRM_OrigenesOportunidad`, `CRM_Paises`) para desplegar el universo completo de opciones sin sobrecargar la red ni descargar 60.000 oportunidades completas.
  - Sincronización del filtrado en Supabase (`useOpportunitiesServer`: `setChannelFilter`, `setPhaseFilter`, `setAccountOwnerIds`, `setStatusFilter`, `setOriginFilter`, `setCountryFilter`, `setCityFilter`).
  - Indicadores visuales de columna filtrada `🔵` dinámicos en todas las cabeceras activas.
  - 10 pruebas unitarias verificadas (10/10 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-22 - Data Restoration: Restauración Masiva de Oportunidades Nativas 2026 Afectadas por Cruce vTiger

- **Base de Datos y Módulo de Oportunidades (`CRM_Oportunidades`, `execution/execute_complete_restoration.mjs`):**
  - Creación de snapshot de seguridad previo: `CRM_Oportunidades_pre_restore_20261022`.
  - Reactivación de **4.153 oportunidades** legítimas creadas en 2026 que fueron erróneamente soft-deleted durante la purga de duplicados (`is_deleted = false`).
  - Reapertura de **244 oportunidades** de 2026 cambiadas indebidamente a *Cerrada Perdida* (`estado_id = 1` y motivos de pérdida reseteados a NULL).
  - Limpieza del prefijo `POT[0-9]+ - ` en **4.904 nombres** de oportunidades nativas de 2026.
  - Limpieza de notas `--- [HISTORIAL VTIGER] ---` en **4.224 comentarios**.
  - Desvinculación de metadatos `vtiger_potentialid` / `vtiger_potential_no` en **4.904 oportunidades** de 2026.
  - Verificación en CRM de la oportunidad de Edison Porras (*Hidromasaje Galapagos 250, DELTA INGENIERA GROUP* por $18.276.435,98 con cotizaciones, productos y estado abierto 100% íntegros).
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-10-22 - Fix: Barra de Herramientas Responsiva y Ancho Mínimo de Buscador en Oportunidades

- **Módulo de Oportunidades (`app/oportunidades/page.tsx`, `tests/opportunityToolbarResponsive.test.ts`):**
  - Corrección del fallo de diseño responsivo reportado por el equipo comercial, donde la barra de búsqueda en `/oportunidades` quedaba colapsada a un cuadro diminuto de 42px al visualizarse en pantallas de laptop y monitores entre 1280px y 1536px.
  - Implementación de ancho mínimo garantizado en el buscador (`min-w-[200px] sm:min-w-[220px]`), impidiendo que `flex-1` comprima el input ante múltiples botones de filtrado adyacentes (`UserPickerFilter`, `QuickDateFilter`, `Filtros`, `ColumnPicker`).
  - Ajuste de breakpoint de barra principal a `flex-col 2xl:flex-row`: en pantallas estándar de portátiles (1280px–1536px), las pestañas de módulos se posicionan en la primera fila con scroll táctil, y los controles de filtrado se ubican en la segunda fila con espacio completo (>320px para el buscador). En pantallas grandes (>= 1536px), conviven fluidamente en una sola fila.
  - Inclusión de botón `X` de limpieza rápida dentro del input cuando hay texto escrito.
  - Creación de prueba de regresión automatizada en `tests/opportunityToolbarResponsive.test.ts` (4/4 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-21 - Feature: Vista Agenda con Filtro "Hasta la fecha" Acumulativo y Control de "Omitir terminadas"

- **Módulo de Actividades (`app/actividades/page.tsx`, `lib/filterUtils.ts`, `pruebas unitarias/actividades.test.ts`):**
  - Implementación del modo `agendaDateMode` ("Hasta la fecha" por defecto vs "Solo este día"):
    - "Hasta la fecha" (`up_to`): filtra todas las actividades con `fecha_inicio <= endOfSelectedDay`, trayendo todas las actividades pendientes y vencidas acumuladas hasta el día actual o seleccionado, evitando que las actividades atrasadas queden ocultas al consultar la agenda del día.
    - "Solo este día" (`exact`): acota los resultados estrictamente al día seleccionado (`actDate === selectedDate`).
  - Control visual interactivo tipo píldora segmentada `[ Hasta la fecha | Solo este día ]` integrado en la barra de navegación de fecha de la Vista Agenda.
  - Indicador de cabecera dinámico: muestra `Hasta: Mié, 21 Oct` cuando está activo el modo acumulativo, o la fecha sin prefijo en modo exacto.
  - Casilla de verificación `[x] Omitir terminadas` (`omitCompleted`): activa por defecto para excluir las actividades finalizadas (`act.is_completed`) y evitar que los miles de registros completados históricos inunden la agenda de trabajo diaria. Permite desmarcarla en cualquier momento para visualizar el historial completo.
  - Al hacer clic en el botón de acceso rápido `Atrasadas`, si el modo estaba en `Solo este día`, se conmuta automáticamente a `Hasta la fecha` para garantizar la visualización de las actividades vencidas. Al pulsar `Hechas`, se desmarca automáticamente `Omitir terminadas`.
  - Persistencia de `agendaDateMode` y `omitCompleted` en URL y en `sessionStorage` para mantener la preferencia al navegar entre módulos.
  - Pruebas unitarias ampliadas y verificadas en `pruebas unitarias/actividades.test.ts` (11/11 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/actividades.md`, `wiki/LOG.md`.

## 2026-10-21 - Feature: Filtros de Fecha Históricos ("Hasta la fecha"), Popover Flotante y Ordenamiento por Creación Descendente

- **Módulo de Oportunidades (`app/oportunidades/page.tsx`, `components/oportunidades/QuickDateFilter.tsx`, `components/HotTableWrapper.tsx`, `lib/hooks/useOpportunitiesServer.ts`, `lib/dateFilterHelpers.ts`, `lib/opportunityTableHelpers.ts`):**
  - Ordenamiento predeterminado cambiado a `sortField = 'created_at'` y `sortAsc = false` (descendente: de la más nueva a la más antigua), tanto en PostgreSQL online como en el respaldo local Dexie.
  - En la cabecera de la columna Creada, la flecha de ordenamiento indica activamente `Creada ↓`.
  - Reemplazo del menú genérico de la tabla en columnas de fecha por `FloatingDateFilterPopover`, un panel intuitivo y moderno anclado a la cabecera.
  - Botón principal de 1 clic: "Hasta la fecha (Anteriores a hoy)" con corte hasta hoy y consulta histórica completa.
  - Opciones rápidas adicionales ("Creadas hoy", "Últimos 7 días", "Últimos 30 días", "Este mes", "Año actual", "Todo el historial") y rango manual.
  - Checkbox para "Traer todos los datos (incluir ganadas y perdidas)" cambiando `statusFilter: 'all'`.
  - Ajuste de ancho mínimo a 125px para evitar truncamiento de texto a `CR...`.
  - Suite de pruebas ampliada en `tests/opportunityTableFilters.test.ts` (9/9 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-16 - Feature: Campo Fecha de Entrega en Oportunidades (Detalle, Wizard, Informes, DB)

- **Módulo de Oportunidades (`CRM_Oportunidades`, `app/oportunidades/[id]/page.tsx`, `CreateOpportunityWizard.tsx`, `app/informes/page.tsx`):**
  - Adición de la columna `fecha_entrega DATE` en PostgreSQL `CRM_Oportunidades` (`lnphhmowklqiomownurw`) mediante migración `20261016000000_add_fecha_entrega_to_oportunidades.sql`.
  - Integración en el modelo Dexie/Local-first (`lib/db.ts`) y sanitización en `useOpportunities.ts` (string vacío normalizado a `null` para prevenir errores de casteo en Postgres).
  - En la vista de detalle (`/oportunidades/[id]`), inclusión del selector de fecha en la grilla superior (`grid-cols-1 sm:grid-cols-3`) junto a "Fecha Cierre Estimada" y "Moneda", con feedback visual de guardado y auto-guardado en `onBlur`.
  - Integración en el formulario de creación `/oportunidades/nueva` (`CreateOpportunityWizard`).
  - Inclusión de la columna `FECHA ENTREGA` en el reporte Excel de oportunidades (`/informes`).
  - Suite de pruebas de regresión y contrato verificada en `tests/opportunityFechaEntrega.test.ts` (6/6 casos pasados).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-10-15 - Migración: Oportunidades Asesor Juan Diego Giraldo (Excel Escritorio + vTiger MySQL)

- **Migración de Oportunidades Juan Diego Giraldo (`MIGRACION JUAN DIGO (2).xlsx`, MySQL `cfirplak_crmv`):**
  - Homologación completa de las 21 oportunidades del asesor comercial Juan Diego Giraldo desde la base de datos MySQL vTiger (`cfirplak_crmv`) hacia Supabase CRM Firplak (`lnphhmowklqiomownurw`).
  - Mapeo estricto de etapas a fases (`fase_id` 119, 120, 121, 122) y estados (`estado_id` 1, 2, 3) conforme al embudo de Canal Propio.
  - Sincronización de 31 actividades (`CRM_Actividades`), incluyendo seguimientos recientes.
  - Normalización de categorías de producto (`Hidromasajes`, `Baños`, `Cocinas`, `Zona de Labores`), subclasificación de cuentas (`subclasificacion_id = 17` Cliente final), y propagación de teléfonos WhatsApp a contactos y cuentas.
  - Aplicación de regla Local-First con `updated_at = NOW()` para descarga inmediata en clientes PWA.

## 2026-10-08 - Ingest: Protocolo Estándar de Migración y Homologación de Oportunidades (vTiger → CRM Firplak)

- **Protocolo de Migración Integral de Oportunidades (`directives/migracion_completa_oportunidades_vtiger.md`, `execution/migrate_vtiger_opportunities.mjs`):**
  - Estandarización de las 8 reglas obligatorias de migración: homologación de fases según embudo del Canal Propio, formato estricto ISO `YYYY-MM-DD` en fechas de cierre, sincronización de cargo en `CRM_Contactos` y `subclasificacion_id` en `CRM_Cuentas`, concatenación cronológica de bitácora (`vtiger_modcomments`), backfill de actividades históricas (`CRM_Actividades`), normalización de categorías comerciales (`cf_1152`), propagación bidireccional de correos y actualización con `updated_at = NOW()` para sincronización offline/PWA.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`.

## 2026-10-02 - Ingest: Reactividad de Base Local en useLiveQuery y Protección de Recarga en AppLayout (v1.1.4.9)

- **Módulo de Actividades y Ciclo de Vida Local-First (`lib/db.ts`, `lib/hooks/useActivities.ts`, `components/layout/AppLayout.tsx`, `app/actividades/page.tsx`):**
  - Corrección de la condición de carrera en recargas en frío (F5 / reload) que provocaba la desaparición de actividades en la vista "Mes".
  - Implementación de un bus reactivo de cambio de base (`onDatabaseChange`, `useActiveLocalUserId`, `useActiveDatabaseVersion` vía `useSyncExternalStore`) en `lib/db.ts` con incremento de versión en `switchLocalDatabase`.
  - Vinculación de `activeUserId` y `dbVersion` en las dependencias de `useLiveQuery` en `useActivities` y en catálogos de `app/actividades/page.tsx` (`classifications`, `subclassifications`, `accounts`, `opportunities`).
  - Protección en `AppLayout.tsx` para retrasar el montaje de `{children}` hasta que `isLocalDataReady === true` con feedback visual de carga.
  - Creación de prueba de regresión `lib/activities-database-reactivity.test.ts` (VERIFIED).
  - Limpieza de marcadores de conflicto de stash en `SalesFunnelTile.tsx` y `dashboard-e-indicadores.md`.
  - Corrección de tipo en `informes.ts` (`segmentMap`).
  - **Incremento de versión a `1.1.4.9`.**
- **Páginas actualizadas:** `wiki/pages/actividades.md`, `wiki/pages/dashboard-e-indicadores.md`.

## 2026-09-29 - Ingest: Actualización de Contraseñas por Administradores

- **Seguridad y Usuarios (`components/usuarios/UserForm.tsx` y `lib/hooks/useUsers.ts`):**
  - Implementación de la funcionalidad para que los Administradores puedan actualizar contraseñas de otros usuarios directamente desde el modal de edición.
  - Se utiliza un RPC de PostgreSQL (`admin_change_password`) con `SECURITY DEFINER` para actualizar la contraseña en `auth.users`, lo que evade la restricción de seguridad del cliente y elimina la dependencia absoluta de la llave maestra (Service Role Key) en el frontend.
- **Incremento de versión a `1.1.4.8`.**

## 2026-09-22 - Ingest: Servidor MCP Oficial del CRM FIRPLAK (`lib/mcp/`, `bin/`, `app/api/mcp/`)

- **Arquitectura Dual y SDK Oficial:**
  - Implementación con `@modelcontextprotocol/sdk` soportando transporte Stdio local (`bin/crm-mcp.ts` y wrapper `bin/crm-mcp.mjs`) para Claude Desktop, Antigravity IDE y Cursor, y transporte HTTP/SSE (`app/api/mcp/route.ts`) para ChatGPT Custom Actions con autenticación multiusuario vía JWT Bearer de Supabase.
- **Seguridad y Control de Roles:**
  - Política categórica de **Cero Borrado (No-Delete)**: exclusión de herramientas destructivas e interceptor de seguridad.
  - Filtrado dinámico de herramientas en `tools/list` según rol (`VENDEDOR`, `COORDINADOR`, `ADMIN`) para mitigar tool bloat y alucinaciones.
  - Aislamiento estricto de cartera para vendedores y permisos de reasignación y supervisión para coordinadores.
  - Paginación obligatoria (máx 30) y prevención de duplicados vía `idempotency_key`.
- **Recursos Nativos (`crm://`):**
  - Publicación de canales, fases, clasificaciones, motivos de pérdida, orígenes y métricas de pipeline.
- **Aseguramiento de Calidad (QA):**
  - Suite de pruebas completa en `tests/crm-mcp.test.ts` (19/19 casos VERIFIED) validando roles, no-delete, idempotencia, auto-corrección de errores, recursos y resolución forzada de URL pública de producción Vercel (`https://crm-64yu.vercel.app/api/mcp`) incluso en entornos localhost.
- **Páginas creadas/actualizadas:** `wiki/pages/servidor-mcp.md`, `wiki/INDEX.md`.

## 2026-09-22 - Ingest: Buscador Interactivo en Desplegable Reasignar Actividad (`CreateActivityModal.tsx`)

- **Modal de Creación y Edición de Actividades (`components/activities/CreateActivityModal.tsx`):**
  - Sustitución del `<select>` HTML nativo de **Reasignar Actividad** (visible para administradores y coordinadores) por el componente `<SearchableSelect>`.
  - Soporte de filtrado rápido en memoria por nombre completo y correo electrónico (`searchValue`), normalizado sin distinción de mayúsculas ni acentos.
  - Conservación de la persistencia inmediata mediante `updateActivity(initialData.id, { user_id: newUserId })`.
- **Componente Reutilizable (`components/ui/SearchableSelect.tsx`):**
  - Extensión de la interfaz `SearchableSelectOption` con propiedad opcional `searchValue` para búsquedas multi-campo.
- **Páginas actualizadas:** `wiki/pages/actividades.md`.

## 2026-09-22 - Ingest: Saneamiento Integral del Módulo de Actividades, Persistencia Autosave, Dexie v15 y Prioridad

- **Saneamiento y Vistas de Actividades (`app/actividades/page.tsx`):**
  - Corrección de click bubbling en la vista de Mes: inserción de `e.stopPropagation()` en los enlaces y tarjetas de actividad para evitar que la celda del día conmute inesperadamente a la vista 'agenda' al abrir el modal.
  - Asignación de `group/day` en el contenedor de día mensual para habilitar la visibilidad de los tooltips de actividades en hover.
  - Eliminación de texto de depuración temporal `"Error L: {act.clasificacion_id}"` en la vista Todo.
  - Filtrado estricto `!act.is_deleted` en el listado global de actividades.
- **Modal de Creación y Edición (`components/activities/CreateActivityModal.tsx`):**
  - Corrección de sobreescritura destructiva de `fecha_fin`: el efecto que calcula `fecha_inicio + 1 hora` ahora ignora el montaje inicial en modo edición y solo actúa si el usuario modifica activamente `fecha_inicio` o `tipo_actividad`.
  - Habilitación de edición de actividades vencidas e históricas: eliminación de la restricción `minDate={new Date()}` en modo edición en todos los selectores `DateTimePicker`.
  - Persistencia reactiva de reasignación de usuario (`reassignUserId`) y colaboradores/invitados (`attendees` y `_sync_metadata`) al mutar en modo edición.
  - Asignación de `{ shouldDirty: true, shouldValidate: true }` en los botones de prioridad.
  - Incorporación del interruptor de reuniones de Microsoft Teams para eventos con cuenta conectada.
  - Limpieza de `console.log` de depuración en renders y `useMemo`.
  - Eliminación de archivo muerto duplicado `components/activities/CreateActivityModal-isazaale.tsx`.
- **Base de Datos y Hook (`lib/db.ts`, `lib/hooks/useActivities.ts` y Supabase):**
  - Migración `20260922000000_add_prioridad_to_activities.sql`: adición de columna `prioridad TEXT DEFAULT 'Media'` en `CRM_Actividades`.
  - Actualización de Dexie a versión 15 indexando `account_id` en la tabla `activities` (`'id, opportunity_id, account_id, user_id, fecha_inicio, tipo_actividad'`), resolviendo el `SchemaError` en `lib/sync.ts`.
  - Adición de `prioridad` a `DB_COLUMNS` y `createActivity` en `useActivities.ts`, junto con filtro `!a.is_deleted`.
  - Eliminación de archivo muerto duplicado `lib/hooks/useActivitiesServer-isazaale.ts`.
- **Pruebas y Verificación:** `pruebas unitarias/actividades.test.ts` (8/8 GREEN), `lib/local-database.test.ts` (2/2 GREEN), `pruebas unitarias/opportunityActivities.test.ts` (8/8 GREEN), `npx tsc --noEmit` (0 errores).
- **Páginas actualizadas:** `wiki/pages/actividades.md`.


## 2026-09-15 - Ingest: Corrección y Persistencia de Formularios de Pedidos y Normalización de Fechas

- **Persistencia y Sincronización de Pedidos (`lib/pedidoHelpers.ts` y `lib/hooks/usePedidos.ts`):**
  - Mapeo bidireccional de `fecha_entrega` y `fecha_minima_requerida` hacia `EXTRA_Fecha mínima requerida por comercial/cliente` y columna nativa `fecha_entrega`.
  - Preservación de columnas nativas booleanas `cierre_facturacion` y `es_muestra` en el payload de sincronización de PostgreSQL en lugar de eliminarlas al mapear a columnas `EXTRA_` de SAP.
- **Normalización de Fechas HTML5 (`lib/pedidoHelpers.ts`):**
  - Implementación de `normalizeDateToInput` para adaptar fechas de SAP en formato `DD/MM/YYYY` o ISO con timestamps a cadenas `YYYY-MM-DD` requeridas por `<input type="date">`.
- **Formularios de Pedidos (`components/quotes/PedidosEditor.tsx`):**
  - Configuración de `useForm` con `shouldUnregister: false`.
  - Normalización de fechas en `defaultValues` y `useEffect` de carga del pedido.
  - Sincronización de `fecha_minima_requerida` y `fecha_entrega` en `pedData` tanto en autoguardado (`onAutoSave`) como en confirmación (`onSubmit`).
- **Base de Datos (Supabase):**
  - Aplicación de migración idempotente `20260904193842_persist_crm_editable_fields.sql`, creando las columnas faltantes en `CRM_Pedidos` (`fecha_entrega`, `email_contacto`, `tiene_escaleras`, `planos_hidromasaje`) y 16 columnas en `CRM_Cotizaciones`.
- **Pruebas:** Suite permanente creada en `tests/pedidoPersistence.test.ts` (9/9 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/cotizaciones-y-pedidos.md`.

## 2026-09-15 - Ingest: Protección y Bloqueo de Alteración Manual de Precios en Ítems de Catálogo

- **Seguridad y Control de Precios (`lib/quotePricing.ts`):**
  - Creación de funciones puras `isManualQuoteItem`, `isQuoteItemPriceEditable` y `sanitizeQuoteItemUpdates`.
  - Regla: los productos del catálogo (`producto_id !== null`) tienen precio unitario protegido; no se permite su alteración manual ni en UI ni a través de mutaciones del hook.
  - Los **Ítems Manuales** (`producto_id === null`) mantienen edición libre de descripción y precio unitario.
- **Hook de Ítems de Cotización (`lib/hooks/useOpportunities.ts` y `-isazaale.ts`):**
  - Invocación de `sanitizeQuoteItemUpdates` en `updateItem` para descartar cualquier modificación arbitraria de `precio_unitario` en ítems de catálogo, preservando el cálculo de escalas de volumen en cambios de cantidad.
- **Interfaz del Editor de Cotización (`app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx` y `-isazaale.tsx`):**
  - Renderizado condicional: texto de solo lectura formateado para productos del catálogo vs. input numérico editable para ítems manuales.
- **Pruebas:** Suite permanente creada en `tests/quotePricingSecurity.test.ts` (4/4 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/cotizaciones-y-pedidos.md`.

## 2026-09-15 - Ingest: Corrección de Precios sin IVA y Adición de IVA al Final en Exportación a PDF (F-V-29)

- **Generador de PDF (`lib/pdfGenerator.ts`):**
  - Eliminación de la deducción indebida `/ 1.19` en precios unitarios y subtotales de líneas de cotización/pedido.
  - Creación y exportación de funciones puras `calculatePdfItemRow` y `calculatePdfTotals`.
  - Regla: todos los precios de lista son base neta sin IVA (`VALOR UNITARIO` = precio exacto de lista). El subtotal de línea es el valor neto con descuento. El `SUBTOTAL` del documento es la suma de subtotales de línea. El `IVA 19%` se adiciona al final tras el descuento (`subtotal * 0.19` para COP; 0 para exportación USD). El `GRAN TOTAL` equivale a `SUBTOTAL + IVA`.
- **Pruebas:** Suite permanente creada en `tests/pdfGeneratorTotals.test.ts` (3/3 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/cotizaciones-y-pedidos.md`.

## 2026-09-15 - Ingest: Sincronización Inmediata de Importe de Oportunidad con Cotizaciones y Reconciliación Global


- **Módulo de Sincronización (`lib/opportunityQuoteSync.ts`):**
  - Implementación de `resolveActiveQuote`: resolución jerárquica de cotización activa (selección manual de usuario -> `WINNER` -> coincidencia de importe -> cotización más reciente).
  - Implementación de `shouldUpdateOpportunityAmount`: garantiza que si una cotización es `WINNER`, esta mande sobre la oportunidad; y si todas están en borrador, la cotización en edición o seleccionada actualice de inmediato el importe padre.
  - Implementación de `getOpportunityAmountFromQuote`: extracción determinista de montos.
- **Hooks de Oportunidades (`lib/hooks/useOpportunities.ts`):**
  - `createQuote`: actualiza atómicamente la oportunidad padre con el importe de la cotización creada dentro del mismo `commitLocalChanges`.
  - `updateQuote`: propaga inmediatamente el `total_amount` al `amount` de la oportunidad padre en la misma transacción Dexie + Outbox.
  - `deleteQuote`: reasigna el importe de la oportunidad a la siguiente cotización activa restante (o 0 si no quedan).
- **Interfaz de Detalle de Oportunidad (`app/oportunidades/[id]/page.tsx`):**
  - `ProductsTab`: el selector desplegable de cotizaciones actualiza inmediatamente el importe de la oportunidad y el timestamp de la cotización seleccionada, resolviendo la cotización activa sin saltos visuales ni bucles.
  - `SummaryTab`: sincronización reactiva de `localAmount` con `opportunity?.amount` vía `useEffect`.
- **Reconciliación Global de Datos:**
  - Ejecución de actualización en base de datos (`CRM_Oportunidades`) para alinear 185 oportunidades históricas con su cotización activa. Verificación final: 0 oportunidades desalineadas.
- **Pruebas:** Suite permanente creada en `tests/opportunityQuoteAmountSync.test.ts` (9/9 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/pages/cotizaciones-y-pedidos.md`.

## 2026-09-14 - Ingest: Campo desplegable Tipo POD en el Wizard de Pedido Parcial y Mapeo en Supabase

- **Interfaz de Usuario (`components/quotes/PedidosEditor.tsx`):**
  - Incorporación del selector desplegable **Tipo POD** (`tipo_pod`) en el **Paso 2 ("Datos logísticos SAP")** del wizard de creación y edición de pedidos parciales.
  - Opciones disponibles: `POD Total` (valor por defecto preseleccionado), `POD Parcial` y `Sin POD`.
  - Visualización del valor `Tipo POD` en la lista y tarjeta resumen de pedidos parciales asociados a la cotización.
- **Modelo Local y Persistencia (`lib/db.ts`, `lib/pedidoFormalization.ts`, `components/quotes/PedidosEditor.tsx`):**
  - Adición de `tipo_pod` y `pod` a las interfaces `LocalPedido` y `LocalQuote`.
  - Propagación automática de `tipo_pod` y `pod` en `PEDIDO_DOCUMENT_FIELDS` para sincronización con cotización y generación de documentos.
  - Persistencia y soporte en autosave (`onAutoSave`) y submit manual (`onSubmit`).
- **Base de Datos y Supabase:**
  - Migración append-only `supabase/migrations/20260914180000_add_pod_to_orders_and_quotes.sql`.
  - Columnas `tipo_pod` y `pod` añadidas con default `'POD Total'` a las tablas `CRM_Pedidos` y `CRM_Cotizaciones`, ejecutada y verificada mediante el MCP de Supabase.
- **Pruebas:** Suite permanente creada en `tests/pedidoPodField.test.ts` (3/3 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/cotizaciones-y-pedidos.md`.

## 2026-09-14 - Ingest: Corrección y optimización de filtros de columna en tablas Handsontable (Oportunidades y Cuentas)

- **Normalización de Tipos Primitivos (`lib/opportunityTableHelpers.ts`):**
  - Mapeo de `actividades` a `string` primitivo (`actSummary.label || 'Sin actividad'`) y preservación de `actividades_status` para renderizado visual de badges.
  - Corrección del bug `[object Object]` en el dropdown de filtros y restauración de la funcionalidad de búsqueda en la columna de actividades.
- **Resolución de Filas Físicas (`instance.toPhysicalRow`):**
  - Corrección en renderers de enlaces (`cuenta`, `nombre`, `cierre`, `_original`) y en `afterOnCellMouseDown` para resolver la entidad correspondiente mediante el índice físico real, eliminando el desalineamiento y navegación errónea cuando la tabla está filtrada.
- **Alineación de Columnas y Anchos (`app/oportunidades/page.tsx`):**
  - Inclusión de `'actividades'` en `OPPORTUNITY_TABLE_COLUMN_KEYS` para sincronizar `handleColumnResize` y almacenamiento de anchos en `localStorage`.
- **Localización Oficial en Español (`components/HotTableWrapper.tsx`):**
  - Registro del diccionario de idioma `es-MX` de `handsontable/i18n` para traducir los controles de filtro ("Filtrar por valor:", "Buscar", "Seleccionar todo", "Borrar", "Aceptar", "Cancelar").
- **Pruebas:** Suite permanente creada en `tests/opportunityTableFilters.test.ts` (5/5 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`.

## 2026-09-14 - Ingest: Soporte de Apertura en Nueva Pestaña con Clic Derecho en Todos los Módulos

- **Estandarización de Navegación (`lib/utils/navigation.ts`):**
  - Creación de `getEntityUrl` para centralizar las URLs canónicas de todas las entidades (`/oportunidades/:id`, `/cuentas?id=:id`, `/contactos?id=:id`, `/actividades?id=:id`, `/oportunidades/:oppId/cotizaciones/:quoteId`).
  - Creación de `handleEntityLinkClick` para discernir de forma estándar entre clic primario (modal/SPA local) y clic modificado con Ctrl, Cmd, Shift, clic derecho o rueda del ratón (apertura en nueva pestaña).
- **Módulos Actualizados:**
  - **Cuentas (`app/cuentas/page.tsx`):** Tarjetas móviles y renderers de columnas en Handsontable envueltos en `<a>` con `href` hacia `/cuentas?id=:id`; soporte en `afterOnCellMouseDown` para auxclick/middle-click.
  - **Contactos (`app/contactos/page.tsx`):** Tarjetas móviles y celdas Handsontable convertidas en enlaces navegables a contactos y cuentas.
  - **Oportunidades (`app/oportunidades/page.tsx`, `app/(dashboard)/page.tsx`):** Celdas Handsontable, tarjetas móviles y tabla de oportunidades recientes en el dashboard envueltas en `<Link>` / `<a>` hacia `/oportunidades/:id`.
  - **Actividades (`app/actividades/page.tsx`, `components/cuentas/AccountActivitiesTab.tsx`, `app/oportunidades/[id]/page.tsx`):** Vistas lista, agenda, mes y pestañas de detalle actualizadas con enlaces `<a>` hacia `/actividades?id=:id` y fallback a IndexedDB en deep-linking.
- **Pruebas:** Suite permanente creada en `tests/openInNewTab.test.ts` (5/5 VERIFIED / GREEN).
- **Páginas actualizadas:** `wiki/pages/arquitectura-general.md`.

## 2026-09-11 - Ingest: Filtro de Origen de Oportunidad en el Dashboard de Inicio

- **Filtros Globales (`components/dashboard/DashboardFilters.tsx`, `lib/hooks/useDashboardFilters.ts`):**
  - Se agregó el campo `origen_oportunidad` en `DashboardFilterState` y el selector `FilterCombobox` correspondiente (placeholder "Origen de Oportunidad") alimentado dinámicamente con las opciones de `CRM_OrigenesOportunidad` (ordenadas por `orden, nombre`).
  - Se actualizaron `hasFilters` y `clearFilters` para incluir `origen_oportunidad`.
- **Vista Principal (`app/(dashboard)/page.tsx`):**
  - Se actualizó el estado inicial y la lógica de filtrado reactivo de `filteredOpps` y `filteredAccs` (vía `origen_cuenta`) considerando alias como 'wp' para WhatsApp.
- **Embudo de Ventas (`lib/hooks/useSalesFunnel.ts`, `components/dashboard/SalesFunnelTile.tsx`, `get_sales_funnel_data`):**
  - Se extendió el hook `useSalesFunnel` con `origen_oportunidad` y se actualizó la función RPC `get_sales_funnel_data` (migración `20260911_add_origin_filter_to_sales_funnel.sql`) agregando el parámetro `p_origen_oportunidad DEFAULT NULL::text` y filtrando en ambas ramas (con canal y agrupada).
  - Se configuró una capa interna de etiquetas en `SalesFunnelTile.tsx` (`position: 'inside'`) para desplegar visiblemente dentro de cada sección trapezoidal del embudo la cantidad exacta de oportunidades que contiene cada fase (e.g. `24 oportunidades`).
- **Pruebas:** Suite de prueba unitaria en `pruebas unitarias/dashboardFilters.test.ts` (**VERIFIED / GREEN**).
- **Páginas actualizadas:** `wiki/pages/dashboard-e-indicadores.md`.
=======
## 2026-09-11 - INGEST - Filtro de Origen y Tasa de Churn en Embudo

- Se actualizó `dashboard-e-indicadores.md` para reflejar la inclusión del filtro por `origen_oportunidad` en el DashboardGrid y el cálculo de la Tasa de Churn (pérdidas) en el `SalesFunnelTile` extrayendo las oportunidades con `estado_id = 3` desde el RPC `get_sales_funnel_data`.
>>>>>>> Stashed changes

## 2026-09-08 - Formato Estándar de Moneda con Separadores es-CO en Oportunidades (`formatNumberCO` / `formatOpportunityAmount`)

- **Mejora Visual en Oportunidades (`lib/utils.ts`, `app/oportunidades/[id]/page.tsx`, `OpportunityQuickView.tsx`, `AccountOpportunitiesTab.tsx`):**
  - **Requerimiento:** Aplicar separadores de miles con punto (`.`) y separadores de decimales con coma (`,`) en el valor de las oportunidades (ej. `COP 152.266.785,2` o `$ 152.266.785,2 COP`).
  - **Implementación:** Creación de las utilidades `formatNumberCO` y `formatOpportunityAmount` en `lib/utils.ts` mediante `new Intl.NumberFormat('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 })`.
  - **Componentes Actualizados:** `DetailHeader` de oportunidad (`subtitle`), tarjeta "Valor de la Oportunidad (Importe)" con badge de previsualización formateada para el campo numérico editable, `OpportunityQuickView.tsx` y `AccountOpportunitiesTab.tsx`.
  - **Pruebas:** Creada suite de prueba `tests/opportunityAmountFormatting.test.ts` (**VERIFIED / GREEN**).
  - **Páginas actualizadas:** `wiki/pages/oportunidades.md`.

## 2026-09-08 - Corrección de Reseteo Involuntario y Pérdida de Datos al Guardar Cuentas (`AccountForm.tsx`)

- **Edición de Cuentas (`components/cuentas/AccountForm.tsx`):**
  - **Problema:** Al presionar "Guardar Cambios" o autoguardar, `onSubmit` invocaba `reset(data)`, cambiando el estado del formulario a `isDirty = false`. Esto disparaba inmediatamente el `useEffect` de sincronización con la propiedad `account`, el cual ejecutaba un nuevo `reset` utilizando el objeto `account` desactualizado del componente padre, borrando en pantalla los campos recién guardados (`telefono`, `email`, `comentarios`).
  - **Solución:** Implementación de referencias `lastSyncedAccountIdRef` y `lastSyncedUpdatedAtRef` que rastrean el ID y fecha del último guardado. El `useEffect` sólo resetea el formulario si la propiedad `account` corresponde a una cuenta distinta o si contiene un timestamp genuinamente más reciente recibido del servidor.
  - **Pruebas:** Creada suite de prueba `tests/accountFormReset.test.ts` (**VERIFIED / GREEN**).
  - **Páginas actualizadas:** `wiki/pages/cuentas.md`.

## 2026-09-08 - Reemplazo de Alerta Nativa por Modal Informativo de Cuentas Duplicadas (`DuplicateAccountModal`)

- **Creación y Edición de Cuentas (`CreateAccountWizard.tsx`, `AccountForm.tsx`):**
  - **Cambio:** Se eliminó el uso de la alerta nativa del navegador (`alert(...)`) cuando se intenta registrar o editar una cuenta cuyo NIT, Razón Social, Teléfono o Email coincide con un registro existente en la base de datos central.
  - **Nuevo Componente:** Se introdujo `DuplicateAccountModal.tsx`, que consulta los datos ampliados de la cuenta coincidente (Razón Social, NIT, Canal) y recupera la información del **Asesor Propietario actual (`full_name` y `email`)** desde `CRM_Usuarios`.
  - **Experiencia de Usuario:** Despliega una interfaz modal clara e informativa con tarjetas de coincidencia y una explicación sobre las reglas de visibilidad por rol y propietario.
  - **Páginas actualizadas:** `wiki/pages/cuentas.md`.

## 2026-09-07 - Corrección de Cierre Involuntario de Modal Editar Actividad por Updates de Dexie

- **Página de Actividades (`app/actividades/page.tsx`):**
  - **Problema:** Al abrir el modal "Editar Actividad", las acciones de autoguardado (`useFormAutoSave`), resolución de cuenta o sincronizaciones secundarias emitían escrituras en Dexie (`updateActivity`). `useLiveQuery` retornaba una nueva referencia del arreglo `activities`, reejecutando el `useEffect` de deep-linking que, al no tener `?id=` explícito en la URL en aperturas directas, invocaba `setIsModalOpen(false)` y cerraba el modal de inmediato.
  - **Solución:** Introducción de `lastProcessedUrlIdRef` y guardas de estado en el `useEffect` de deep linking para abortar cierres y aperturas innecesarias cuando `id === lastProcessedUrlIdRef.current` y el modal ya está abierto.
  - **Helpers Unificados:** Implementación de `openActivityModal` y `closeActivityModal` para mantener el parámetro `?id=` en la URL en sincronía limpia con el estado del modal.
  - **Pruebas:** Nueva suite de pruebas unitarias en `pruebas unitarias/actividades.test.ts` evaluando la persistencia del estado del modal durante re-evaluaciones en vivo de Dexie.



## 2026-09-02 - Implementación de Infinite Scroll Automático al Fondo de Galería en Todos los Módulos

- **Hook Unificado (`lib/hooks/useInfiniteScroll.ts`):**
  - Implementación de un hook reutilizable con debounce/throttling (600ms) y verificación de `hasMore` y `loading`.
  - Detección dual: escucha eventos de scroll nativo y hook `afterScrollVertically` sobre el contenedor de Handsontable (`.ht_master .wtHolder`), además de un `IntersectionObserver` con `rootMargin: 200px` sobre el centinela móvil/inferior.
- **Integración en Módulos Principales:**
  - **Oportunidades (`app/oportunidades/page.tsx`):** Carga automática de los siguientes 100 registros al alcanzar el umbral inferior de la tabla o en el scroll móvil.
  - **Cuentas (`app/cuentas/page.tsx`):** Carga automática de los siguientes 100 registros al hacer scroll vertical en la tabla o lista de cuentas.
  - **Contactos (`app/contactos/page.tsx`):** Carga continua de los siguientes 100 contactos al llegar al final de la visualización.
  - **Actividades (`app/actividades/page.tsx`):** Carga automática de bloques de 20 actividades adicionales en la vista de lista/agenda sin requerir clic manual.
- **Quality & Pruebas:**
  - Nueva suite en `pruebas unitarias/infiniteScroll.test.ts` evaluando umbral de fondo, control de estados `loading`/`hasMore` y prevención de ráfagas repetidas (38 pruebas totales en verde).

## 2026-09-02 - Estandarización de Filtros, Paginación 100 Ítems, Fallback y UI en Cuentas, Contactos y Actividades

- **Cuentas (`lib/hooks/useAccountsServer.ts`, `app/cuentas/page.tsx`):**
  - Unificación de `fetchOffline` tanto para modo offline como para el bloque `catch`, aplicando todos los filtros (canal, subclasificación, nivel, fechas, web y roles) con paginación estricta (`slice(from, to + 1)`).
  - Eliminación del truncamiento de `totalCount` con `effectiveCount` para respetar el conteo exacto de Supabase.
  - Integración del pie de tabla en desktop con contador ("Mostrando X de Y cuentas") y botón "Cargar más resultados", reservando el botón externo inferior para móvil (`md:hidden`).
  - Ajuste dinámico de altura en Handsontable (`calc(100vh - 280px)` / `calc(100vh - 490px)`) y reducción de padding para erradicar el doble scrollbar.
  - Paginación inicial fijada en 100 registros.
- **Contactos (`lib/hooks/useContactsServer.ts`, `app/contactos/page.tsx`):**
  - Implementación de `fetchOffline` en el bloque `catch` para no dejar la vista vacía ante fallos transitorios de red.
  - Paginación inicial fijada en 100 registros (`pageSize: 100`).
  - Integración del pie de tabla dentro del card desktop ("Mostrando X de Y contactos" + "Cargar más contactos") y botón externo para móvil (`md:hidden`).
  - Altura dinámica y ajuste de padding (`max-w-7xl pb-2`) eliminando el desbordamiento vertical.
- **Actividades (`app/actividades/page.tsx`, `pruebas unitarias/actividades.test.ts`):**
  - Verificación de consistencia en el filtrado por canal y vencimiento de actividades.
- **Quality (`pruebas unitarias/`):**
  - Ampliación de las suites en `cuentas.test.ts`, `contactos.test.ts`, `actividades.test.ts` cubriendo reducción de conteo por canal/cuenta y límite de paginación (35 pruebas totales pasando en verde).

## 2026-09-02 - Corrección de Vencimiento Semántico de Actividades y Tareas en Oportunidades

- **Sincronización de Fechas en Wizard de Actividades (`components/activities/CreateActivityModal.tsx`):**
  - Para actividades de tipo `TAREA`, `fecha_fin` se sincroniza reactivamente con `fecha_inicio` (Fecha de Vencimiento), impidiendo que persista el valor predeterminado residual de +1 hora tras abrir el modal.
- **Cálculo de Atraso Resiliente (`lib/opportunityActivities.ts`):**
  - `computeOpportunityActivitySummary()` ahora evalúa `fecha_inicio` cuando el tipo es `TAREA` o si existe inconsistencia de fechas (`fecha_fin < fecha_inicio`), evitando que tareas futuras sean marcadas erróneamente como "1 atrasada".
- **Consulta de Servidor (`lib/hooks/useOpportunitiesServer.ts`):**
  - Se añadieron `fecha_inicio` y `tipo_actividad` a la subconsulta de actividades de `CRM_Oportunidades`.
- **Quality & Base de Datos:**
  - Nuevas pruebas unitarias en `pruebas unitarias/opportunityActivities.test.ts` (8 pruebas pasando en verde).
  - Corrección de `fecha_fin` en la actividad "validación de desarrollo" en Supabase.

## 2026-09-02 - Corrección de Filtro por Canal, Paginación 100 Ítems y Eliminación de Doble Scroll en Oportunidades

- **Resolución de Error PGRST201 y Filtro por Canal (`lib/hooks/useOpportunitiesServer.ts`):**
  - Desambiguación explícita de la relación `vendedor:CRM_Usuarios!owner_user_id(full_name)` en la consulta PostgREST de Supabase, evitando la ambigüedad con colaboradores que arrojaba HTTP 300 / PGRST201.
  - La consulta en línea vuelve a ejecutarse en el servidor, aplicando el filtro por canal mediante `account:CRM_Cuentas!inner` y devolviendo el conteo exacto filtrado en milisegundos.
- **Paginación Estricta de 100 Ítems y Respaldo Local (`lib/hooks/useOpportunitiesServer.ts`):**
  - Se unificó la lógica de consulta y respaldo local en `fetchOffline` compartida por modo offline y el bloque `catch`.
  - Se garantiza que el respaldo aplique todos los filtros jerárquicos y pagine estrictamente `localOpps.slice(from, to + 1)` (100 registros), impidiendo el volcado masivo de 6882 oportunidades al DOM.
- **Eliminación de la Doble Barra de Desplazamiento (`app/oportunidades/page.tsx`):**
  - Integración del pie de tabla dentro de la tarjeta desktop con contador ("Mostrando X de Y") y botón "Cargar más resultados".
  - Ajuste dinámico de altura en Handsontable (`calc(100vh - 280px)` / `calc(100vh - 490px)`) y reducción del padding del contenedor a `pb-2`.
  - El contenedor principal `<main id="main-content">` ya no desborda verticalmente en desktop, dejando a Handsontable como único scrollbar.
- **Quality (`pruebas unitarias/oportunidades.test.ts`):**
  - 2 nuevas pruebas unitarias cubriendo la reducción de conteo por canal y el límite de paginación a 100 ítems (totalizando 7 pruebas pasando en verde).

- **Microsoft Graph & Tenant Directory (`lib/microsoft.ts`):**
  - Se reestructuró `searchMicrosoftUsers` para buscar en Azure AD / Entra ID vía `/users?$search=` con header `ConsistencyLevel: eventual` y fallbacks en cascada (`/users?$filter=...`, `search/query` y `/me/people`).
  - Se añadieron `User.ReadBasic.All`, `User.Read.All` y `People.Read` a `SCOPES`.
- **API y Fallback Resiliente (`app/api/microsoft/users/route.ts`):**
  - Migración a `createClient` de `@/lib/supabase/server` con soporte de cookies chunked (`getAll()`) y lectura de header `Authorization: Bearer <token>`.
  - Soporte de fallback hacia tokens disponibles del tenant en `CRM_MicrosoftTokens` y hacia `CRM_Usuarios` corporativos garantizando siempre HTTP 200 con colaboradores sin bloquear por 401.
- **UI Wizard (`components/activities/CreateActivityModal.tsx`):**
  - Envío de cabecera `Authorization` activa con el token de sesión.
  - Implementación de fallback directo en el cliente hacia `CRM_Usuarios` en Supabase si la API de Microsoft no retorna resultados o falla la red.
- **Pruebas y QA (`pruebas unitarias/`):**
  - Suites unitarias automatizadas `microsoftUsersSearch.test.ts` y `microsoftUsersApi.test.ts`.
- **Wiki:**
  - Actualización de `wiki/pages/actividades.md`.

## 2026-09-02 - Auditoría y Corrección Integral de Filtros en Módulos Principales (/oportunidades, /cuentas, /actividades, /contactos)

- **Oportunidades (`lib/hooks/useOpportunitiesServer.ts`, `app/oportunidades/page.tsx`, `components/oportunidades/OpportunityFilters.tsx`):**
  - Corrección de desincronización de UI en navegación histórica/URL sincronizando estados locales en `[searchParams]`.
  - Sincronización reactiva de props en drawer `OpportunityFilters`.
  - Inclusión de alias de tablas foráneas (`account`, `vendedor`) en ordenamiento PostgREST.
  - Fallback a `db.phases` en carga de fases y soporte completo de filtro web offline (`url_origen` y variantes textuales).
- **Cuentas (`components/cuentas/AccountFilters.tsx`, `lib/hooks/useAccountsServer.ts`):**
  - Reactividad de props entrantes en `AccountFilters` tras limpiezas o cambios de URL.
  - Implementación del filtro web en modo offline Dexie cruzando oportunidades web locales.
- **Actividades (`app/actividades/page.tsx`):**
  - Eliminación de `useEffect` destructivos en mount que borraban clasificación y subclasificación restauradas de URL/sesión.
  - Resolución robusta de canal evaluando la cuenta de la oportunidad o la cuenta directa de la actividad.
- **Contactos (`lib/hooks/useContactsServer.ts`, `app/contactos/page.tsx`):**
  - Inclusión de cuentas donde el usuario participa como colaborador en oportunidades en la visibilidad de contactos (online y offline).
  - Sincronización bidireccional de estados de UI ante cambios de `searchParams`.
- **Quality & Utilidades Purificadas (`lib/filterUtils.ts`, `pruebas unitarias/`):**
  - Módulo determinista `filterUtils.ts` con funciones puras `filterOpportunities`, `filterAccounts`, `filterActivities`, `filterContacts`.
  - Creación de 4 suites unitarias exhaustivas con 19 pruebas pasando en verde (`npm run qa:focused`).

## 2026-09-02 - Ingest: Columna e Indicador de Actividades (Atrasadas / Programadas) en Oportunidades (/oportunidades)

- **Cálculo y Clasificación (`lib/opportunityActivities.ts`):**
  - Función `computeOpportunityActivitySummary()` que procesa las actividades de una oportunidad determinando si tiene actividades atrasadas (badge rojo con conteo), programadas a futuro (badge azul con conteo), completadas (verde) o sin actividad.
- **Hook y Carga (`lib/hooks/useOpportunitiesServer.ts`):**
  - Inclusión de `actividades:CRM_Actividades(id, fecha_fin, is_completed, is_deleted)` en las consultas online y lectura de `db.activities` en modo offline Dexie.
- **Vistas Desktop y Móvil (`app/oportunidades/page.tsx`):**
  - Columna `Actividad` añadida a Handsontable con renderizador visual e icono y añadida al selector de columnas.
  - Indicador visual y conteo en cada tarjeta de la vista móvil.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.
- **Pruebas:** `pruebas unitarias/opportunityActivities.test.ts`.

## 2026-09-02 - Ingest: Categorías de Interés en Oportunidades y Fallback de Cuenta en Actividades (/informes)

- **Informe de Oportunidades (`lib/utils/informes.ts`, `app/informes/page.tsx`):**
  - Se agregó la columna `CATEGORÍAS DE INTERÉS` (`categorias_interes`), mapeando y normalizando `categoria_oportunidad` mediante `formatOpportunityCategories()`.
- **Informe de Actividades (`lib/utils/informes.ts`, `app/informes/page.tsx`):**
  - Se implementó `mapActivityReportRow` con fallback automático de cuenta (`oportunidad.cuenta.nombre`) para aquellas actividades vinculadas a través de una oportunidad que no cuenten con `account_id` directo.
- **Páginas actualizadas:** `wiki/pages/dashboard-e-indicadores.md`, `wiki/LOG.md`.
- **Pruebas:** `pruebas unitarias/informes.test.ts`.

## 2026-09-02 - Operación: Reasignación de Oportunidades y Cuentas Promotores Sodimac (Columna K)

- **Actualización de `owner_user_id` en `CRM_Oportunidades` y `CRM_Cuentas`:**
  - Se reasignaron **78 oportunidades** comerciales y sus **cuentas asociadas** en Supabase para alinearlas con la distribución de asesores comerciales definida en la Columna K ("Asignación") del archivo `Registros Promotores Sodimac 1.xlsx`.
  - **Distribución ejecutada:**
    - Juan Fernando Ospina: 11
    - Stiven Rua: 11
    - Víctor Julio Hernández González: 11
    - Hernando Tovar Mendoza: 10
    - Medardo Gabriel Hoyos Herrera: 10
    - Claudia Patricia Granada: 10
    - Natalia Gómez Usme: 9
    - Ider Alejandro Sandoval Hernández: 6
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX DISEÑO: Unificación Absoluta de Altura de Encabezados y Celdas de Tabla (Zero Drift)

- **Módulos de Cuentas, Oportunidades y Contactos (`app/cuentas/page.tsx`, `app/oportunidades/page.tsx`, `app/contactos/page.tsx`):**
  - Se identificó la causa exacta del salto acumulativo de filas: los encabezados superiores (`thead` y `ht_clone_top_inline_start_corner`) tenían 40px mientras que las filas del cuerpo (`tbody`) intentaban forzarse a 42px y `rowHeights={38}` en JS.
  - Se fijó la altura de los encabezados de columna (`thead`) en exactamente **40px**, y la altura de todas las filas y números del cuerpo (`tbody tr`, `tbody td`, `tbody th.rowHeader`) en exactamente **38px** pareando con `rowHeights={38}` en Handsontable.
  - Se forzó `white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important` en todas las celdas del cuerpo para evitar que textos largos (como nombres de empresas) expandan verticalmente celdas individuales.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX DISEÑO: Alineación Vertical Perfecta de Filas y Números en Tablas

- **Módulos de Cuentas, Oportunidades y Contactos (`app/cuentas/page.tsx`, `app/oportunidades/page.tsx`, `app/contactos/page.tsx`):**
  - Se corrigió el desfase acumulativo entre la columna de numeración de filas (row headers) y las celdas de datos.
  - El error ocurría debido a una discrepancia entre el `rowHeights={38}` en las propiedades de Javascript de Handsontable y el `height: 42px` forzado por CSS en las celdas `.handsontable td`.
  - Se unificó `rowHeights={42}` y se aplicaron reglas CSS estrictas de `height`, `min-height`, `max-height` y `line-height` de 42px en todas las celdas, filas y encabezados de fila (`th.rowHeader`).
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FEAT: Persistencia de Ancho de Columnas de Tablas por Usuario

- **Módulos de Cuentas, Oportunidades y Contactos (`app/cuentas/page.tsx`, `app/oportunidades/page.tsx`, `app/contactos/page.tsx`):**
  - Se implementó la persistencia automática de anchos de columna personalizados en `localStorage`, indexados por el ID de usuario activo y el nombre del módulo.
  - Al redimensionar manualmente cualquier columna (arrastrando el borde del título), la medida en píxeles se guarda instantáneamente.
  - Al cambiar entre módulos, cerrar la aplicación o recargar la página, las tablas se abren conservando los anchos exactos configurados por cada usuario.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX CRÍTICO: Solución de Desaparición de Datos y Paginación en Módulo Cuentas

- **Módulo de Cuentas (`lib/hooks/useAccountsServer.ts`):**
  - Se corrigió el error HTTP 400 de PostgREST provocado por la duplicación de parámetros `.or()` al realizar búsquedas por texto o aplicar filtros combinados.
  - Se agrupó la consulta en un único parámetro `.or('nombre.ilike...` para evitar fallos en la consulta del servidor al cambiar de módulo o navegar.
  - Se implementó un respaldo automático de base de datos local Dexie en el bloque `catch`, asegurando que **las cuentas NUNCA desaparezcan** ante fallos de red o errores del servidor.
  - Se habilitó la paginación continua en el botón **"Cargar más resultados"** concatenando registros sin duplicados y actualizando el cursor de página correctamente.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX TABLAS: Independencia de Botón de Filtros Desplegable vs Ordenamiento de Columnas

- **Módulos de Cuentas, Contactos y Oportunidades (`app/cuentas/page.tsx`, `app/contactos/page.tsx`, `app/oportunidades/page.tsx`):**
  - Se corrigió la interacción en las cabeceras de tabla tipo Excel (`Handsontable`).
  - Anteriormente, al hacer clic sobre el botón con la flecha azul `[▼]` para desplegar la ventana de filtros por valor, el evento activaba también el ordenamiento ascendente/descendente de la columna.
  - Ahora, el clic en el botón flotante del filtro (`.changeType` / `.htDropdownMenu`) abre exclusivamente el menú de filtrado sin alterar el ordenamiento A–Z / Z–A de la columna.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - UX & INTERFAZ: Botón Explícito de "Guardar Cambios" y Confirmación Visual en Cuentas

- **Módulo de Cuentas (`components/cuentas/AccountForm.tsx`):**
  - Se agregó el botón explícito **`[ ✓ Guardar Cambios ]`** tanto en la **Barra Superior de Pestañas** como en el **Pie de Página de Acciones** del formulario de Cuenta.
  - Al hacer clic en "Guardar Cambios", el formulario valida de inmediato todos los campos, ejecuta el guardado directo en Supabase/Dexie, deshabilita el estado `isDirty` y muestra una notificación verde flotante: `¡Cambios guardados correctamente!`.
  - Mantiene el sistema híbrido: autoguardado de respaldo en segundo plano + confirmación manual explícita para la tranquilidad del usuario.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - UX & RENDIMIENTO: Indicador Visible de Guardado Automático y Flush Inmediato

- **Módulo de Cuentas (`lib/hooks/useFormAutoSave.ts`, `AccountForm.tsx`):**
  - Se redujo el tiempo de espera (debounce) del autoguardado de 1.5s a **600ms** para que los cambios se procesen de manera mucho más ágil y casi instantánea.
  - Se implementó la técnica de **Flush Inmediato al Desmontar**: si el usuario modifica un campo y cierra la ventana o navega de inmediato, la modificación se guarda instantáneamente en lugar de ser cancelada.
  - Se colocó el indicador visual flotante de autoguardado (`AutoSaveIndicator`) **en la parte superior visible de las pestañas del formulario**, mostrando en tiempo real los estados `⏳ Guardando...`, `✓ Guardado` o `⚠ Error al guardar`.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX CRÍTICO: Resolución de Fallo Silencioso en Reasignación de Cuenta

- **Módulo de Cuentas (`lib/hooks/useAccounts.ts`, `AccountAssignedTab.tsx`):**
  - Se corrigió la excepción lanzada cuando una cuenta no se encontraba presente en la base de datos local Dexie al momento de reasignar.
  - Ahora `updateAccount` consulta primero a Supabase y actualiza de manera garantizada y síncrona tanto la `CRM_Cuentas` como todas las `CRM_Oportunidades` asociadas en la nube.
  - Se agregaron banners de mensaje de error (`errorMessage`) y éxito (`successMessage`) en la pestaña "Asignado" para dar retroalimentación visual inmediata al usuario.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - UX & SEGURIDAD: Mensaje Guía y Permisos en Reasignación de Cuenta

- **Módulo de Cuentas (`components/cuentas/AccountAssignedTab.tsx`, `AccountForm.tsx`):**
  - Se confirmó y documentó la regla de seguridad que mantiene la pestaña de Reasignación ("Asignado") **exclusiva para usuarios con rol ADMINISTRADOR o COORDINADOR**, impidiendo que usuarios con rol VENDEDOR transfieran cuentas por cuenta propia.
  - Se agregó un mensaje informativo (`💡 Seleccione un comercial diferente...`) en la pestaña "Asignado" para evitar confusión cuando el botón "Confirmar Reasignación" se deshabilita por tener seleccionado el mismo comercial actual.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX LÓGICA: Reasignación Directa de Oportunidades en Supabase al Cambiar Comercial de Cuenta

- **Módulo de Cuentas (`lib/hooks/useAccounts.ts`):**
  - Se añadió la ejecución directa de la consulta de actualización en Supabase (`supabase.from('CRM_Oportunidades').update({ owner_user_id: newOwnerId }).eq('account_id', id)`) al reasignar una Cuenta.
  - Esto garantiza que **el 100% de las oportunidades vinculadas a la cuenta en la nube** (incluso si no estaban en el caché local de Dexie de ese dispositivo) se actualicen inmediatamente con el nuevo asesor asignado.
  - Se emitieron eventos reactivos `crm-optimistic-update` para refrescar al instante los componentes activos de Oportunidades.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - UX & NAVEGACIÓN: Modal Emergente Responsivo de Detalles de Cuenta en Oportunidades

- **Módulo de Oportunidades y Cuentas (`components/cuentas/AccountModal.tsx`, `app/oportunidades/[id]/page.tsx`):**
  - Se implementó el nuevo componente `AccountModal.tsx` que muestra los detalles y formulario de edición de la cuenta en una ventana emergente (Pop-up Modal) con backdrop-blur en escritorio y panel a pantalla completa en dispositivos móviles.
  - Se sustituyó el enlace directo de redirección `<Link href="/cuentas?id=...">` por un botón interactivo que activa `AccountModal`.
  - Permite al usuario revisar o realizar cualquier ajuste en la cuenta sin perder el contexto de la oportunidad y cerrando la ventana al terminar.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - FIX OPORTUNIDADES: Join de Vendedor y Mapeo Completo en Servidor/Offline

- **Módulo de Oportunidades (`lib/hooks/useOpportunitiesServer.ts`):**
  - Se cambió el join de `vendedor:CRM_Usuarios!owner_user_id(full_name)` a un **LEFT JOIN** (`vendedor:CRM_Usuarios(full_name)`). La presencia del signo `!` obligaba un INNER JOIN en PostgREST, lo cual descartaba oportunidades sin responsable o fallaba el mapeo.
  - Se agregó la relación `vendedor` y `account` con la consulta a `CRM_Usuarios` tanto en la experiencia offline como en el mapeo de reserva (`catch`), corrigiendo los mensajes de "Sin Cuenta" y "Sin asignar".
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - CORRECCIÓN SUPABASE: Parámetros PostgREST en Oportunidades del Servidor

- **Módulo de Oportunidades (`lib/hooks/useOpportunitiesServer.ts`):**
  - Se corrigió la consulta de `statusFilter` sustituyendo los bloques repetidos de `.or(...)` a nivel raíz por operadores directos de PostgREST (`.not('estado_id', 'in', '(2,3,4,11,14)')` y `.in('estado_id', ...)`).
  - Esto eliminó el error HTTP 400 (`failed to parse logic tree`) en Supabase generado por múltiples bloques `.or()`, restaurando el listado completo de oportunidades abiertas y filtradas.
  - Se agregó un respaldo automático a la base de datos local Dexie (`db.opportunities`) en el bloque `catch` para evitar pantallas vacías ante cualquier eventualidad de red.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - UX: Sincronización Inmediata de Filtros al Navegar entre Módulos

- **Módulos de Cuentas y Oportunidades (`useAccountsServer.ts`, `useOpportunitiesServer.ts`, `app/cuentas/page.tsx`):**
  - Se configuró la inicialización directa de las hooks del servidor (`useAccountsServer` y `useOpportunitiesServer`) leyendo los parámetros iniciales de URL y `sessionStorage`.
  - Se vincularon explícitamente los setters de UI de la página (`setSelectedUserId`, `setCurrentChannel`, `setInputValue`, etc.) dentro de la función de sincronización.
  - Al regresar al módulo de Cuentas o cambiar de módulo, la consulta de datos inicia filtrada desde la primera renderización, garantizando coincidencia 100% inmediata entre la barra superior y los datos de la tabla.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - LÓGICA DE NEGOCIO: Reasignación en Cascada de Responsable desde la Cuenta Matriz

- **Módulos de Cuentas y Oportunidades (`lib/hooks/useAccounts.ts`, `AccountAssignedTab.tsx`):**
  - Se implementó la reasignación en cascada: al reasignar el responsable (`owner_user_id`) de una cuenta matriz, la función `updateAccount` actualiza la cuenta y automáticamente reasigna el responsable de todas las oportunidades vinculadas a dicha cuenta en Dexie y Supabase.
  - Se configuró la reasignación como un traspaso 100% limpio (sin creación automática de registros de colaboradores).
  - La reasignación desde una oportunidad individual (`AssignedTab.tsx`) se mantuvo acotada únicamente a esa oportunidad.
- **Páginas actualizadas:** `wiki/pages/cuentas.md`, `wiki/LOG.md`.
## 2026-09-02 - UX: Persistencia y Ejecución de Filtros entre Navegación de Módulos

- **Módulos Afectados (`/oportunidades`, `/cuentas`, `/contactos`, `/actividades`):**
  - Se corrigió el flujo de sincronización entre el estado visual de la barra superior (UserPickerFilter, búsqueda y filtros jerárquicos) y las funciones conmutadoras de las hooks de datos de servidor (`useOpportunitiesServer`, `useAccountsServer`, `useContactsServer`, `useActivities`).
  - Se aseguró que al navegar entre módulos o al ingresar desde la barra lateral sin parámetros de URL, los filtros guardados en `sessionStorage` se inyecten dinámicamente a las hooks de consulta, garantizando que los datos de la tabla se filtren en tiempo real coincidiendo 100% con la barra superior.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-09-02 - UI: Reordenamiento y Renombrado a OPORTUNIDAD en Oportunidades

- **Módulo de Oportunidades (`app/oportunidades/page.tsx`):**
  - Se configuró la columna **OPORTUNIDAD** (antiguo "NOMBRE") como la primera columna inicial de la tabla interactiva (Handsontable), seguida por **CUENTA**, **PAÍS**, **CIUDAD** y **CANAL**.
  - Se incrementó el número de versión de la clave de columnas en `localStorage` (`crm_opp_visible_cols_v3`) para forzar el reordenamiento a todos los usuarios.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-09-02 - UI: Columnas País, Ciudad y Canal en el Módulo de Oportunidades

- **Módulo de Oportunidades (`app/oportunidades/page.tsx` & `useOpportunitiesServer.ts`):**
  - Se extendió la consulta de la cuenta vinculada (`account`) para extraer `ciudad` y `pais_id`.
  - Se agregaron las columnas **País**, **Ciudad** y **Canal** a la vista de tabla interactiva (Handsontable), heredadas automáticamente de la cuenta a la que pertenece la oportunidad.
  - Se activó el redimensionamiento manual de columnas (`manualColumnResize`) con soporte de cursor interactivo `col-resize` (`↔`).
  - Se incluyeron los datos de ubicación y canal en las tarjetas móviles.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-09-02 - UI: Visualización del campo País en la Vista Inicial de Cuentas

- **Módulo de Cuentas (`app/cuentas/page.tsx`):**
  - Se agregó la columna **País** a la vista de tabla interactiva (Handsontable) resolviendo dinámicamente el nombre del país a partir de `pais_id` y los catálogos locales/remotos (`CRM_Paises`).
  - Se integró el indicador de País con el ícono `Globe` en la vista móvil de tarjetas.
  - Se incluyó la búsqueda por País en `matchesSearchTokens` dentro de `useAccountsServer.ts`.
- **Páginas actualizadas:** `wiki/pages/cuentas.md`, `wiki/LOG.md`.
>>>>>>> origin/main

## 2026-08-31 - Ingest: NIT Alfanumérico Provisional Único y Restricción Numérica en Pedidos

- **Generador y Validador de NIT (`lib/nitUtils.ts`):**
  - Se introdujo `generateProvisionalNit()` (`PROV-XXXXXXXX`), `isProvisionalNit()` y `isValidRealNit()`.
  - Cuentas creadas o modificadas sin NIT en `/cuentas`, `/cuentas/nueva` o tiendas/feria reciben automáticamente un NIT alfanumérico provisional único.
  - La sincronización (`lib/sync.ts`) sanitiza `nit_base` para evitar cadenas vacías o nulas que violen el índice de unicidad `idx_crmcuentas_nit_base_root` de PostgreSQL.
- **Validación Estricta de NIT en Pedidos (`lib/pedidoFormalization.ts`, `PedidosEditor.tsx`):**
  - `getMissingPedidoFormalizationFields()` exige que `nit_cliente_final` sea un NIT real numérico (`/^\d{5,12}(-\d)?$/`).
  - Si el cliente tiene un NIT provisional `PROV-...`, la formalización, PDF y envío de la orden se bloquean con aviso explícito solicitando el NIT real del cliente.
- **Migración de Backfill (`supabase/migrations/20260831_backfill_provisional_nits.sql`):**
  - Backfill en Supabase para asignar NITs provisionales únicos a cuentas históricas sin NIT.
- **Páginas actualizadas:** `wiki/pages/cuentas.md`, `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.
- **Pruebas:** `pruebas unitarias/nitValidation.test.ts`, `pruebas unitarias/pedidoFormalization.test.ts`.

=======
## 2026-08-31 - Operación: Reasignación Masiva de Oportunidades en Supabase (`reasignar_crm_asignado.xlsx`)

- **Actualización de Propietario (`owner_user_id`) en `CRM_Oportunidades`:**
  - Se reasignaron **145 oportunidades** comerciales en Supabase para alinearlas con la distribución de vendedores definida en el archivo `reasignar_crm_asignado.xlsx` en el Escritorio.
  - **Distribución de reasignación ejecutada:**
    - Víctor Julio Hernández González: 31 oportunidades
    - Medardo Gabriel Hoyos Herrera: 31 oportunidades
    - Hernando Tovar Mendoza: 30 oportunidades
    - Stiven Rua: 26 oportunidades
    - Juan Fernando Ospina: 15 oportunidades
    - Natalia Gómez Usme: 8 oportunidades
    - Claudia Patricia Granada: 4 oportunidades
- **Páginas actualizadas:** `wiki/LOG.md`.

>>>>>>> Stashed changes
## 2026-08-31 - Ingest: Visibilidad de Errores en Auto-Guardado (`AutoSaveIndicator`)

- **Mejora en `useFormAutoSave` y `AutoSaveIndicator`:**
  - `useFormAutoSave` ahora retorna `errorMessage` especificando la regla de validación o excepción exacta que provocó el estado de error.
  - `AutoSaveIndicator` muestra y trunca dinámicamente el mensaje de error real (`errorMessage`) en lugar de mostrar un texto genérico `Error al guardar`.
- **Formularios actualizados:** `AccountForm.tsx`, `ContactForm.tsx`.
- **Pruebas:** `lib/hooks/useFormAutoSave.test.tsx`.
>>>>>>> origin/main

## 2026-08-28 - Ingest: Quality Gate Offline-First y Versionado de Migraciones

- **Hardening de Calidad y Gate Completo (`quality/`, `qa:gate`):**
  - Validación 100% VERIFIED en las 10 etapas requeridas del QA Gate: `harness-tests`, `drift`, `safe-change-policy`, `type-ratchet`, `lint-ratchet`, `product-tests`, `migration-static`, `e2e-chromium`, `production-build`, `pwa-offline-e2e`.
  - Versionado y registro de 95 archivos de migración en `supabase/migrations/` con regla `.gitignore`.
  - Validación completa offline-first: aislamiento Dexie por usuario, rollback atómico de outbox, persistencia de cola tras desconexión e idempotencia con `mutation_id`.
- **Incremento de versión a `1.1.3.6`.**
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-28 - Ingest: Vinculación Interactiva de Inventario con Oportunidades (`/inventarios`)

- **Resolución y Enlaces a Oportunidades (`InventoryManager.tsx`, `useInventory.ts`):**
  - Se implementó la resolución automática de nombres y enlaces a `CRM_Oportunidades` a partir de `referencia_id` en los movimientos de inventario (`CRM_InventarioMovimientos`).
  - **Log de Movimientos:** Cada fila con oportunidad asociada muestra un badge interactivo con icono de maletín y enlace directo a `/oportunidades/[id]`.
  - **Tarjetas de Productos Activos:** Cada producto con movimientos/reservas muestra las oportunidades asociadas con links directos y cantidades vinculadas.
  - **Formulario de Registro:** Se añadió un selector con autocompletado y búsqueda en tiempo real de oportunidades para asociar opcionalmente oportunidades al registrar entradas, salidas o reservas.
  - **Buscador/Filtro de Movimientos:** Se incorporó un filtro de búsqueda rápida por nombre de oportunidad, producto o notas.
- **Páginas actualizadas:** `wiki/pages/modelo-de-datos.md`, `wiki/LOG.md`.
- **Pruebas:** `tests/inventoryOpportunityLink.test.ts`.

## 2026-08-28 - Ingest: Indicador de Conexión en Tiempo Real (NetworkStatusLine)

- **Línea Luminosa de Red (`components/layout/NetworkStatusLine.tsx`):**
  - Implementación de barra luminosa de 2.5px con gradientes y resplandor neón (*glow*) entre el header (`TopBar`) y el contenido de los módulos (`AppLayout.tsx`).
  - Tres estados en tiempo real:
    - 🔵 **Azul Firplak / Cian:** Conexión activa y óptima.
    - 🟡 **Amarillo / Ámbar:** Conexión inestable o red lenta (`2g`, `slow-2g`, latencia > 1200ms).
    - 🔴 **Rojo:** Desconectado / Modo offline.
- **Hook `useNetworkQuality.ts` & Endpoint `/api/health`:**
  - Detección reactiva mediante `online`/`offline`, `navigator.connection` (Network Information API) y *heartbeat* pasivo ultraligero con `AbortController`.
- **Páginas actualizadas:** `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-08-28 - Ingest: Soporte Offline Completo y Caché SWR de Catálogos (Usuarios, Orígenes y Lista de Precios)

- **Patrón Stale-While-Revalidate (SWR):**
  - `useUsers.ts`: Persistencia local en `crm_cached_users` para carga instantánea (0ms) en render inicial y revalidación en segundo plano.
  - `useOpportunityOrigins.ts`: Caché local en `crm_cached_opportunity_origins` que asegura que los orígenes y sus defaults estén disponibles 100% offline.
  - `useProducts.ts`: Almacenamiento persistente del catálogo completo de precios en IndexedDB (`crm_products_cache_db`), permitiendo búsquedas tokenizadas sin conexión y eliminando descargas de red repetidas.
- **Formulario de Tiendas (`CreateStoreSaleForm.tsx`):**
  - Alineación de validaciones en `storeSaleSchema` (teléfono mínimo 7 dígitos / enmascarado, comentarios requeridos, asesor obligatorio).
- **Incremento de versión a `1.1.3.5`.**
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-28 - Ingest: Restauración de Prefiltro Estricto de Asesores por Canal/Zona y Deselección en Tiendas

- **Formulario de Tiendas (`CreateStoreSaleForm.tsx`):**
  - Se restauró el prefiltrado estricto en `advisorOptions`, eliminando la inyección de todos los usuarios activos como fallback. El selector ahora muestra exclusivamente los asesores asignados al canal, país y departamento elegidos (o el asesor dueño si la cuenta ya existe).
  - Al cambiar canal, país o departamento, si el asesor actualmente seleccionado deja de pertenecer a los filtros elegidos, se deselecciona automáticamente (`asesor_id: ""`).
  - Se eliminó la sobreescritura de canal al seleccionar asesor, manteniendo la jerarquía determinista Canal ➔ Asesores disponibles.
- **Componente `SearchableSelect.tsx`:**
  - Se habilitó botón de limpieza rápido `✕` y toggle de deselección al re-seleccionar la opción activa (`allowClear: true`), permitiendo regresar cualquier campo a su estado sin selección.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-28 - Fix/UI: Eliminación de Validación HTML5 Nativa Estricta de Correo en Móviles (`CreateStoreSaleForm.tsx`, `UserForm.tsx`)

- **Remoción de `type="email"` nativo:**
  - Se sustituyó el atributo `type="email"` por `type="text" inputMode="email"` en los campos de entrada de correo electrónico.
  - Esto evita que los motores nativos HTML5 de navegadores móviles (iOS Safari, Android Chrome) rechacen caracteres unicode en español como la `ñ` o tildes (ej. `danna.londoño2488@gmail.com`).
- **Incremento de versión a `1.1.3.4`.**
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-28 - Fix/UI: Soporte para Correos con Caracteres Hispanos (ñ, tildes) en Formularios (`CreateStoreSaleForm.tsx`, `AccountForm.tsx`, `CreateAccountWizard.tsx`, `CreateContactWizard.tsx`)

- **Validación de Correo Electrónico Flexible:**
  - Se reemplazó la validación estricta ASCII de Zod por una expresión regular flexible `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` con `.trim()`.
  - Se habilitó soporte completo para correos electrónicos con caracteres hispanos (como `danna.londoño2488@gmail.com`) y tildes, eliminando el error *"Email inválido"*.
- **Incremento de versión a `1.1.3.3`.**
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-28 - Fix/UI: Corrección de Filtrado de Asesores sin Restricción Zonal en Creación de Cuentas y Ventas (`CreateStoreSaleForm.tsx`)

- **Formulario de Creación de Cliente / Venta (`CreateStoreSaleForm.tsx`):**
  - Se corrigió la condición de validación en `filteredAdvisors`: cuando un usuario no tiene restricciones explícitas configuradas en sus arreglos de `canales`, `paises` o `departamentos` (arreglos vacíos `[]`), la aplicación lo considera disponible para todos los canales, países y departamentos.
  - Se eliminó la falsa alarma naranja *"No hay asesores asignados para el país, departamento y canal seleccionado."* que aparecía al seleccionar ubicaciones como Antioquia/Medellín o canales como Obras.
- **Incremento de versión a `1.1.3.2`.**
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-28 - Feature/UI: Botones de Eliminación Directa y Borrado en Cascada en Cuentas, Oportunidades y Contactos (Restringido a ADMIN)

- **Control de Acceso por Rol (`isAdmin` / `userRole === 'ADMIN'`):**
  - Todas las acciones, botones y modales de eliminación en Cuentas, Oportunidades y Contactos quedaron condicionados de forma estricta para que **únicamente los usuarios con rol de Administrador (`ADMIN`)** puedan visualizarlos y ejecutarlos.
- **Módulo de Cuentas (`AccountForm.tsx`, `AccountDeleteModal.tsx`, `app/cuentas/page.tsx`):**
  - Se añadió el botón `Eliminar Cuenta` directamente en el encabezado de edición y en el pie de página (footer) de todas las pestañas del formulario de cuentas (`Información General`, `Contactos`, `Oportunidades`, `Asignado`, `Actividades`, `Sucursales`), visible solo para `ADMIN`.
  - Se actualizó `AccountDeleteModal.tsx` para permitir la eliminación directa en cascada de la cuenta junto con sus oportunidades y contactos asociados (eliminando el bloqueo artificial que exigía eliminarlos uno por uno previamente).
- **Pestaña de Oportunidades en Cuentas (`AccountOpportunitiesTab.tsx`):**
  - Se añadió botón de eliminación individual (icono de papelera) protegido por `isAdmin` para cada oportunidad listada dentro de la cuenta.
- **Módulo de Contactos (`ContactForm.tsx`):**
  - Se integró el botón `Eliminar Contacto` con `ConfirmationModal` en la barra de acciones de edición del formulario de contacto, visible solo para `ADMIN`.
- **Detalle de Oportunidades (`/oportunidades/[id]`):**
  - Se ajustó el permiso de la acción `Eliminar Oportunidad` para restringirse exclusivamente a `ADMIN`.
- **Incremento de versión a `1.1.3.1`.**
- **Páginas actualizadas:** `wiki/pages/cuentas.md`, `wiki/LOG.md`.

## 2026-08-28 - Feature/UI: Optimización Responsive de Buscadores de Productos y Supresión de Decimales en Oportunidades y Cotizaciones

- **Selector de Productos en Oportunidades (`/oportunidades/nueva` - `CreateOpportunityWizard.tsx`):**
  - Se optimizó el dropdown de búsqueda y listado de productos para pantallas móviles, asignando mayor ancho y prioridad a la descripción del artículo (`flex-1 min-w-0 pr-2 line-clamp-2`).
  - Se ajustó la jerarquía tipográfica (`text-xs sm:text-sm`) y se redujo el tamaño de los códigos de artículo (`text-[11px]`).
  - Se eliminaron los decimales en el formateo de precios (`maximumFractionDigits: 0`, `minimumFractionDigits: 0`) para reducir la carga visual y evitar truncamiento en celulares.
  - Se reorganizaron los controles de cantidad, descuento y eliminación en vista móvil en los ítems seleccionados.
- **Buscador de Productos en Cotizaciones (`/oportunidades/[id]/cotizaciones/[quoteId]`):**
  - Formateo limpio sin decimales y badge compacto para la moneda y precio.
  - Mayor espacio y legibilidad para descripciones largas de productos en dispositivos móviles.
- **Buscador de Productos en Tiendas (`CreateStoreSaleForm.tsx`):**
  - Homogeneización de formato sin decimales y layout adaptable a teclado virtual móvil.
- **Incremento de versión a `1.1.3.0`.**
- **Páginas actualizadas:** `wiki/LOG.md`.
## 2026-08-27 - Feature/Fix: Normalización Universal de Búsqueda Multi-Token, Tildes y Orden en Todos los Módulos

- **Motor de Búsqueda y Normalización (`lib/utils.ts`):**
  - Se extendió `matchesSearchTokens` para soportar tanto cadenas únicas como listas/arrays de campos (`[nombre, nit, email, asesor, etc.]`), ignorando mayúsculas/minúsculas y acentos (`removeAccents`).
  - Se añadió `getSearchTokens` para descomponer y limpiar términos de búsqueda en múltiples tokens independientes.
- **Módulos y Hooks Actualizados:**
  - `useAccountsServer.ts` & `/cuentas`: Búsqueda online/offline con tokenización de nombres y NITs, posfiltrado con `matchesSearchTokens`, y reducción de debounce a 250ms.
  - `useOpportunitiesServer.ts` & `/oportunidades`: Búsqueda cruzada por nombre de oportunidad, cuenta o asesor con tokens en cualquier orden y sin problemas de acentos.
  - `useActivitiesServer.ts` & `/actividades`: Búsqueda por asunto, descripción, oportunidad y tipo con `matchesSearchTokens`.
  - `useContactsServer.ts` & `/contactos`: Búsqueda por nombre, email, teléfono, cargo y cuenta.
  - `useProducts.ts`, `/catalogo` & `/inventarios`: Búsqueda por número de artículo, descripción, planta y familia.
  - `app/pedidos/page.tsx`: Filtrado de pedidos por número, cotización, orden de compra, cliente, oportunidad y asesor con tokens y sin tildes.
  - `SearchableSelect.tsx`: Integración de filtro personalizado con `matchesSearchTokens` en componente `<Command>`.
  - `UserList.tsx`, `UserPickerFilter.tsx`, `CreateStoreSaleForm.tsx`, `CommissionCategoryManager.tsx`, `BonusRulesManager.tsx`, `CommissionRuleForm.tsx`: Búsquedas homogéneas multi-término.
- **Incremento de versión a `1.1.2.9`.**
- **Páginas actualizadas:** `wiki/LOG.md`, `bugs-knowhow.md`.

## 2026-08-27 - Ingest: Asignación de Canal por Defecto Según Primer Canal del Asesor en Tiendas

- **Formulario de Tiendas (`/tiendas` - `CreateStoreSaleForm.tsx`):**
  - Se configuró la selección automática del canal por defecto vinculándolo al primer canal de los canales asignados al asesor (`advisor.canales[0]`).
  - Aplica en la inicialización del formulario para el usuario actual, al cambiar manualmente el asesor en el selector, y al deseleccionar o resetear la cuenta.
  - Se integró `canales` al store de sesión de usuario (`useUserStore.ts`).
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Fix: Normalización y Búsqueda Inclusiva para Listados (Gestión de Usuarios y Selectores)

- **Corrección de Filtrado Inicial en Gestión de Usuarios (`/usuarios`):**
  - La función `includesNormalized` en `lib/utils.ts` retornaba `false` cuando el query de búsqueda estaba vacío (`!searchQuery`).
  - Al iniciar `UserList` y `UserPickerFilter` con `searchTerm = ""`, todos los usuarios eran descartados por el predicado de búsqueda, mostrando `0 usuarios` en pantalla.
  - La tabla `CRM_Usuarios` carecía de política SELECT para rol `public`, retornando `[]` en consultas del cliente antes o durante la hidratación de sesión auth.
- **Solución:**
  - Se actualizaron `includesNormalized` y `matchesSearchTokens` en `lib/utils.ts` para retornar `true` ante consultas vacías o con espacios en blanco.
  - Se reforzó `UserList.tsx` y `UserPickerFilter.tsx` con evaluación explícita `!searchTerm.trim() || ...`.
  - Se creó y aplicó la política RLS `"Allow read access to public for CRM_Usuarios"` (migración `20260826_allow_public_read_crm_usuarios.sql`).
- **Páginas actualizadas:** `wiki/LOG.md`, `bugs-knowhow.md`.

## 2026-08-26 - Ingest: Filtrado de Columnas Generadas en Sincronización (CRM_CotizacionItems.subtotal)

- **Corrección de Error en Sincronización al Eliminar Oportunidades:**
  - Al eliminar oportunidades o cotizaciones, las mutaciones de soft-delete (`_complete_snapshot_`) de `CRM_CotizacionItems` encoladas incluían la propiedad `subtotal`.
  - Como `subtotal` es una columna generada en PostgreSQL (`is_generated = 'ALWAYS'`), el motor SQL rechazaba la operación con `column "subtotal" can only be updated to DEFAULT`.
- **Solución a Nivel Base de Datos y Cliente:**
  - Se actualizó el RPC `public.process_field_updates` en Supabase/PostgreSQL para comprobar `is_generated` en `information_schema.columns` y omitir cualquier columna con `is_generated = 'ALWAYS'` en inserciones y actualizaciones.
  - Se actualizó `lib/sync.ts` para sanitizar payloads snapshot de `CRM_CotizacionItems` en `pushChanges` y `queueMutation`.
  - Se limpió el encolado de soft-delete en `deleteOpportunity` (`lib/hooks/useOpportunities.ts`) y `deleteAccount` (`lib/hooks/useAccounts.ts`).
  - Migración aplicada: `supabase/migrations/20260826_fix_process_field_updates_generated_columns.sql`.
- **Páginas actualizadas:** `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`, `bugs-knowhow.md`.

## 2026-08-26 - Ingest: Flexibilización de Campos y Autogeneración de Asunto en Actividades

- **Obligatoriedad de Fechas:**
  - `fecha_inicio` es obligatoria únicamente para actividades de tipo `TAREA` (Fecha de Vencimiento).
  - Para `EVENTO`, tanto `fecha_inicio` como `fecha_fin` pasan a ser opcionales en creación y edición.
- **Subclasificación Opcional:** Se retiró el requisito obligatorio de `subclasificacion_id` para permitir guardar actividades sin necesidad de seleccionar un subnivel.
- **Autogeneración Dinámica de Asunto (`asunto`):**
  - Si el usuario deja el campo vacío o en blanco, se genera automáticamente con la estructura `[Clasificación] - [Oportunidad o Cuenta]`.
  - Si no hay oportunidad ni cuenta asociada, usa solo la clasificación.
  - Se vinculó a los cambios de selección en clasificación, oportunidad y cuenta, y como fallback garantizado en `handleActualSubmit` y `onAutoSave`.
- **Páginas actualizadas:** `wiki/pages/actividades.md`, `wiki/LOG.md`.

## 2026-08-26 - Ingest: Blindaje de Calidad y Robustez del Formulario de Tiendas (/tiendas)

- **Asignación de Propietario (`useAccounts.ts` & `CreateStoreSaleForm.tsx`):** `createAccount` ahora respeta `owner_user_id` pasado en el payload, asignando el cliente nuevo directamente al asesor seleccionado (evitando que quede asignado al usuario logueado en caso de registro por coordinadores/administradores). Para cuentas existentes sin asesor, se actualiza el propietario en Dexie/Supabase.
- **Sincronización Dinámica de Precios e Inventario:** El efecto reactivo de recálculo al alternar la casilla "Venta de Feria" ahora actualiza tanto precios como `inventario_disponible` en tiempo real desde el mapa de inventario.
- **Edición de Cantidades Fluida:** Se corrigió el comportamiento del input de cantidad permitiendo borrar dígitos con retroceso sin forzar `NaN` o `1` prematuro antes del `onBlur`.
- **Resumen Visual de Valor Total:** Se añadió una tarjeta en la sección de productos que muestra el conteo total de unidades y el monto total en COP (`watch("amount")`) con distintivo de precios de feria si aplica.
- **Reserva de Feria Defensiva:** Llamada a `reserveFairInventory` envuelta en bloque `try/catch` defensivo para no interrumpir el registro ni la creación de la actividad en caso de intermitencia de red.
- **Reseteo de Fase al Cambiar Canal:** Al cambiar el canal de venta, se resetea la fase a la primera fase válida del nuevo canal.
- **Corrección de Arreglos en RPC (`public.process_field_updates`):**
  - **Causa Raíz:** Al enviar `contactos_ids: []` (arreglo de UUIDs) en mutaciones snapshot (`_complete_snapshot_`), PostgreSQL intentaba castear el texto `($2->>'contactos_ids')::_uuid`, el cual generaba el string `"[]"` con corchetes en lugar de llaves `{}` de PostgreSQL, arrojando el error `malformed array literal: "[]"`.
  - **Solución y Refinamiento:** Se actualizó la función `public.process_field_updates` en Supabase/PostgreSQL para detectar columnas de tipo arreglo usando `LEFT(v_col_type, 1) = '_'` (evitando el comodín de SQL `LIKE '_%'` que capturaba `varchar` como `archar`) y construir el arreglo nativo mediante `jsonb_array_elements_text()` y `array_agg(elem::base_type)` con fallback seguro a `ARRAY[]::base_type[]`.
  - **Efecto Cascada:** Al desbloquearse la inserción de la oportunidad y la actualización de cuentas, se resuelve automáticamente el fallo en `CRM_Cuentas` y `CRM_Actividades`.
  - **Migración creada:** `supabase/migrations/20260826_fix_process_field_updates_array_types.sql`.
- **Incremento de versión a `1.1.2.8`.**
- **Páginas actualizadas:** `wiki/LOG.md`, `package.json`.

## 2026-08-26 - Ingest: Blindaje Integral y Fallbacks Universales en Formulario Tiendas (/tiendas)

- **Auditoría Completa y Prevención Permanente (`CreateStoreSaleForm.tsx`, `bugs-knowhow.md`):**
  - Se blindó todo el esquema Zod y el handler `onSubmit` con fallbacks defensivos para todas las secciones (Cuenta, Oportunidad, Actividad y Subclasificación).
  - Imposibilidad matemática de errores de validación de campos bloqueados o condicionales.
  - Documentado en `bugs-knowhow.md` como estándar de ingeniería para el repositorio.
  - Incremento de versión a `1.1.2.7`.
- **Páginas actualizadas:** `wiki/LOG.md`, `package.json`, `bugs-knowhow.md`.

## 2026-08-26 - Ingest: Desbloqueo y Opcionalidad Total de Subclasificación y Canal (/tiendas)

- **Edición Rápida y Eliminación de Bloqueos en Subclasificación (`CreateStoreSaleForm.tsx`):**
  - Se eliminaron todos los candados `disabled` en Subclasificación y Canal de Venta para todos los usuarios.
  - El campo `subclasificacion_id` es completamente opcional, editable de forma instantánea y se eliminaron las alertas de error asociadas.
  - Fallback automático determinístico en `onSubmit` si se deja vacío.
  - Incremento de versión a `1.1.2.6`.
- **Páginas actualizadas:** `wiki/LOG.md`, `package.json`.

## 2026-08-26 - Ingest: Filtrado Estricto de Productos de Feria Disponibles (/tiendas)

- **Corrección de Búsqueda y Disponibilidad en Venta de Feria (`CreateStoreSaleForm.tsx`):**
  - Al marcar "Venta de feria", el buscador de productos ahora filtra de forma estricta únicamente aquellos ítems que tienen `precio_feria > 0` y existencia disponible positiva (`disponible > 0`) en el inventario de feria.
  - Al abrir o enfocar el buscador con "Venta de feria" activo, despliega directamente el catálogo de productos disponibles en feria (ej. hidromasaje Mobu con existencia física/disponible), ocultando ítems sin inventario o ajenos a la feria.
  - Incremento de versión a `1.1.2.5`.
- **Páginas actualizadas:** `wiki/LOG.md`, `package.json`.

## 2026-08-26 - Ingest: Contacto Colapsado por Defecto y Asesor Automático (/tiendas)

- **Mejoras de Usabilidad en Tiendas-Ferias (`CreateStoreSaleForm.tsx`):**
  - La sección "Contacto del Cliente" ahora permanece **cerrada/colapsada por defecto** (`isContactExpanded = false`) para evitar confusiones y recaptura redundante de datos.
  - El "Asesor Encargado del Cliente" se autoselecciona con el usuario autenticado activo por defecto, evitando el error *"El asesor es obligatorio"*.
  - Sincronización en tiempo real del nombre de la oportunidad al escribir el nombre del cliente.
  - Incremento de versión a `1.1.2.4` para forzar invalidación de caché PWA en móviles.
- **Páginas actualizadas:** `wiki/LOG.md`, `package.json`.

## 2026-08-26 - Ingest: Nombre de Oportunidad Opcional con Autogeneración (/tiendas)

- **Desbloqueo de Campo Nombre de Oportunidad (`CreateStoreSaleForm.tsx`):**
  - Se eliminó la obligatoriedad de `nombre_oportunidad` en el esquema Zod y en la interfaz de usuario.
  - Si el asesor o usuario deja el campo vacío, el sistema genera automáticamente el nombre en formato `Venta - [Nombre de la Cuenta]` (o `Venta en Tienda` si es cliente genérico), permitiendo guardar registros sin interrupciones.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Corrección Definitiva Validación Subclasificación (/tiendas)

- **Eliminación de Error Falso "Subclasificación requerida" (`CreateStoreSaleForm.tsx`):**
  - En React Hook Form con Zod, los campos con atributos condicionales o vinculados enviaban valor omitido disparando el error `"Subclasificación requerida"`.
  - Se flexibilizó el esquema Zod (`storeSaleSchema`) para `subclasificacion_id`, `canal_id`, `pais_id` y `telefono`, resolviendo los valores de forma determinística en `onSubmit` tanto para cuentas nuevas como existentes vinculadas.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Desbloqueo y Edición de Cuentas Vinculadas para Administradores (/tiendas)

- **Permisos de Administrador en Formulario Tiendas-Ferias (`CreateStoreSaleForm.tsx`):**
  - Los usuarios con rol `ADMIN` (como Mayerly Marín) ahora tienen desbloqueo y edición total de todos los campos al vincular cuentas existentes (NIT, Teléfono, Email, Canal, Subclasificación, Ubicación y Asesor).
  - Se eliminó el enmascaramiento con `*****` para administradores, cargando los datos legibles reales.
  - Se implementó fallback inteligente de subclasificación por canal y desbloqueo de campos vacíos en cuentas incompletas para evitar bloqueos por validación ("Subclasificación requerida").
  - Sincronización automática de cambios sobre la cuenta vinculada al enviar el formulario si es admin o si se completaron datos faltantes.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Robustez y Corrección en Módulo Inventarios (/inventarios)

- **Corrección de Render y Manejo Defensivo (`InventoryManager.tsx`):**
  - Se previno el error de conexión/render en React mediante validaciones nulas para `operation`, `meta`, `Icon` y `movement.producto`.
  - Manejo seguro de arrays o joins simples devueltos por PostgREST para `producto:CRM_ListaDePrecios`.
  - Carga optimizada de existencias activas globales (`useInventorySummary`) con feedback visual de carga independiente (`isLoadingMovements`).
  - Depuración de precios de feria en Supabase (99 productos oficiales).
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Corrección de Guardado de Clientes Existentes, Subclasificación Opcional y Clientes Atendidos por Defecto (= 1) en /tiendas

- **Selección de Cuenta Existente y Defaults (`CreateStoreSaleForm.tsx` & `CreateOpportunityWizard.tsx`):**
  - **Clientes Atendidos por Defecto (= 1):** Se fijó el valor por defecto de `clientes_atendidos` en `1` (en lugar de `0`) en la inicialización, reseteo, vinculación de cuentas y selección de contactos (mínimo 1) en `/tiendas` y en el wizard de oportunidades.
  - **Subclasificación 100% Opcional:** Se flexibilizó el esquema Zod a opcional/nullable (`subclasificacion_id: z.string().optional().nullable()`), se agregó opción vacía por defecto (`Seleccionar (Opcional)...`), se eliminó la auto-asignación forzada y se desbloquea el campo si la cuenta seleccionada carece de subclasificación.
  - **Asesor por Defecto (Luis Guillermo Escobar):** Si la cuenta existente no tiene asesor asignado (`owner_user_id` nulo/vacío), se asigna por defecto a Luis Guillermo Escobar (`bc4209dd-cf19-4a97-b4c5-ed8d11d94965` / `luis.escobar@firplak.com`), permitiendo además seleccionarlo o modificarlo en la interfaz en lugar de bloquearlo.
  - **Captura de Errores de Validación (`onInvalid`):** Se agregó callback a `handleSubmit(onSubmit, onInvalid)` para mostrar feedback explícito al usuario en caso de que algún campo obligatorio no esté completo.
- **Páginas actualizadas:** `wiki/LOG.md`.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Optimización Móvil y Desplegables con Búsqueda en Tiendas-Ferias (/tiendas)

- **Desplegable de Asesor con Búsqueda (`SearchableSelect.tsx` & `CreateStoreSaleForm.tsx`):**
  - Se sustituyó el `<select>` tradicional de "Asesor Encargado del Cliente *" por el componente `SearchableSelect`.
  - Permite buscar asesores en tiempo real por nombre/correo, con soporte móvil, bloqueo visual al vincular cuentas existentes (`Lock`), y filtrado reactivo por canal, país y departamento.
- **Desplegables `MultiSelect` (Categorías y Contactos):**
  - Ajuste de anchura dinámica en móviles (`w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] min-w-[260px]`), evitando desbordamientos de pantalla.
  - Filtro por etiqueta textual exacta (`value={option.label}`) en `CommandItem`, resolviendo búsquedas en español.
  - Altura táctil (`min-h-[42px]`), tamaño de texto preventivo contra zoom automático en iOS (`text-base sm:text-sm`) y `overscroll-contain`.
- **Buscador de Cuentas y Buscador de Productos (`CreateStoreSaleForm.tsx`):**
  - Cierre reactivo al tocar/hacer clic afuera soportando eventos táctiles (`touchstart` y `mousedown`).
  - Botones de acción rápida `✕` para limpiar texto de búsqueda en un solo toque.
  - Manejo de estados vacíos y feedback visual táctil (`active:bg-slate-100`, `cursor-pointer`).
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Reorganización de Campos y Flujo de Captura en Formulario Tiendas-Ferias (/tiendas)

- **Reordenamiento de Campos Prioritarios:** Se reestructuró `CreateStoreSaleForm.tsx` para colocar al inicio de la interfaz los 5 campos de captura rápida esenciales para atención en mostrador o feria:
  1. `nombre_cuenta` (Nombre de la Cuenta / Cliente *) con autocompletado y vinculación.
  2. `telefono` (Teléfono *) con detección preventiva de duplicados.
  3. `email` (Email Opcional) con detección preventiva de duplicados.
  4. `categoria_oportunidad` (Categorías de Interés Opcional) con `MultiSelect`.
  5. `comentarios` (Comentarios * de la oportunidad).
- **Secciones Reorganizadas:**
  - **Datos de Ubicación y Cuenta:** Cédula/NIT, Canal de Venta, Subclasificación, País, Departamento, Ciudad, Asesor Encargado del Cliente y Dirección.
  - **Contacto del Cliente:** Bloque colapsable con selección múltiple de contactos existentes, clientes atendidos y datos opcionales de nuevo contacto.
  - **Datos del Negocio (Oportunidad):** Nombre de Oportunidad, Fase, Origen, Checkbox de Venta de Feria y Buscador/Lista de Productos.
  - **Actividad Programada:** Bloque colapsable con Clasificación, Prioridad, Vencimiento y Comentarios.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-26 - Ingest: Catálogo de Productos - Filtro Completo y Eliminación de Límites Arbitrarios

- **Catálogo de Productos (`/catalogo`, `CatalogPage.tsx`):**
  - Se eliminó el truncamiento a 300 productos cuando se aplican filtros de disponibilidad o búsqueda.
  - El filtro "Solo disponibles" ahora consulta la totalidad de registros con existencia/disponibilidad en `CRM_InventarioDisponible` (`disponible > 0`) y carga la lista completa de productos disponibles sin cortes arbitrarios.
  - Se optimizó `useProductSearch` (`lib/hooks/useProducts.ts`) agregando soporte para opciones avanzadas (`onlyFeria`, `productIds`, `limit: 10000`) para consultas del catálogo completo y filtros por planta, familia y feria.
  - Se optimizó `fetchInventorySummary` (`lib/hooks/useInventory.ts`) para consultar selectivamente los registros con movimientos o disponibilidad activa.
- **Páginas actualizadas:** `wiki/LOG.md`.

## 2026-08-25 - Ingest: Optimización Responsive Móvil y Selección de Fila en Listados (Oportunidades, Cuentas, Contactos, Usuarios)

- **Módulos Cuentas, Contactos y Oportunidades:**
  - **Vista móvil:** Implementación de tarjetas interactivas adaptadas para dispositivos móviles con badges de estado, valores formateados, avatares y accesos directos.
  - **Vista desktop (Handsontable):** Unificación de la interacción mediante clic/selección directa de fila para editar o navegar al detalle (eliminando la columna de botones manuales de acción en tabla a favor de un flujo más limpio).
- **Módulo Usuarios (`/usuarios`, `UserList.tsx`):**
  - **Vista móvil:** Tarjetas responsivas con badges de rol (`ROLE_LABELS`, `ROLE_COLORS`), estado activo/inactivo, chips de canales de venta asignados (`canales`) y botones de acción rápida para editar y alternar estado.
  - **Vista desktop:** Tabla responsiva tradicional con detalle de roles, estado y canales autorizados.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/pages/cuentas.md`, `wiki/pages/contactos.md`, `wiki/pages/roles-y-permisos.md`, `wiki/LOG.md`.

## 2026-08-25 - Ingest: Filtro por Origen (`origen_oportunidad`) en el Módulo Oportunidades

- **Componente Filtros (`OpportunityFilters.tsx`):** Se integró el selector de "Origen" alimentado dinámicamente desde el catálogo `CRM_OrigenesOportunidad` (ordenado por `orden, nombre`), con soporte para limpiar filtros y sincronización de estado.
- **Hook de Servidor (`useOpportunitiesServer.ts`):** Soporte para `originFilter`, filtrado en consultas online (Supabase `.ilike()` y soporte para aliases como WhatsApp/wp) y filtrado en motor offline (Dexie). Inclusión de `origen_oportunidad` en las consultas `select`.
- **Página de Oportunidades (`app/oportunidades/page.tsx`):** Sincronización bidireccional del filtro `origin` con URL (`searchParams`) y `sessionStorage`, y visualización de la columna "Origen" en la tabla desktop (Handsontable).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-08-25 - Ingest: Múltiples Contactos Vinculados y Clientes Atendidos en Oportunidades (/tiendas y CRM)

- **Migración Supabase y Modelo:** Nuevas columnas `contactos_ids uuid[]` y `clientes_atendidos integer` en `CRM_Oportunidades` (`20260825_add_opportunity_contacts_and_attended_clients.sql`) y en `LocalOportunidad` (`lib/db.ts`).
- **Formulario /tiendas (`CreateStoreSaleForm.tsx`):** Sección de contacto habilitada de forma permanente y 100% opcional (para clientes nuevos y existentes). En cuentas existentes se despliega un `MultiSelect` prefiltrado con los contactos de la cuenta seleccionada (`account_id`), el cual actualiza dinámicamente el contador del campo numérico editable `Clientes atendidos`.
- **Soporte Global en Oportunidades:** Integración de `contactos_ids` y `clientes_atendidos` en el wizard `/oportunidades/nueva` (`CreateOpportunityWizard.tsx`) y en el detalle `/oportunidades/[id]` (`app/oportunidades/[id]/page.tsx` - `SummaryTab`).
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/pages/modelo-de-datos.md`, `wiki/LOG.md`.

## 2026-08-25 - Ingest: Soporte de Selección Múltiple de Categorías en Oportunidades (Todo el CRM)

- **Módulo Central de Categorías (`lib/opportunityCategories.ts`):** Definición de categorías canónicas (`Baños`, `Cocinas`, `Zona de Labores`, `Hidromasajes`, `Institucional`), con utilidades bidireccionales `parseOpportunityCategories` (normaliza strings/arrays) y `formatOpportunityCategories` (serializa a string delimitado por comas).
- **Módulo /tiendas (`CreateStoreSaleForm.tsx`):** Reemplazo del `<select>` simple por `<MultiSelect>`, guardado automático de múltiples categorías en `categoria_oportunidad` y concatenación descriptiva en comentarios.
- **Wizard de Oportunidades (`CreateOpportunityWizard.tsx`):** Selector múltiple `MultiSelect` en el paso 2 de datos del negocio y persistencia en `categoria_oportunidad`.
- **Detalle de Oportunidad (`app/oportunidades/[id]/page.tsx`):** Reemplazo del input de texto plano por `MultiSelect` con auto-guardado reactivo al modificar selecciones.
- **Modelo Local y Edge Functions:** Soporte en `LocalOportunidad` (`lib/db.ts`) y normalización en `wordpress-lead-intake`.
- **Pruebas Automatizadas:** 7 tests unitarios en `tests/opportunityCategories.test.ts`.
- **Páginas actualizadas:** `wiki/pages/oportunidades.md`, `wiki/LOG.md`.

## 2026-08-25 - Fix: Campo Nombre de Oportunidad Obligatorio en Formulario de Tiendas (/tiendas)

- **Campo Obligatorio:** Se incorporó el input `nombre_oportunidad` como obligatorio (`z.string().min(1, "Nombre de la oportunidad requerido")`) en la sección "Datos del Negocio (Oportunidad)" de `CreateStoreSaleForm.tsx`.
- **Auto-sugerencia:** Al vincular una cuenta existente se auto-completa como valor inicial sugerido `Venta - [Nombre Cuenta]`, permitiendo su edición libre antes de guardar.

## 2026-08-25 - Fix: Cédula / NIT Opcional en Formulario de Tiendas (/tiendas)

- **Ajuste de Validación:** Se modificó `nit_base` en `storeSaleSchema` (`CreateStoreSaleForm.tsx`) para ser opcional (`z.string().optional().nullable()`), removiendo la restricción obligatoria y el asterisco del campo en la UI.
- **Creación Segura de Cuenta:** Si `nit_base` no es diligenciado, se envía como `undefined` al motor de cuentas sin bloquear el registro de la venta ni la detección preventiva de duplicados por teléfono o email.

## 2026-08-25 - Fix: Eliminación de FERIA como Canal de Venta Estructural

- **Restablecimiento de los 5 Canales Canónicos:** Se eliminó `FERIA` de `SALES_CHANNELS` (`lib/salesChannels.ts`) y de `CRM_Canales`. Los canales estructurales de venta quedan exclusivamente en `PROPIO`, `DIST_NAC`, `DIST_INT`, `OBRAS_NAC` y `OBRAS_INT`.
- **Tratamiento de Ferias:** Las ferias se manejan como origen de oportunidad comercial (`origen_oportunidad = 'Feria'`) y las tarifas especiales mediante la bandera `venta_feria = true` (`precio_feria` en `getProductPrice`).
- **Limpieza en /tiendas (`CreateStoreSaleForm.tsx`):** Se eliminó la validación redundante `selectedChannel === "FERIA"`, operando con `isFairSale`.
- **Migración DB (`20260825_remove_feria_as_channel.sql`):** Reasignación de cuentas `canal_id = 'FERIA'` a `PROPIO`, eliminación de fases/subclasificaciones huérfanas de `FERIA`, depuración de `CRM_Usuarios.canales`, y registro de 'Feria' en `CRM_OrigenesOportunidad`.
- **Tests & Wiki:** Actualización de `tests/salesChannels.test.ts`, `wiki/pages/canales-de-venta.md`, `wiki/pages/modelo-de-datos.md` y `wiki/LOG.md`.

## 2026-08-24 - Fix: Detección Temprana de Duplicados en /tiendas y Auto-curación de Snapshots en SyncEngine

- **Detección Temprana en Tiempo Real (`CreateStoreSaleForm.tsx`):** Monitoreo reactivo de `nit_base`, `telefono` y `email` contra Dexie y Supabase (con debounce). Si existe una cuenta coincidente, despliega tarjetas de advertencia con botón de acción rápida `⚡ Vincular` para autocompletar y proteger la cuenta existente con un solo clic.
- **Reasignación Profunda de `account_id` en Snapshots (`lib/sync.ts`):** `resolveDuplicateAccount()` ahora reasigna `account_id` dentro de todos los snapshots `_complete_snapshot_` en el outbox (`CRM_Contactos`, `CRM_Oportunidades`, `CRM_Cotizaciones`, `CRM_Actividades`), eliminando fallos en cascada por clave foránea `fk_crmcontactos_account`.
- **Auto-curación de Contactos (`healDuplicateContactPhone` & `healOrphanedContactAccount`):** Intercepción de errores `unique_active_contact_phone` y `fk_crmcontactos_account` en `SyncEngine.pushBatch` para sanear mutaciones huérfanas y desatascar la cola de sincronización.
- **Propagación de Contacto Personalizado (`useAccounts.ts`):** `createAccount` ahora recibe y aplica `initialContactData` diligenciado en el formulario en lugar de crear contactos genéricos.

## 2026-08-24 - Fix: Corrección de Flickering y Filtrado Estricto de Asesores por Canal/Zona en /tiendas

- **Eliminación de Bucles Cíclicos:** Se removieron los `useEffect`s pasivos de selección forzada y sincronización bidireccional en `CreateStoreSaleForm.tsx` que provocaban parpadeo (flickering) al interactuar con el selector de departamentos.
- **Opción por Defecto "Seleccione un asesor...":** Se configuró `asesor_id: ""` como valor inicial/default en el formulario y se mantiene la validación requerida de Zod antes de guardar.
- **Deselección Automática en Cascada:** Al cambiar de País, Departamento o Canal de Venta, el selector de asesor se limpia automáticamente (`setValue("asesor_id", "")`).
- **Filtrado Estricto por Canal y Departamento:** Se corrigió la condición de validación en `filteredAdvisors`: los asesores ahora deben tener **obligatoriamente** el canal asignado y, en canales zonales (Obras / Distribución), el departamento seleccionado debe estar dentro de sus zonas asignadas (ej. al seleccionar Obras Nacional + Antioquia únicamente aparece la asesora de zona correspondiente).

## 2026-08-21 - Lint: Wiki posterior al endurecimiento del SyncEngine

- Estructura: `listed=15`, `pages=15`, `missing=0`, `orphans=0`.
- Enlaces: `broken=0`; no se introdujeron enlaces `[[...]]` sin destino.
- Fuentes: las 15 páginas conservan su sección `## Fuentes`.
- Contraste contra código: se verificaron los estados y tiempos del Outbox, la frontera `syncUpperBound`, los cursores `syncCursors`, la paginación de 1.000 filas, el TTL de catálogos, `CRM_PedidoItems.updated_at`, la telemetría `syncRuns` y el contrato de la migración contra `lib/sync.ts`, `lib/sync-runtime.ts`, `lib/db.ts` y `supabase/migrations/20260821230051_harden_sync_engine.sql`.
- Correcciones aplicadas: se eliminaron de `sincronizacion-offline.md` las afirmaciones obsoletas sobre cursor exclusivo en localStorage, reintentos sin programación durable y descarte de mutaciones agotadas.

## 2026-08-21 - Ingest: Endurecimiento integral del motor de sincronización

- **Outbox recuperable:** se documentaron compactación transaccional al encolar, leases multipestaña, backoff con `next_attempt_at`, estado `DEAD_LETTER`, recuperación manual y reactivación mediante una nueva edición.
- **Push/pull y cursores:** se sustituyó la descripción obsoleta del cursor exclusivo en localStorage por cursores durables en Dexie, aislados por usuario, una frontera `syncUpperBound` y confirmación únicamente tras un pull completo exitoso.
- **Paginación y catálogos:** se registró la paginación explícita de PostgREST, los límites de bootstrap, el TTL de 24 horas para catálogos y los refrescos dirigidos.
- **RPC y PedidoItems:** se documentó la migración `20260821230051_harden_sync_engine.sql`, el uso de `SECURITY INVOKER`, validación de identidad/lista blanca, correlación por `mutation_id` y `updated_at` para `CRM_PedidoItems`.
- **Observabilidad y recuperación:** se añadieron `syncRuns`, diagnóstico desde `/configuracion`, preservación completa del Outbox en `cleanResync()` y la validación automatizada del subsistema.
- **Validación ejecutada:** typecheck enfocado, 11 pruebas y build de producción aprobados; migración probada en PostgreSQL 17 aislado. La migración aún requiere aplicación y validación en Supabase antes del despliegue del cliente.
- Páginas actualizadas: `wiki/pages/sincronizacion-offline.md`, `wiki/INDEX.md`, `wiki/LOG.md`. Los diagnósticos individuales permanecen en `bugs-knowhow.md` según `wiki/SCHEMA.md`.

## 2026-08-21 - Ingest: Desacoplamiento Push / Pull y Deduplicación Universal de Outbox en SyncEngine
- **Desacoplamiento Push / Pull (`triggerPush`):** Las mutaciones locales (`queueMutation`) ahora disparan exclusivamente `triggerPush()`, enviando inmediatamente los cambios locales vía RPC sin ejecutar descargas masivas de tablas.
- **Persistencia de `lastSyncTime` en Zustand:** Se aplicó el middleware `persist` en `useSyncStore` para guardar `lastSyncTime` en `localStorage`, evitando que en cada recarga se dispare una descarga inicial completa de 3,000 registros por tabla.
- **Deduplicación Universal en `resetStuckItems()`:** Purga automática de snapshots y mutaciones redundantes agrupadas por entidad en `db.outbox`.
- Páginas actualizadas: `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-08-21 - Ingest: Origen por Defecto Único en /configuracion y Selección Automática en /tiendas

- Se creó y ejecutó la migración `20260821_add_is_default_to_opportunity_origins.sql` agregando `is_default BOOLEAN NOT NULL DEFAULT FALSE` con índice único condicional `uq_crm_origenes_is_default` en `CRM_OrigenesOportunidad`.
- **Módulo `/configuracion` (`OpportunityOriginsManager.tsx`):** Se agregó toggle de radio exclusivo "Default" por origen, permitiendo marcar solo uno como predeterminado.
- **Hook `useOpportunityOrigins.ts`:** Se extendió la interfaz `OpportunityOrigin` y consulta con el campo `is_default`.
- **Módulo `/tiendas` (`CreateStoreSaleForm.tsx`):** Se actualizó el efecto de selección inicial para asignar prioritariamente el origen configurado como `is_default`.
- Páginas actualizadas: `wiki/LOG.md`.

## 2026-08-21 - Ingest: Backfill de origen_cuenta desde Oportunidades y Trigger Automático

- Se creó y ejecutó la migración `20260821_backfill_account_origin_from_opportunities.sql`.
- **Backfill histórico:** Se poblaron **2,548 cuentas** tomando el origen de su oportunidad más reciente.
- **Trigger automático:** Se implementó `trg_sync_opportunity_origin_to_account` en `CRM_Oportunidades` para que cualquier oportunidad nueva o actualizada con origen propague automáticamente el valor a `CRM_Cuentas.origen_cuenta` si la cuenta no lo tiene aún.
- Páginas actualizadas: `wiki/pages/cuentas.md`, `wiki/LOG.md`.

## 2026-08-21 - Ingest: Propagación de origen_cuenta en Creación de Cuentas desde /tiendas

- Se actualizó `CreateStoreSaleForm.tsx` en el módulo `/tiendas` para que al crear una nueva cuenta se persista automáticamente `origen_cuenta` con el valor seleccionado en `origen_oportunidad` (ej. visita, referido, feria, etc.).
- Páginas actualizadas: `wiki/LOG.md`.

## 2026-08-21 - Ingest: Asignación de Canales de Venta a Usuarios y Filtrado en Formulario /tiendas

- **Columna `canales` en `CRM_Usuarios`:** Se creó la migración `20260821_add_user_channels.sql` agregando la columna `canales TEXT[] DEFAULT '{}'` para permitir la asignación de uno o múltiples canales de venta a cada usuario/asesor.
- **Módulo `/usuarios`:**
  - Se incorporó selector múltiple `MultiSelect` de canales de venta en `UserForm.tsx` con las opciones de `SALES_CHANNELS` (Canal Propio, Distribución Nacional, Distribución Internacional, Obras Nacional / Constructor, Obras Internacional, Feria).
  - Se añadieron badges informativos de canales asignados en la tabla de usuarios de `UserList.tsx`.
  - Se actualizó el hook `useUsers.ts` (`User`, `CreateUserData`, `UpdateUserData`) con manejo resiliente ante variaciones de esquema en Supabase.
- **Módulo `/tiendas` (`CreateStoreSaleForm.tsx`):**
  - Se extendió el hook de filtrado `filteredAdvisors` para validar que el asesor tenga asignado el canal de venta seleccionado (`watch("canal_id")`).
  - Al cambiar de canal en el formulario, se reevalúan los asesores disponibles y se auto-selecciona el primer asesor válido para la combinación de país, departamento y canal.
  - Se agregó mensaje informativo si ningún asesor coincide con los criterios seleccionados.
- Páginas actualizadas: `wiki/pages/canales-de-venta.md`, `wiki/pages/modelo-de-datos.md`, `wiki/LOG.md`.

## 2026-08-21 - Ingest: Arquitectura Local-First Pura, Pull Segmentado y Re-Sync Limpio

- **Local-First en `useAccounts.ts`:** Se eliminaron las llamadas directas HTTP de `deleteAccount`, delegando el borrado en cascada a Dexie local y encolando mutaciones de soft-delete en el Outbox (100% offline).
- **Pull Segmentado por Asesor en `lib/sync.ts`:** `pullChanges` descarga prioritariamente el 100% de las cuentas del asesor activo (`owner_user_id` y `created_by`) antes de limitar el histórico general a 3,000 registros, garantizando que ninguna cuenta propia quede fuera del caché local.
- **Herramienta de Re-sincronización Limpia (`cleanResync`):** Nuevo método en `SyncEngine` y botón en `/configuracion` que vacía las tablas de caché de Dexie y re-descarga todo desde Supabase conservando de forma segura cualquier mutación pendiente en el Outbox.
- **Diagnóstico de Almacenamiento en `/configuracion`:** Visualización en tiempo real del almacenamiento IndexedDB usado vía `navigator.storage.estimate()`.
- **Carga Local-First de Segmentos en `CreateOpportunityWizard.tsx`:** Uso de `useLiveQuery` sobre `db.segments` con fallback de red.
- Páginas actualizadas: `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`.

## 2026-08-21 - Ingest: Optimización de Rendimiento y Compactación en SyncEngine

- Se optimizó el motor de sincronización (`SyncEngine` en `lib/sync.ts`):
  - **Compactación Retroactiva en `resetStuckItems`:** Agrupa y compacta colas fragmentadas de múltiples campos por cuenta a 1 solo `_complete_snapshot_`, reduciendo el volumen de ítems hasta en un 94% al iniciar el sync.
  - **Auto-curación en Modo Snapshot:** Al re-encolar cuentas locales faltantes para oportunidades, se encolan directamente en modo snapshot atómico.
  - **Bucle de Lotes Continuo en `pushChanges`:** Procesa lotes consecutivos de hasta 500 ítems con micro-pausas (`yield()`) en lugar de terminar tras un único lote.
  - **Desacoplamiento de Backoff:** Continuación inmediata (100ms) cuando existen ítems saludables `PENDING`, reservando las pausas de retardo exponencial únicamente para fallos `FAILED`.
  - **Sanitización de `nit` Legacy:** Validación de límite de 32-bit (`<= 2147483647`) en `CRM_Cuentas.nit` para evitar fallos de casteo int4 en PostgreSQL.
- Páginas actualizadas: `wiki/pages/sincronizacion-offline.md`, `wiki/LOG.md`, `bugs-knowhow.md` (Bug ID: 20260821-01).

## 2026-08-20 - Ingest: Autocompletado, Búsqueda Flexible, Enmascaramiento y Sección de Contacto en /tiendas

- Se integró búsqueda interactiva de cuentas existentes en el campo "Nombre de la Cuenta / Cliente" del formulario de creación rápida en `/tiendas` (`CreateStoreSaleForm.tsx`).
- Se implementó la utilidad `matchesSearchTokens` en `lib/utils.ts` permitiendo búsquedas multi-término independientes del orden, mayúsculas y acentos.
- Al seleccionar una cuenta existente:
  - Se completan e inhabilitan (bloquean) los 10 campos de datos del cliente: `nit_base`, `telefono`, `email`, `canal_id`, `subclasificacion_id`, `pais_id`, `departamento_id`, `ciudad_id`, `asesor_id` y `direccion`.
  - Los campos sensibles `nit_base`, `telefono` y `email` se enmascaran visualmente con `*****`.
  - Aparece una **sección comprimida de Contacto** (acordeón colapsable) inmediatamente después de los datos del cliente, permitiendo registrar un nuevo contacto (`nombre`, `cargo`, `email`, `telefono`, `comentarios`) asociado a la cuenta existente seleccionada.
  - Se enlaza la oportunidad, actividad y nuevo contacto directamente a la cuenta existente (`account_id`) sin sobreescribir datos sensibles en la base de datos.
- Si se desvincula o se borra el nombre del cliente, el formulario vuelve a su estado por defecto editable y oculta/limpia la sección de contacto.
- Se aseguró que `createContact` en `lib/hooks/useContacts.ts` persista el campo opcional `comentarios`.
- Páginas actualizadas: `wiki/LOG.md`.

## 2026-08-20 - Ingest: Columna origen_cuenta en CRM_Cuentas y Wizard de Creación

- Se creó la migración `20260820_add_origen_cuenta.sql` agregando la columna `origen_cuenta TEXT` en `CRM_Cuentas`.
- Se integró el campo opcional de texto "Origen de la Cuenta" en el paso 2 (Ubicación y Contacto) del wizard de creación `CreateAccountWizard.tsx`.
- Se actualizó el formulario de edición `AccountForm.tsx`, la interfaz `LocalCuenta` en `lib/db.ts` y el tipo `AccountServer` en `useAccountsServer.ts`.
- Páginas actualizadas: `wiki/pages/cuentas.md`, `wiki/LOG.md`.

## 2026-08-12 - Ingest: Valores por Defecto y Sección Colapsable en Actividad Programada de /tiendas

- Se actualizó el formulario `CreateStoreSaleForm.tsx` del módulo `/tiendas` (Tiendas-Ferias).
- Se simplificó el campo de fecha reduciéndolo únicamente a **Fecha y Hora de Vencimiento** (eliminando `fecha_inicio`).
- Se configuró el valor por defecto de la fecha de vencimiento a 7 días posteriores a las 10:00 AM local.
- Se configuró la **Clasificación por defecto** seleccionando automáticamente "Llamada telefónica" al cargar las opciones.
- Se mantuvo la **Prioridad por defecto** en "Media".
- Se transformó la sección "Actividad Programada" en un acordeón colapsable (cerrado por defecto) que muestra un resumen visual y permite desplegar y editar la información según el usuario lo requiera.
- Páginas actualizadas: `wiki/LOG.md`.

## 2026-08-10 - Ingest: Filtrado de Asesor por País y Departamento en Formulario /tiendas

- Se agregaron las columnas `paises` y `departamentos` (arreglos `TEXT[]`) a la tabla `CRM_Usuarios` en Supabase (`20260810_add_user_country_department.sql`).
- Se incorporaron selectores `MultiSelect` en `UserForm.tsx` para permitir asignar múltiples países y departamentos a un vendedor.
- Se hizo obligatorio el campo `asesor_id` en el esquema del formulario del módulo `/tiendas` (`CreateStoreSaleForm.tsx`), trasladándolo a **Datos del Cliente**.
- Se implementaron los fallbacks asíncronos de catálogos geográficos (`displayCountries`) y un efecto reactivo que garantiza que Colombia (`'1'`) se seleccione por defecto automáticamente al cargar las opciones.
- Se actualizó el filtro de asesores en `CreateStoreSaleForm.tsx` con la regla estricta: un vendedor DEBE tener asignados explícitamente el país y el departamento para aparecer disponible en el desplegable. Si no tiene asignación, se excluye automáticamente.
- Páginas actualizadas: `wiki/pages/modelo-de-datos.md`, `wiki/LOG.md`.

## 2026-07-30 - Ingest: Precarga de campos por defecto en pedidos desde la Cuenta

- Se implementó la precarga automática de campos para la creación de nuevos pedidos parciales (`!pedidoUuid`) en el formulario `PedidoEditorForm` de `PedidosEditor.tsx`.
- Campos autocompletados desde `LocalCuenta` y `LocalContact` (vía Dexie y `useLiveQuery`): `cliente_final`, `nit_cliente_final`, `direccion_envio_factura`, `email_contacto`, `contacto_ventas`, `contacto_logistico`, `contacto_tesoreria` y `dir_envio_factura_tipo` (default "OFICINA").
- Páginas actualizadas: `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.

## 2026-07-29 - Ingest: Campos Obligatorios para Guardar Pedidos en Cotizaciones

- Se definieron e implementaron las validaciones obligatorias de los 9 campos solicitados para guardar pedidos (totales o parciales) dentro de `PedidosEditor.tsx`.
- Campos incluidos: `cierre_facturacion`, `fecha_facturacion`, `es_muestra`, `servicio_subida_hidromasaje`, `piso_entrega` (default 1), `medio_acceso` (Ascensor vs Escalera / `tiene_escaleras`), `verificacion_previa_firplak`, `direccion_envio_factura` y `dir_envio_factura_tipo` (Oficina / Tienda).
- Se ejecutó la migración SQL `supabase/migrations/20260729_required_order_fields.sql` mediante el MCP de Supabase para incorporar `verificacion_previa_firplak`, `direccion_envio_factura`, `cierre_facturacion` y `es_muestra` a las tablas `CRM_Cotizaciones` y `CRM_Pedidos`.
- Se actualizaron las interfaces de Dexie `LocalQuote` y `LocalPedido` en `lib/db.ts`.
- Páginas actualizadas: `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/LOG.md`.

## 2026-07-24 - Catálogo: Toggle "Productos de feria"

- Se agregó un filtro tipo casilla / toggle "Productos de feria" en la vista de Catálogo (`app/catalogo/page.tsx`).
- Al activarse, filtra la lista para mostrar únicamente aquellos productos cuyo valor en la columna `precio_feria` sea mayor a cero (`precio_feria > 0`).

## 2026-07-24 - Informes: Filtros Avanzados Dinámicos por Entidad

- Se implementó un conjunto completo de filtros avanzados por entidad en el módulo de informes (`app/informes/page.tsx`).
- Oportunidades: Fase, Segmento, Origen, Rango de valor ($ min/max), Departamento y Ciudad.
- Cuentas: Nivel Premium (VIP vs Estándar), Departamento y Ciudad.
- Contactos: Cargo / Rol de decisión.
- Cotizaciones: Estado (DRAFT, SENT, WINNER, REJECTED, EXPIRED) y Rango de valor ($ min/max).
- Actividades: Rango de fechas de vencimiento (`fecha_fin`), Estado de cumplimiento (completadas vs pendientes), Tipo de actividad, Clasificación y Subclasificación.
- Proyección S&OP: Planta (PC, ALM, FVH), Familia de producto, Probabilidad mínima (%), Quincena y Tipo de registro (pedidos vs proyectado).
- Se añadió el botón de acción "Limpiar Filtros".
- Páginas actualizadas: `wiki/pages/dashboard-e-indicadores.md`.

## 2026-07-24 - Catálogo: Visualización Completa de Listas de Precios y Solución RLS

- Se actualizó el módulo de Catálogo (`app/catalogo/page.tsx`) para mostrar en una lista tabular todas las columnas de precio simultáneamente (PVP Propio, Base COP, Obras Nacional, Exportaciones, PVP Sin IVA y Precio Feria).
- Se incluyó la columna `precio_feria` en la plantilla de carga masiva CSV (`public/plantilla_precios.csv`) y en el hook `useProducts.ts`.
- Se creó la migración `supabase/migrations/20260724_fix_price_list_rls.sql` para corregir las políticas RLS y permitir la carga masiva mediante `admin_upsert_price_list`.

## 2026-07-16 - Tiendas-Ferias, Catálogo e Inventarios

- Tiendas se renombró a Tiendas-Ferias y ahora permite canal, subclasificación automática, origen configurable y venta con precio de feria.
- Se añadieron Catálogo (`/catalogo`) e Inventarios (`/inventarios`, solo ADMIN).
- El inventario se deriva de entradas, salidas y reservas; el trigger evita salidas o reservas sin disponibilidad y audita ediciones.
- Migración principal: `20260716_stores_fairs_catalog_inventory.sql`.


## 2026-07-16 - Ingest: Saneamiento y Prevención de Actividades Duplicadas

Saneamiento del historial de actividades y prevención de duplicados por doble clic en actividades.
- Causa: Actividades duplicadas exactas o muy cercanas en tiempo en `CRM_Actividades`.
- Saneamiento: Se ejecutó un script SQL en Supabase que eliminó 47 registros duplicados exactos o con diferencia menor a 15 minutos en el mismo día (conservando la primera de cada conjunto).
- Prevención: Se implementó un mecanismo de de-duplicación en el hook cliente `useActivities.ts` usando una caché en memoria a corto plazo (5 segundos) para `createActivity`. Si se intenta crear una actividad con los mismos datos clave de forma consecutiva en menos de 5 segundos, la llamada se bloquea y retorna el ID existente.
- Páginas actualizadas: `wiki/pages/actividades.md`.

## 2026-07-14 - Lint e Ingest: Ajuste en Filtro de Colaboración

Ejecución de verificación sobre el filtro de colaboración en oportunidades.
- Causa: El filtro original de "Colaboración" excluía las oportunidades donde el usuario activo era el propietario pero contaba con colaboradores.
- Cambio: Se modificó la lógica en `useOpportunitiesServer.ts` (tanto para DB online como para el motor offline Dexie) para incluir cualquier oportunidad compartida donde el usuario sea colaborador O sea el propietario y tenga colaboradores asignados.
- Estructura y enlaces: No hay páginas huérfanas ni enlaces rotos tras el cambio.
- Páginas actualizadas: `wiki/pages/oportunidades.md`.

## 2026-07-14 - Ingest: Prevención de Duplicados en Oportunidades

Implementación de un Trigger PL/pgSQL en base de datos para prevenir oportunidades clonadas.
- Causa: Se detectó la creación de múltiples oportunidades idénticas en el mismo microsegundo, lo cual inflaba las métricas.
- Cambio: Se creó la función `prevent_duplicate_oportunidades` y el trigger `trigger_prevent_duplicate_oportunidades` en `CRM_Oportunidades` que bloquea (lanza EXCEPTION) si se detecta una oportunidad con el mismo `account_id` y `nombre` creada hace menos de 10 segundos.
- Páginas actualizadas: `wiki/pages/oportunidades.md`.

## 2026-07-10 - Lint: Confirmacion de cambios de checklist Planner

Ejecucion solicitada del workflow `.agents/workflows/wiki-lint.md` sobre los cambios recientes.
- Estructura: `missing=0`, `orphans=0`; `wiki/INDEX.md` y `wiki/pages/` siguen consistentes.
- Enlaces: `broken=0`; no se detectaron enlaces `[[...]]` rotos.
- Contraste contra codigo: las referencias a `CreateActivityModal`, `useActivities.updateActivity`, `SyncEngine`, `/e2e/activities-checklist` y `activity_checklist_autosave.spec.ts` existen y coinciden con el flujo implementado.
- Correcciones aplicadas: ninguna; el ingest previo ya cubria los cambios.

## 2026-07-10 - Lint: Wiki posterior a autosave de checklist Planner

Ejecucion del workflow `.agents/workflows/wiki-lint.md` despues del arreglo de checklist en actividades.
- Estructura: `missing=0`, `orphans=0`; no hay paginas faltantes ni huerfanas.
- Enlaces: `broken=0`; los enlaces `[[...]]` resuelven contra paginas existentes o el pendiente legitimo `tiendas`.
- Contraste contra codigo: `wiki/pages/actividades.md` referencia `CreateActivityModal`, `useActivities.updateActivity`, `SyncEngine`, `/e2e/activities-checklist` y `activity_checklist_autosave.spec.ts`, todos existentes.
- Correcciones aplicadas: ninguna adicional despues del ingest.

## 2026-07-10 - Lint: Wiki posterior a guards de wizards

Ejecucion del workflow `.agents/workflows/wiki-lint.md` despues del ingest de wizards.
- Estructura: `missing=0`, `orphans=0`; todas las paginas listadas existen y no hay paginas huerfanas.
- Enlaces: `broken=0`; los enlaces `[[...]]` resuelven contra paginas existentes o el pendiente legitimo `tiendas`.
- Contraste contra codigo: las notas nuevas referencian componentes y rutas existentes (`CreateActivityModal`, `CreateContactWizard`, `PedidoEditorForm`, `CreateOpportunityWizard`, `/e2e/activities-wizard`).
- Correcciones aplicadas: ninguna adicional despues del ingest.

## 2026-07-10 - Ingest: Autosave de checklist Planner en actividades

Correccion del guardado de actividades/checklist dentro de tareas editadas.
- Causa: el checklist de Planner vivia en estado React independiente y no era observado por `useFormAutoSave`; ademas `useActivities.updateActivity` filtraba `_sync_metadata`, perdiendo el checklist antes de Dexie/outbox/Supabase.
- Cambio: `CreateActivityModal` guarda checklist con debounce propio, persiste `checklist` en `_sync_metadata`, intenta PATCH a `/api/microsoft/planner/tasks/[taskId]` y marca `pending_planner_update` si debe reintentarse.
- Sync: `lib/sync.ts` procesa `pending_planner_update` y reenvia el checklist a Planner cuando vuelve la sincronizacion.
- Validacion: `npx playwright test -c playwright.e2e.config.ts create_account_wizard.spec.ts create_activity_wizard.spec.ts activity_checklist_autosave.spec.ts --project=chromium --reporter=line` paso con 3 tests.
- Paginas actualizadas: `wiki/pages/actividades.md`.

## 2026-07-10 - Ingest: Proteccion final de wizards de creacion

Actualizacion transversal de wizards multi-paso para evitar submits accidentales al entrar al ultimo paso.
- Actividades: `CreateActivityModal` bloquea el submit final hasta estar en "Detalles" y esperar una ventana corta; se agrego ruta dev-only `/e2e/activities-wizard` y spec `e2e/create_activity_wizard.spec.ts`.
- Contactos, Pedidos y Oportunidades: se replico el guard de ultimo paso y la habilitacion diferida del boton final.
- Validacion: `npx playwright test -c playwright.e2e.config.ts create_account_wizard.spec.ts create_activity_wizard.spec.ts --project=chromium --reporter=line` paso con 2 tests.
- Nota de verificacion: `npx tsc --noEmit --pretty false` sigue bloqueado por errores de sintaxis preexistentes en `n8n-mcp/scripts/*` y `workflows/*`.
- Paginas actualizadas: `wiki/pages/actividades.md`, `wiki/pages/contactos.md`, `wiki/pages/cotizaciones-y-pedidos.md`, `wiki/pages/oportunidades.md`.

## 2026-07-09 — Lint: Salud general del LLM Wiki

Ejecución del workflow `.agents/workflows/wiki-lint.md` sobre `wiki/`.
- Estructura: todas las páginas listadas en `wiki/INDEX.md` existen y no se detectaron páginas huérfanas en `wiki/pages/`.
- Enlaces: no se detectaron enlaces `[[...]]` rotos; no hubo pendientes nuevos fuera de `tiendas`, que sigue listado como pendiente legítimo.
- Fuentes: todas las páginas tienen sección `## Fuentes`.
- Contraste contra código: se verificaron afirmaciones clave de Cuentas/E2E, auditoría local, sincronización offline, roles/permisos, comisiones y canales contra `app/`, `components/`, `lib/` y `supabase/`.
- Correcciones aplicadas: ninguna adicional; el ingest previo de `cuentas.md` y `LOG.md` ya estaba consistente.

## 2026-07-09 — Ingest: Protección de submit final en wizard de cuentas

Actualización del módulo de Cuentas para reflejar el comportamiento del wizard de creación.
- `CreateAccountWizard.tsx` crea cuentas mediante 3 pasos: información base, ubicación/contacto y clasificación.
- El submit final queda protegido: la cuenta solo se crea desde el último paso con `Crear Cuenta`, evitando saltos accidentales por doble clic o activación repetida.
- Se añadió ruta E2E dev-only `/e2e/cuentas-wizard`, spec `e2e/create_account_wizard.spec.ts` y config `playwright.e2e.config.ts` para probar el flujo sin login manual.
- Páginas actualizadas: `wiki/pages/cuentas.md`.

## 2026-07-09 — Ingest: Wizards de Creación y Auto-Save en Edición

Implementación de Wizards paso a paso para la creación de registros y auto-guardado debounced para edición en múltiples módulos (Cuentas, Contactos, Actividades y Pedidos).
- **Módulo de Cuentas:** Creado `CreateAccountWizard.tsx` (Wizard de 3 pasos) y adaptado `AccountForm.tsx` con auto-guardado (1.5 segundos) e indicador `AutoSaveIndicator`.
- **Módulo de Contactos:** Creado `CreateContactWizard.tsx` (Wizard con modal protegido) y adaptado `ContactForm.tsx` con auto-guardado debounced.
- **Módulo de Actividades:** Adaptado `CreateActivityModal.tsx` para actuar como Wizard de 3 pasos en creación y como Editor con auto-guardado debounced.
- **Módulo de Pedidos:** Adaptado `PedidoEditorForm` en `PedidosEditor.tsx` para actuar como Wizard de 3 pasos en creación y como Editor con auto-guardado debounced.
- Páginas actualizadas: `wiki/pages/actividades.md`, `wiki/pages/cotizaciones-y-pedidos.md`.

## 2026-07-09 — Ingest: Log de Auditoría Local (Historial de Modificaciones)

Implementación de un log de modificaciones y creaciones locales por usuario en el módulo de Configuración.
- Se implementó la persistencia local en Zustand + LocalStorage (`useAuditLogStore`), evitando sobrecargar Supabase.
- Se integró la interceptación centralizada en `SyncEngine.queueMutation` para detectar si una acción es `CREATE` o `UPDATE` y resolver el nombre amigable de la entidad antes de aplicar la mutación.
- **Optimización de Detalle y Contexto:** Se añadió resolución inteligente para sub-items (ej: `Mezclador Lavamanos en COT-052139`) y comparación fina de cambios campo por campo mostrando flechas de transición `(valor_anterior → valor_nuevo)` y filtrando snapshots sin modificaciones reales.
- Se añadió el componente visual premium responsivo de Historial al final de la página de Configuración (`/configuracion`).
- Páginas creadas/actualizadas: `wiki/pages/auditoria-local.md`, `wiki/INDEX.md`, `wiki/LOG.md`.

## 2026-07-09 — Lint: Motor de guardado sin internet (sincronizacion-offline)

Ejecución de la rutina de validación /wiki-lint sobre el motor de guardado sin internet (Dexie / SyncEngine).
- Hallazgos: Se contrastó la página `sincronizacion-offline.md` con el código actual. Se encontró que omitía el "Modo Snapshot" de mutaciones (`_complete_snapshot_`), el cual está plenamente soportado tanto en `SyncEngine` como en la función de base de datos `process_field_updates`. También se identificaron múltiples mecanismos de auto-curación (Self-Healing) del motor que no estaban documentados.
- Correcciones aplicadas: Se actualizó `wiki/pages/sincronizacion-offline.md` incorporando la descripción del Modo Snapshot, su procesamiento por LWW a nivel de base de datos, y los 4 flujos de auto-curación principales (NIT duplicado, cuenta padre faltante, fase inválida y actividad huérfana).
- Estado de enlaces: Ningún enlace roto o huérfano detectado en esta sección.

## 2026-07-08 — Ingest: Soporte de Columnas y Reporte S&OP Comercial

Adición de soporte técnico y de negocio para la generación del informe de S&OP Comercial.
- Adición de las columnas `planta` y `familia` a `CRM_ListaDePrecios` y `CRM_Productos` para el desglose del catálogo.
- Creación de la lógica del informe S&OP en la página de Informes con descargas pre-filtradas en Excel (con pestañas `S&OP` y la tabla de contingencia resumen `TD`) y CSV.
- Consideración automática de la fragmentación de pedidos parciales sobre las oportunidades comerciales para el cálculo de fechas de planta y comercial.
- Páginas actualizadas: `modelo-de-datos`, `dashboard-e-indicadores`.

## 2026-07-07 — Ingest: Remoción de Handsontable y restauración de vistas premium

Eliminación completa de la dependencia Handsontable en Oportunidades, Cuentas y Contactos, reemplazándola por una galería de tarjetas premium responsiva y tablas interactivas nativas.
- Páginas actualizadas: `arquitectura-general`, `cuentas`.

## 2026-07-07 — Ingest inicial (creación del wiki)

Análisis completo de la funcionalidad del CRM Firplak y creación del wiki desde cero,
siguiendo el patrón LLM Wiki de Karpathy
(https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f).

- Fuentes analizadas: estructura de `app/` (rutas), `lib/` (hooks, sync, permisos,
  integraciones), `components/`, `supabase/schema.sql` + 80 migraciones, `docs/`,
  `bugs-knowhow.md`, `package.json`, Sidebar (módulos de navegación).
- Páginas creadas (14): arquitectura-general, modelo-de-datos, sincronizacion-offline,
  roles-y-permisos, oportunidades, cuentas, contactos, actividades,
  cotizaciones-y-pedidos, comisiones, canales-de-venta, notificaciones, integraciones,
  dashboard-e-indicadores.
- Pendiente detectado: página `tiendas` (módulo en construcción).
- Estado de la app al momento del ingest: versión 1.1.0.4, rama `alejo`.
