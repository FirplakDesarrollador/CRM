# Actividades

Las actividades (`/actividades`, tabla `CRM_Actividades`) son las tareas, llamadas,
visitas y eventos del equipo comercial. Pueden asociarse a [[oportunidades]] y a
[[cuentas]] (`20260309_add_account_to_activities`).

## Modelo

- **Tipos:** `CRM_TiposActividad` + campo `activity_type`
  (`20260114_add_activity_type.sql`).
- **Clasificación y subclasificación:** sistema configurable
  (`20260127_activity_classifications.sql`, gestionado desde
  `ActivityClassificationManager` en Configuración; hook
  `useActivityClassifications`).
- **Prioridad:** Campo `prioridad` ('Baja', 'Media', 'Alta', por defecto 'Media') soportado en `CRM_Actividades`, sincronizado en Supabase y Dexie (`20260922000000_add_prioridad_to_activities.sql`).
- **Base de datos local Dexie (v15):** Indexación de `account_id` en `activities` (`'id, opportunity_id, account_id, user_id, fecha_inicio, tipo_actividad'`) para soporte de búsquedas reactivas por cuenta y sincronización sin SchemaError.
- **Soft-delete:** `is_deleted` (`20260127_add_is_deleted_to_activities.sql`), filtrado de forma global en `useActivities` y en las vistas del módulo.
- **Columnas Microsoft:** `20260218_add_activities_ms_columns.sql` añade campos para
  vincular actividades con eventos de calendario Outlook (ver [[integraciones]]).

## Funcionalidad

- **Vistas del módulo (`/actividades`):**
  - **Todo:** Listado tabular agrupado con filtros globales por clasificación, fecha, estado y comercial.
  - **Agenda:** Vista cronológica de actividades con selector de fecha, control de rango (`agendaDateMode`: "Hasta la fecha" por defecto para incluir actividades pendientes y vencidas acumuladas hasta el día seleccionado, o "Solo este día" para acotar al día exacto), casilla interactiva `[x] Omitir terminadas` (`omitCompleted`: activa por defecto para excluir tareas ya completadas y evitar sobrecargar la lista con el historial histórico finalizado) y panel lateral de detalle. Al activar el filtro rápido de actividades vencidas (*Atrasadas*), el selector conmuta automáticamente a "Hasta la fecha" para prevenir listas vacías.
  - **Mes:** Vista de cuadrícula mensual con conteo de actividades por día, tooltip contextual con indicador `group/day` y apertura directa del modal de edición sin cambiar la vista activa gracias a `e.stopPropagation()`.
- Creación rápida vía `CreateActivityModal` desde varios módulos (también desde tiendas
  con `CreateStoreActivityModal`). La creación se estructura como un Wizard de 3 pasos (Tipo & Asunto, Clasificación & Fechas, Detalles).
  - **Asignación de usuario al programar actividad (`lib/activityAssignee.ts`):** En el Paso 1 ("Tipo & Asunto") del wizard de creación, se incluye una lista desplegable con buscador (`SearchableSelect`, campo **ASIGNAR A**) cargada con todos los usuarios activos de la plataforma (`CRM_Usuarios` con `is_active = true`). Por defecto aparece preseleccionado el usuario logueado (`resolveDefaultActivityUserId` + `buildActivityUserOptions`), permitiendo asignarle la actividad a sí mismo o a cualquier otro usuario de la plataforma; `useActivities.createActivity` persiste el `user_id` seleccionado.
- **Validaciones y obligatoriedad de campos:**
  - `clasificacion_id`: Obligatorio.
  - `fecha_inicio`: Obligatorio únicamente para tareas (Fecha de Vencimiento). Opcional para eventos.
  - `subclasificacion_id`: Opcional en todos los casos.
  - `asunto`: Se autogenera automáticamente si el usuario lo deja vacío con el formato `[Clasificación] - [Oportunidad o Cuenta]`.
- En edición, se eliminan los botones de guardado manual y se implementa guardado automático (auto-save) debounced (1.5 segundos) con indicador visual (`AutoSaveIndicator`) integrado vía `useFormAutoSave`.
  - **Fechas no destructivas:** En modo edición, `fecha_fin` no se sobreescribe en el montaje inicial; solo se recalcula si el usuario modifica activamente `fecha_inicio` o el `tipo_actividad`.
  - **Edición de actividades pasadas:** Los selectores `DateTimePicker` deshabilitan la restricción `minDate={new Date()}` en modo edición, permitiendo consultar y reprogramar actividades vencidas.
  - **Reasignación y asistentes persistentes:** El selector de reasignación (`reassignUserId` para ADMIN/COORDINADOR) usa `SearchableSelect` con búsqueda por nombre y correo, y junto a la lista de colaboradores/invitados (`attendees` en `_sync_metadata`) persiste inmediatamente invocando `updateActivity` en sus respectivos handlers.
  - **Reuniones Teams:** Toggle interactivo para eventos que vincula automáticamente el enlace de Microsoft Teams al sincronizar con Calendar.
- **Hidratación Just-In-Time (JIT) de Oportunidades y Cuentas:** Como el sincronizador inicial descarga un máximo de las 3.000 oportunidades y cuentas más recientes para mantener ágil la carga offline, actividades con oportunidades o cuentas creadas o actualizadas antes de ese corte carecen de copia en Dexie. Tanto `CreateActivityModal` como el listado `/actividades` implementan hidratación JIT: si un `opportunity_id` o `account_id` no existe en la base local, se consulta en Supabase (en lote para la lista, puntual para el modal) y se guarda en Dexie (`bulkPut`/`put`), activando reactivamente `useLiveQuery` para mostrar el nombre, badge y enlaces sin dejar registros huérfanos aparentes.
- **Filtro «Asignado a»:** al elegir uno o varios asesores, un coordinador o admin en línea trae de Supabase **todas** las actividades no borradas de esos `user_id` (`hydrateAdvisorActivities`). La lectura va en páginas de 1.000 (`.range`) hasta agotar, con las no completadas primero. No se pisan filas locales ni cambios pendientes. Sin red se sigue viendo la copia de Dexie. Asesor y tienda no usan esta carga: siguen viendo solo lo suyo. El badge **Atrasadas** cuenta, con el día calendario del navegador, las no completadas anteriores a hoy dentro de ese mismo alcance (rol y asesores elegidos), no el recorte de las 1.000 más recién modificadas ni el caché general de 3.000. «Omitir terminadas» (activo por defecto; el control está en Agenda y Mes) sigue ocultando las hechas en el total, también en la vista Todo. La vista Agenda sigue recortando por la fecha elegida; Todo no.
- Vencimiento: las actividades no completadas después de su fecha generan
  [[notificaciones]] de tipo `ACTIVITY_OVERDUE` (Edge Function
  `check-overdue-activities`, ejecutada por cron).
- Visibilidad por rol: VENDEDOR solo las propias (`user_id = currentUserId`); en canal B2C las actividades del setter nunca se atribuyen ni aparecen como vencidas para el asesor aunque este sea dueño o colaborador de la oportunidad o cuenta (`20261105120000_fix_check_overdue_activities_assigned_user.sql`, `lib/sellerVisibility.ts`). COORDINADOR/ADMIN ven todas (ver [[roles-y-permisos]]; RLS ajustado en `20260428_fix_activities_rls`).

## Notas operativas

- El wizard de creacion de `CreateActivityModal` protege el submit final con `ACTIVITY_WIZARD_LAST_STEP`: solo crea desde el ultimo paso y el boton final queda deshabilitado brevemente al entrar a "Detalles".
- La ruta dev-only `/e2e/activities-wizard` monta el modal sin login y precarga una clasificacion local para probar que un doble clic en "Siguiente" no cree la actividad antes del ultimo paso.
- El checklist de Planner en tareas vive fuera de `react-hook-form`, por lo que tiene autosave propio: guarda `checklist` en `_sync_metadata`, lo encola para Supabase/Dexie mediante `useActivities.updateActivity` y manda PATCH a `/api/microsoft/planner/tasks/[taskId]`. Si el PATCH falla, marca `pending_planner_update` para reintento desde `SyncEngine`.
- **Colaboradores e invitados (Tenant Microsoft)**: En el paso 3 ("Detalles"), el modal busca usuarios en el tenant Microsoft a través de `/api/microsoft/users`. La búsqueda consulta prioritariamente Azure Active Directory (`/users?$search=...`) con header `ConsistencyLevel: eventual`, y encadena respaldos secuenciales (`/users?$filter=...`, People Search API y `/me/people`). Si la cuenta no está conectada o la API remota no arroja resultados, cuenta con un fallback transparente sobre `CRM_Usuarios` para garantizar disponibilidad de colaboradores corporativos.
- **Prevención de duplicados (Debounce por doble clic)**: El hook `useActivities.ts` implementa una caché en memoria a corto plazo (5 segundos) de la última actividad creada (`lastCreatedActivity`). Si se intenta crear una actividad con datos clave idénticos dentro de este intervalo, se intercepta la llamada, se advierte en consola y se retorna el ID anterior sin insertar un nuevo registro, evitando duplicados en Dexie y Supabase.
- **Reactividad de Base Local y Recargas (F5)**: Para prevenir que en recargas en frío (*cold reload*) la vista Mes quede en blanco por conexión prematura a la base anónima temporal, `useActivities` y los catálogos secundarios (`classifications`, `subclassifications`, `accounts`, `opportunities`) vinculan reactivamente `activeUserId` y `dbVersion` en las dependencias de `useLiveQuery`. Adicionalmente, `AppLayout.tsx` bloquea el renderizado de módulos protegidos hasta que `isLocalDataReady === true`, garantizando que la página de actividades siempre monte cuando la base IndexedDB del usuario autenticado ya está activa y abierta.
- **Buscador de cuentas y oportunidades en móvil (`AccountCombobox`, `OpportunityCombobox`, `CreateActivityModal`):** `AccountCombobox` y `AccountSelector` consultan `useAccountsServer` en modo `ignorePersistedFilters: true` y `lightweight: true` (directo sobre `CRM_Cuentas` sin heredar filtros de URL/`crm_cuentas_state`, sin `CRM_VistaCuentasConPotencial` ni `db.outbox`, y con control de concurrencia `requestIdRef` + filtros insensibles a tildes en `lib/accountSearchHelpers.ts`). En móvil, `CreateActivityModal` usa `z-[60]` para no quedar debajo de `MobileNav` (`z-50`), y los popovers usan `w-[var(--radix-popover-trigger-width)]`, `avoidCollisions={true}`, `z-[80]` y `text-base sm:text-sm` para evitar recortes debajo del teclado o barra inferior.

## Fuentes

- `app/actividades/page.tsx`, `components/activities/CreateActivityModal.tsx`
- `app/e2e/activities-wizard/`, `app/e2e/activities-checklist/`, `e2e/create_activity_wizard.spec.ts`, `e2e/activity_checklist_autosave.spec.ts`
- `lib/db.ts`, `lib/hooks/useActivities.ts`, `useActivityClassifications.ts`
- `supabase/migrations/20260922000000_add_prioridad_to_activities.sql`
- `supabase/functions/check-overdue-activities/`
- `docs/NOTIFICACIONES_ACTIVIDADES_VENCIDAS.md`

