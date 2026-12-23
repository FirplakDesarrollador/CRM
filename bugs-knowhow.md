# Bugs & Known Issues (Know-how)

## 0. React Hook Form + Disabled HTML Elements & Zod Validation Lock
**Problema:** Al deshabilitar elementos HTML (`disabled={true}`) en React Hook Form (por ejemplo para bloquear edición de cuentas existentes vinculadas), el estándar HTML omite los valores de elementos deshabilitados durante el submit (`undefined` o `""`). Si el esquema de Zod tiene validación obligatoria (`.min(1)`), se produce un falso positivo de validación imposible de corregir por el usuario (e.g. "Subclasificación requerida", "Canal requerido").
**Síntoma:** El usuario ve un campo bloqueado con un valor visible, pero al enviar el formulario aparece un mensaje rojo de error diciendo que el campo es requerido y el formulario no se envía.
**Solución Definitiva:**
1. Los esquemas Zod en formularios híbridos o rápidos no deben exigir `.min(1)` para campos condicionales o potencialmente bloqueados; deben ser `z.string().optional().nullable()`.
2. En `onSubmit`, resolver el valor con fallback determinístico (e.g., `data.subclasificacion_id || selectedAccount?.subclasificacion_id || defaultSubclassId`).
3. No deshabilitar el input (`disabled`), sino permitir su edición fluida o usar `readOnly` si se desea evitar edición sin perder el valor en RHF.
**Archivos Afectados:** `components/tiendas/CreateStoreSaleForm.tsx`.

## 1. React Hook Form - Pérdida de Estado en Pestañas
**Problema:** Al usar renderizado condicional para pestañas (e.g. `{activeTab === 'info' && <form>...}`) dentro de un componente que usa `useForm`, RHF desmonta y "desregistra" (unregisters) los campos por defecto. Si el usuario escribe en un campo, cambia de pestaña y vuelve, sus cambios se pierden.
**Síntoma:** El usuario reporta que "no se guardan los comentarios" o cambios en ciertos campos si navega por el formulario antes de dar clic en Guardar.
**Solución:** 
- Opción A (Recomendada): Usar `shouldUnregister: false` en la configuración de `useForm`.
- Opción B: Ocultar las pestañas usando CSS (`hidden` o `display: none`) en lugar de eliminarlas del DOM.
**Archivos afectados:** `components/cuentas/AccountForm.tsx`, `app/oportunidades/nueva/CreateOpportunityWizard.tsx` (Corregidos con `shouldUnregister: false`).

## 2. Sync Engine - LWW Metadata Conflicts
**Problema:** Si se realizan actualizaciones manuales en la DB con un timestamp (`ts`) muy alto en el futuro, el RPC de sincronización rechazará actualizaciones legítimas del cliente porque su timestamp será menor (`v_ts > v_last_ts`).
**Solución:** Asegurarse de usar timestamps realistas en pruebas manuales o resetear los metadatos de sincronización si se brickean registros.

---

## 3. Lucide-React - Componentes Undefined (Missing Imports)
**Problema:** El uso de iconos de `lucide-react` en componentes JSX sin la correspondiente declaración en el bloque de `import` causa un error crítico `TypeError: Cannot read properties of undefined (reading 'render')` o "client-side exception".
**Contexto:** Sucedió al refactorizar el módulo de Pedidos al añadir el icono `Receipt`.
**Regra de Prevención:** Siempre verificar el bloque de `import` al copiar/pegar o añadir nuevos iconos de Lucide. Usar el linter si está disponible para detectar variables no definidas.

## 4. JSX Syntax Errors - Stray Tokens ('v>')
**Problema:** Durante operaciones de edición masiva de archivos (replace_file_content), pueden quedar tokens residuales (como `v>`) que rompen el árbol de sintaxis de Next.js.
**Contexto:** `app/pedidos/page.tsx` falló al compilar por un token residual al cerrar un `div`.
**Regra de Prevención:** Revisar siempre el diff generado por las herramientas de edición y validar que las etiquetas de cierre `</div>` sean coherentes y no contengan texto basura.

### Missing Pedidos and Fields Mapping (`EXTRA_`)
**Issue:** Sales orders were not showing up in the frontend list despite the Supabase payload returning valid data. Moreover, `EXTRA_Gran Total` and other `EXTRA_` fields coming from SAP were not mapped correctly.
**Resolution Date:** 2026-04-23
**Root Cause:** The `Dexie` IndexedDB schema (`lib/db.ts`) expected certain fields like `status` and `salesOrderNumber`, while Supabase (`CRM_Pedidos`) returned `estado_pedido`, `sales_order_number`. The pull logic mapped `id` instead of using the local `uuid_generado`. Furthermore, SAP `EXTRA_` fields required specific parsing from the payload map to the frontend.
**Fix:**
- Updated `pullChanges` in `lib/sync.ts` for `CRM_Pedidos` to map `id` to `uuid_generado` and standardizing status to `estado_pedido`.
- Fixed the map logic for SAP `EXTRA_` fields.

### Lost Pedido Item Quantities on Edit
**Issue:** Modifying the product quantities of a "Pedido" inside a Quote did not persist the changes to the local Dexie DB nor queue them to Supabase via SyncEngine.
**Resolution Date:** 2026-04-23
**Root Cause:** In `components/quotes/PedidosEditor.tsx`, the `onSubmit` handler for updating an existing `Pedido` only updated the logistical fields (`pedData`) using `updatePedido`. The array containing the updated quantities (`itemsToSave`) was completely ignored because the `usePedidos.ts` hook lacked an `updatePedidoItems` method to process differential array changes.
**Fix:** 
- Added `updatePedidoItems` to `usePedidos.ts` to smartly calculate differential changes (inserts, updates, deletes) against `db.pedidoItems` and correctly queue each mutation to `CRM_PedidoItems`.
- Connected `updatePedidoItems` into the `onSubmit` function in `PedidosEditor.tsx`.
**Regra de Prevención:** Nunca asumir que el valor de una entidad hija (Pedido) es igual al de la entidad padre (Cotización) sin validar la granularidad del dato.

## 6. Sincronización de Búsqueda - Bucle Infinito de Router
**Problema:** El uso de `useEffect` para sincronizar un estado local (ej. `search`) con la URL mediante `router.replace` o `router.push`, teniendo a `searchParams` como dependencia del efecto sin una validación de cambio real.
**Síntoma:** La terminal del servidor se llena de peticiones `GET /ruta 200` constantes (spam de logs). El rendimiento se degrada y el navegador realiza peticiones RSC sin parar.
**Causa:** `router.replace` actualiza la URL -> Next.js genera un nuevo objeto `searchParams` -> El `useEffect` detecta el cambio de objeto y se vuelve a disparar -> Se llama de nuevo a `router.replace`... creándose un ciclo infinito.
**Solución:** Siempre validar que el estado generado sea diferente al actual de la URL antes de ejecutar el reemplazo:
```tsx
const queryString = params.toString();
if (queryString === searchParams.toString()) return;
router.replace(...);
```
**Archivos afectados:** `app/pedidos/page.tsx`, `app/cuentas/page.tsx`, `app/oportunidades/page.tsx`.

## 7. Marcadores de Diff Residuales ('+')
**Problema:** Inclusión accidental de caracteres `+` al inicio de las líneas durante operaciones de edición de código (ej. `multi_replace_file_content`), lo que provoca errores de "Expression expected".
**Contexto:** Sucedió en `app/oportunidades/page.tsx` al intentar aplicar la corrección del bucle infinito.
**Regra de Prevención:** Revisar meticulosamente que no queden restos de sintaxis de diff en el archivo final. Las herramientas de edición deben usarse sobre bloques limpios.

## 8. Interfaces de DB Desincronizadas (LocalPedido)
**Problema:** Errores de TypeScript: "Property '...' does not exist on type 'LocalPedido'".
**Causa:** Se acceden a campos provenientes de integraciones (SAP) como `EXTRA_Gran Total`, `currency_id` o `responsible` que han sido mapeados en el flujo de datos pero no declarados en la interfaz de Dexie en `lib/db.ts`.
**Solución:** Actualizar las interfaces en `lib/db.ts` para que reflejen todos los campos opcionales que se manejan en la UI o en los procesos de cálculo.
**Regra de Prevención:** Antes de usar un nuevo campo de SAP o de sincronización, validar que esté definido en la interfaz correspondiente en `lib/db.ts`.

---

## [Bug ID: 20260423-01]

Context:
`lib/sync.ts`, `lib/hooks/usePedidos.ts` y `app/pedidos/page.tsx`. Los pedidos de venta (pedidos) no aparecían en la versión desplegada o se veían con campos vacíos.

What I Did:
Diagnostiqué la visibilidad de los pedidos y el mapeo de campos SAP.

Problem:
1. Los pedidos no se veían en absoluto para usuarios autenticados.
2. Los campos provenientes de SAP (EXTRA_...) se veían vacíos en la UI.
3. Al actualizar un pedido, ciertos campos (muestra, flete, etc.) no se guardaban en el servidor.

Root Cause:
1. **RLS (Supabase)**: La tabla `CRM_Pedidos` tenía RLS activado pero NO tenía políticas definidas, bloqueando cualquier consulta de usuarios `authenticated`.
2. **Mapeo Inverso**: El `SyncEngine` descargaba los campos con prefijo `EXTRA_` pero no los mapeaba a los nombres internos (friendly names) usados por la UI.
3. **Mapeo Incompleto**: El hook `usePedidos.ts` no incluía todos los campos SAP en su mapeo de salida hacia el servidor.

Fix Applied:
1. Se añadió política RLS "Permissive All" a `CRM_Pedidos`.
2. Se implementó el mapeo inverso en `SyncEngine.pullChanges` para `CRM_Pedidos`.
3. Se completó el `sapMapping` en `usePedidos.ts` para incluir todos los campos de negocio (muestra, incoterm, flete, etc.).

Prevention Rule:
1. **RLS**: Al crear una tabla nueva en Supabase, verificar SIEMPRE las políticas de RLS para el rol `authenticated`. Si no hay políticas, la tabla será invisible.
2. **Sync Mapping**: Si una entidad usa nombres de columna diferentes entre el servidor (legacy/SAP) y el cliente, el mapeo debe ser bidireccional (Push y Pull).
3. **Coherencia de Interfaces**: Asegurar que `LocalPedido` en `lib/db.ts` coincida con el mapeo en `usePedidos.ts` y `sync.ts`.

Tags:
[sync] [visibility] [rls] [sap-mapping] [pedidos]

## [Bug ID: 20260423-02]

Context:
`lib/sync.ts`, `app/configuracion/page.tsx` y RPC `process_field_updates`. Falla silenciosa y bloqueo en la sincronización de pedidos debido a campos con caracteres especiales y mal manejo de errores en la UI.

What I Did:
Corregí la generación de SQL dinámico en el RPC y arreglé la UI de configuración para que muestre los ítems pendientes aún cuando haya errores.

Problem:
1. Al crear un pedido, este no subía al servidor y causaba una violación de Foreign Key (FK) para sus `CRM_PedidoItems`.
2. La UI de Sincronización ocultaba los ítems en cola (`pendingCount`) cuando se presentaba el mensaje rojo de error, dejando al usuario ciego sobre qué estaba fallando.

Root Cause:
1. **Dynamic SQL Injection Risk / Syntax Error**: El RPC `process_field_updates` no utilizaba `quote_ident()` para los nombres de las columnas. Dado que los pedidos incluyen campos que mapean a SAP como `EXTRA_Incoterm/Incoterm` (los cuales contienen el caracter `/`), la sentencia `INSERT` generaba un error de sintaxis en PostgreSQL (`syntax error at or near "/"`).
2. **Cascading FK Failure**: Como el `INSERT` del pedido fallaba (y era rechazado por la base de datos), el SyncEngine procedía a insertar los ítems asociados (`CRM_PedidoItems`). Al no existir el pedido padre, la base de datos rechazaba los ítems por violación de llave foránea.
3. **UI Logic Error**: El bloque JSX en `app/configuracion/page.tsx` evaluaba `{!error && pendingCount > 0 && (...) }`, haciendo que el componente entero que muestra la cola y el resumen de los ítems desapareciera si `error` era `true`.

Fix Applied:
1. **Database Migration**: Se aplicó la migración `20260423050213_fix_process_field_updates_quotes.sql` que envuelve todos los identificadores (columnas y tablas) con `quote_ident(%I)` dentro de la función de Supabase.
2. **UI Correction**: Se eliminó la negación `!error` de la condición de renderizado en `app/configuracion/page.tsx` para permitir que el error coexista con la vista detallada de los ítems atascados en la cola.

Prevention Rule:
1. **Dynamic SQL Escaping**: Siempre que se construya SQL dinámico en PL/pgSQL, se DEBE usar `quote_ident()` (o el especificador de formato `%I` en `format()`) para cualquier nombre de columna o tabla que provenga de una variable. Esto previene errores de sintaxis y ataques de inyección SQL, especialmente cuando se mapean campos de terceros (SAP) con convenciones inusuales.
2. **UI Error Handling UX**: Nunca ocultar información de diagnóstico (como la cola de sincronización o elementos pendientes) ante la aparición de un error general. El usuario necesita ver el error y el contexto (qué ítems lo causaron) simultáneamente.
3. **Sync Engine Execution Order**: Confirmar siempre que las relaciones Padre-Hijo se ejecuten en orden dentro de `lib/sync.ts` (a través de `TABLE_PRIORITY`) para que los fallos del padre sean la causa raíz comprobable, no la falla secundaria del hijo.

Tags:
[sync] [sql] [rpc] [ui-ux] [foreign-key] [escaping]

## [Bug ID: 20260423-03]

Context:
`lib/hooks/usePedidos.ts`. Error de TypeScript al intentar pasar un posible valor `undefined` a `syncEngine.queueMutation`.

What I Did:
Corregí el error de tipo añadiendo un guard clause (if check).

Problem:
`Argument of type 'LocalPedidoItem | undefined' is not assignable to parameter of type 'Record<string, any>'.`

Root Cause:
El método `db.pedidoItems.get(id)` de Dexie puede devolver `undefined` si el registro no existe (o si hay una race condition), pero la función de sincronización requiere un objeto literal.

Fix Applied:
Se añadió un check `if (updated) { ... }` antes de llamar a la sincronización.

Prevention Rule:
1. **Defensive Database Reads**: Siempre que se lea de Dexie con `.get()`, se debe validar la existencia del objeto antes de procesarlo o pasarlo a funciones que esperan tipos no nulos (como `queueMutation`).
2. **Type Safety en Hooks**: Revisar los retornos de promesas de base de datos en los hooks de negocio para asegurar que el flujo maneje estados nulos o indefinidos.

Tags:

---

## [Bug ID: 20260423-04]

Context:
`components/config/PriceListUploader.tsx`. Fallo en la importación de precios desde Excel.

What I Did:
Implementé limpieza de cabeceras y un sistema de validación de números sensible a la configuración regional (Colombia).

Problem:
Los precios se cargaban como 0 o fallaba el mapeo de columnas a pesar de que el archivo Excel parecía correcto.

Root Cause:
1. **Espacios en Cabeceras**: Los nombres de las columnas en Excel tenían espacios invisibles (ej: `"Número de artículo "`), lo que impedía que `normalizedRow['Número de artículo']` encontrara el valor.
2. **Formato Numérico Local**: Los archivos en Colombia usan puntos para miles y comas para decimales (o viceversa dependiendo de la exportación). Un `parseFloat` simple no manejaba correctamente strings como `"1.250.000,00"`.

Fix Applied:
1. Se aplicó `.trim()` a todas las llaves (keys) durante el mapeo de filas de Excel.
2. Se implementó una función `parseNumber` robusta que detecta dinámicamente si la coma o el punto es el separador decimal comparando su última posición en la cadena.

Prevention Rule:
1. **Excel Header Sanitization**: Siempre aplicar `.trim()` a las cabeceras de archivos externos (Excel/CSV) antes de intentar mapearlas a objetos de negocio.
2. **Locale-Aware Number Parsing**: En aplicaciones para el mercado latinoamericano, nunca usar `parseFloat` directo sobre inputs de texto sin antes normalizar los separadores de miles y decimales.

Tags:
[excel] [parsing] [localization] [sanitization]

## [Bug ID: 20260423-05]

Context:
Edición de código con `multi_replace_file_content` en `PriceListUploader.tsx`.

What I Did:
Intenté realizar múltiples ediciones en un solo paso y borré accidentalmente la cabecera de una función.

Problem:
El código quedó con un error de sintaxis ("Expression expected") porque la declaración de `const handleFileUpload = ...` desapareció del archivo.

Root Cause:
Error de alineación en el bloque de `TargetContent`. Al reemplazar bloques grandes, es fácil omitir o incluir accidentalmente una línea de cierre o apertura si no se verifica el diff inmediatamente.

Fix Applied:
Restauración manual de la firma de la función mediante `replace_file_content`.

Prevention Rule:
1. **Post-Edit Verification**: Tras una edición masiva (`multi_replace`), es MANDATORIO realizar un `view_file` del área afectada para confirmar que las firmas de las funciones y los cierres de llaves sigan intactos.
2. **Chunk Granularity**: Preferir reemplazos más pequeños y específicos sobre reemplazos de bloques gigantescos que incluyan lógica de control de flujo.

Tags:
[tool-usage] [syntax-error] [refactoring]

## [Lección General: Limpieza de Esquema]

Context:
Optimización de tablas en Supabase (`CRM_Pedidos`, `CRM_ListaDePrecios`).

Observation:
Columnas que parecen "huérfanas" o "legacy" según el código actual (ej: `company`, `opportunity`, `fCreado`) suelen contener datos históricos críticos de migraciones previas o campos necesarios para integraciones de terceros (SAP).

Prevention Rule:
**Data-First Auditing**: Nunca eliminar una columna basándose solo en su falta de uso en el código fuente. Siempre ejecutar una consulta SQL para verificar si hay datos poblados (`count(*) where col is not null`) y validar si son parte de un flujo de sincronización externo antes de proponer un `DROP COLUMN`.

Tags:
[database] [migration] [data-integrity] [schema]

---

## [Bug ID: 20260428-01]

Context:
`AccountCombobox.tsx`, `OpportunityCombobox.tsx`. Visualización de registros seleccionados que no están en la primera página de resultados del servidor.

What I Did:
Intenté resolver el nombre de la cuenta usando solo la lista devuelta por `useAccountsServer`.

Problem:
Si el ID de la cuenta/oportunidad seleccionada no estaba entre los primeros 20 resultados (pageSize), el componente mostraba "Seleccione una cuenta..." o quedaba vacío, a pesar de que el valor estaba presente en el formulario.

Root Cause:
Los hooks de servidor (`useAccountsServer`) están paginados. El componente visual realizaba un `.find()` sobre los datos actuales, ignorando que el registro seleccionado podía estar en páginas posteriores o no haber sido cargado aún.

Fix Applied:
1. Se añadió la prop `initialLabel` para permitir al padre pasar el nombre si ya lo conoce.
2. Se implementó una resolución reactiva que prioriza el `initialLabel` y, de forma secundaria, busca en la lista cargada.

Prevention Rule:
**Combobox Pagination Support**: Cuando se use un Combobox paginado con datos del servidor, NUNCA depender únicamente de la lista local de resultados para mostrar la etiqueta del valor seleccionado. Siempre se debe permitir al componente recibir una etiqueta inicial (`initialLabel`) o realizar un fetch puntual por ID para resolver el nombre del registro seleccionado si no está en la página actual.

Tags:
[ui] [combobox] [pagination] [server-state]

## [Bug ID: 20260428-02]

Context:
`AccountCombobox.tsx`. Implementación de fetch asíncrono dentro de un componente de UI genérico.

What I Did:
Añadí un `useEffect` con un bloque `try/catch` que consultaba Supabase/Dexie por ID cada vez que cambiaba el valor.

Problem:
El componente se quedaba en un estado de "Cargando..." infinito si el fetch tardaba, o mostraba "Error al cargar" si había problemas de red o RLS, degradando la UX. Además, causaba re-renders innecesarios.

Root Cause:
Intentar que un componente de UI genérico (como un selector) sea responsable de su propia resolución de datos complejos rompe el principio de responsabilidad única y genera estados de carga difíciles de gestionar. Además, las llamadas a Supabase desde el cliente pueden fallar por políticas de RLS no previstas en tablas relacionadas.

Fix Applied:
Se eliminó la lógica de fetch interno y se delegó la resolución del nombre al componente padre (Modal), que ya tiene el contexto necesario. El combobox pasó a ser puramente visual/reactivo.

Prevention Rule:
**Context-Driven Data Resolution**: Evitar que los componentes de selección (Combobox/Select) realicen peticiones de red internas para resolver nombres por ID. La resolución de datos debe ocurrir en el contenedor (Page/Modal) o a través de hooks de estado global, pasando la información resuelta al componente visual mediante props (`initialLabel`). Esto centraliza el manejo de errores y estados de carga.

Tags:
[ux] [architecture] [async-loading] [ui-components]

## [Bug ID: 20260428-03]

Context:
`CreateActivityModal.tsx` y `app/oportunidades/[id]/page.tsx`. Sincronización de datos Oportunidad -> Cuenta.

What I Did:
Pasaba solo el `accountId` al modal y esperaba que este resolviera el resto.

Problem:
Incluso pasando el ID correcto, el usuario percibía lentitud o veía campos vacíos porque el sistema no aprovechaba que la relación Oportunidad-Cuenta ya estaba disponible en la página de origen.

Root Cause:
Falta de "puenteo" de datos. Al tener la oportunidad cargada en la página de detalles, ya disponemos de su `account_id` y potencialmente de su nombre. Ignorar esta información y obligar a cada subcomponente a "redescubrirla" genera una experiencia de usuario fragmentada.

Fix Applied:
Se modificó el flujo para que el modal resuelva de forma agresiva y secuencial: primero busca la oportunidad, luego toma su cuenta y nombre, y lo inyecta todo en el estado local antes de que el usuario interactúe.

Prevention Rule:
**Relational Data Bridging**: Al navegar entre entidades relacionadas (ej. de Oportunidad a Actividad), pasar siempre el mayor contexto posible (IDs y nombres) a los subcomponentes o modales. Si el sistema ya conoce una relación, debe "regalarla" a los componentes hijos para evitar latencia visual y redundancia de datos.

Tags:
[ux] [performance] [data-flow] [crm-logic]

---

## [Bug ID: 20260429-01]

Context:
`lib/sync.ts`, Motor de Sincronización (SyncEngine). Sucedió durante la sincronización de campos de propiedad (`owner_user_id`, `created_by`, `user_id`) en oportunidades, cuentas y actividades.

What I Did:
Mantuve un bloque de lógica "proactiva" en `pushChanges` que intentaba asegurar que todos los registros en un lote de sincronización tuvieran un propietario válido.

Problem:
Cada vez que un usuario editaba un campo cualquiera (ej. el monto de una oportunidad) de un registro que no le pertenecía, el motor de sincronización detectaba que el campo `owner_user_id` no estaba en el lote de cambios actual (porque era una edición parcial) y procedía a inyectarlo usando el ID del usuario que estaba realizando la edición. Esto resultaba en un "secuestro" automático de la propiedad del registro en el servidor.

Root Cause:
El motor de sincronización asumía erróneamente que si el campo de propietario no estaba presente en el lote de cambios, significaba que era "inválido o faltante" y debía ser "reparado". No distinguía entre una creación de registro (donde el campo es obligatorio) y una actualización parcial (donde el campo no debe ser alterado si no se especificó).

Fix Applied:
Se eliminó el bloque `else` que inyectaba el campo cuando estaba ausente. Ahora la lógica solo actúa si el campo de propietario **está presente** en el lote de cambios pero contiene un valor inválido (ej. datos de prueba o nulos).

Prevention Rule:
**Never inject mandatory ownership fields** in a synchronization engine for partial updates. In an offline-first system with a centralized sync engine, assume that if a field is missing from a mutation batch, it is because it was not modified and should remain unchanged on the server. If a field is mandatory for new records, ensure it is provided at the UI/Hook level (using the snapshot pattern), but never force it at the sync engine level unless you can differentiate between an `INSERT` and an `UPDATE`.

Tags:
[sync] [ownership] [data-hijacking] [engine-logic] [supabase]


## [Bug ID: 20260429-02]

Context:
`CRM_Oportunidades`, `CRM_FasesOportunidad`, y procesos de migración masiva. Se detectaron más de 10,000 oportunidades con fases que no pertenecían al canal de su cuenta asociada (ej. cuenta Nacional con fase de canal Internacional).

What I Did:
Corregí de forma masiva 10,866 registros mediante un script SQL de re-mapeo inteligente y saneamiento de valores NULL.

Problem:
Oportunidades con `fase_id` inconsistentes o nulos. Esto provocaba que las oportunidades fueran invisibles en los filtros de la interfaz, reportes de ventas distorsionados y errores en la lógica de negocio que depende de la etapa del embudo.

Root Cause:
Falta de validación de integridad referencial cruzada (Cross-Table Validation) durante las migraciones. El sistema permitía que una oportunidad apuntara a una fase de un canal distinto al de su cuenta, rompiendo la lógica de segmentación del CRM.

Fix Applied:
Implementación de un script de remediación con lógica de re-mapeo secuencial:
1. **Mapeo por Nombre:** Buscar el ID de la fase con el mismo nombre en el canal correcto.
2. **Mapeo por Orden:** Si el nombre no existe, buscar la fase con el mismo número de orden (jerarquía).
3. **Mapeo por Defecto:** Si falla lo anterior, asignar la fase inicial (Orden 1) del canal.

Prevention Rule:
**Strict Channel-Phase Alignment**: En sistemas multicanal, el `fase_id` de una oportunidad es una propiedad dependiente del `canal_id` de la cuenta. NUNCA se debe permitir la inserción o actualización de una fase sin validar que pertenezca al canal de la cuenta. En procesos de migración, siempre implementar el flujo (Nombre -> Orden -> Default) para garantizar que la oportunidad mantenga su estado semántico en el nuevo contexto técnico.

Tags:
[data-integrity] [migration] [crm-logic] [sql] [phase-mapping]

---

## [Bug ID: 20260429-02]

Context:
`lib/hooks/useAccountsServer.ts`, `CRM_VistaCuentasConPotencial` (Supabase View). Sucedió al intentar guardar comentarios en el formulario de edición de cuentas. El dato llegaba correctamente a Supabase, pero desaparecía al reabrir el formulario.

What I Did:
Asumí que el problema era el guardado (onBlur/onKeyDown) e implementé manejadores de eventos. Los datos llegaban correctamente a Supabase, pero el formulario no los mostraba al volver a editar.

Root Cause:
La vista `CRM_VistaCuentasConPotencial` en Supabase **no incluía la columna `comentarios`** ni `ignorar_limites_descuento`. El hook `useAccountsServer` consulta esta vista para renderizar el listado, y pasa el objeto resultado directamente a `AccountForm` como prop `account`. Al no tener `comentarios`, el form se inicializaba con string vacío y **sobreescribía el comentario existente al guardar**, aunque el dato estuviera correcto en la tabla base.

Fix Applied:
1. Se actualizó la vista `CRM_VistaCuentasConPotencial` con `DROP + CREATE` para incluir `c.comentarios` y `c.ignorar_limites_descuento`.
2. Se agregaron los campos `comentarios` e `ignorar_limites_descuento` al tipo TypeScript `AccountServer` en `useAccountsServer.ts`.

Prevention Rule:
**Vista vs Tabla Base**: Cuando una entidad tiene un formulario de edición complejo que utiliza un hook de listado (paginado/server-side) como fuente del `account` prop, la vista de Supabase DEBE incluir TODOS los campos editables del formulario. Si se agrega un campo nuevo a la tabla base, se debe actualizar también la vista correspondiente. Checklist obligatorio al agregar campos: (1) tabla base ✅, (2) vista de listado ✅, (3) tipo TypeScript del hook ✅, (4) interfaz local Dexie ✅, (5) función `sanitize` de sync ✅.

Tags:
[data-loss] [supabase-view] [typescript] [crm-logic] [form-data]

---

## [Bug ID: 20260430-01]

Context:
Navegación entre módulos (Contactos/Oportunidades -> Cuentas) mediante enlaces con parámetros de consulta (`/cuentas?id=...`).

What I Did:
Implementé un `useEffect` en `app/cuentas/page.tsx` para manejar el "deep linking". El efecto lee el parámetro `id` de la URL y abre automáticamente el formulario de edición de la cuenta correspondiente.

Problem:
Anteriormente, al hacer clic en "Ver Cuenta" desde otros módulos, el usuario llegaba a la página de Cuentas, pero esta no mostraba ninguna información específica ni abría el formulario de la cuenta seleccionada. El usuario tenía que buscar la cuenta manualmente de nuevo.

Root Cause:
Inconsistencia en el patrón de diseño de navegación. Mientras que el módulo de Contactos ya tenía lógica para abrir un contacto específico vía URL, el módulo de Cuentas carecía de esta funcionalidad, ignorando el parámetro `id` enviado por los otros módulos.

Fix Applied:
Se añadió lógica de detección de `id` en `app/cuentas/page.tsx` que:
1. Verifica si el ID ya existe en la lista cargada (para apertura instantánea).
2. Si no existe en la lista (ej. está en otra página de resultados), realiza un fetch directo a Supabase (`CRM_Cuentas`) para obtener los datos mínimos necesarios y abrir el formulario.

Prevention Rule:
**Deep Linking Consistency**: Todos los módulos principales que actúan como "padres" (Cuentas, Contactos, Oportunidades, Pedidos) DEBEN implementar soporte para apertura directa mediante el parámetro `id` en la URL. Esto garantiza que las referencias cruzadas entre módulos funcionen de manera predecible. Al implementar un enlace de navegación dinámica hacia otro módulo, siempre verificar que el módulo de destino tenga el `useEffect` correspondiente para procesar el parámetro de búsqueda.

Tags:
[navigation] [deep-linking] [ux] [consistency]

---

## [Bug ID: 20260709-01]

Context:
Búsqueda de cuentas al crear un contacto nuevo en `app/contactos/page.tsx` y `page-isazaale.tsx`.

What I Did:
Realicé una búsqueda de cuentas por término ingresado.

Problem:
La aplicación crasheó mostrando la pantalla roja con el error: `acc.nit?.toLowerCase is not a function`.

Root Cause:
Al crear una cuenta con un NIT numérico (como `999999999`), el motor almacena el NIT como tipo `number` (o se lee como tal desde IndexedDB/Supabase). Al filtrar las cuentas en la lista de contactos, el código ejecutaba `acc.nit?.toLowerCase()`, arrojando una excepción porque los números no poseen el método `toLowerCase`.

Fix Applied:
Se convirtió explícitamente el NIT a tipo String usando `String(acc.nit || '')` antes de llamar a `.toLowerCase().includes(term)`.

Prevention Rule:
**Defensive Type Casting on Search Filters**: Al filtrar u operar sobre campos alfanuméricos ingresados por el usuario o importados (como NITs, códigos postales, IDs o teléfonos), NUNCA asumas que su tipo de dato en JS/TS es siempre `string`. Si vas a aplicar métodos de cadena como `.toLowerCase()`, `.trim()` o `.includes()`, castea el valor explícitamente primero mediante `String(valor || '')`.

Tags:
[types] [typescript] [search] [accounts] [contacts] [crash]

---

## [Bug ID: 20260709-02]

Context:
Wizard de creación de cuentas (`CreateAccountWizard.tsx`). El usuario estaba en el Paso 1 (Información Base), seleccionó un canal de venta en un `<select>`, y presionó Enter.

What I Did:
Implementé un `onKeyDown` en el `<form>` que interceptaba Enter únicamente cuando `e.target instanceof HTMLInputElement`. Esto cubría inputs de texto pero no `<select>`, `<button type="button">`, ni otros elementos focusables.

Problem:
Al presionar Enter estando enfocado en un `<select>` (ej. Canal de Venta), el formulario se enviaba inmediatamente saltando los pasos 2 y 3 del wizard. El registro se creaba incompleto.

Root Cause:
La condición `e.target instanceof HTMLInputElement` solo es verdadera para `<input>`. Cuando el foco está en un `<select>`, `<button>`, o cualquier otro elemento HTML, la condición es falsa, el `preventDefault()` no se ejecuta, y el Enter dispara el submit nativo del `<form>`.

Fix Applied:
Se cambió la condición a verificar por `tagName` del target casteado como `HTMLElement`. Ahora se bloquea Enter en TODOS los elementos excepto `<textarea>` (donde Enter es un salto de línea válido) y botones `type="submit"` (donde Enter debe enviar el formulario). Aplicado en los 4 wizards: Cuentas, Contactos, Actividades, Pedidos.

Prevention Rule:
**Enter Key in Multi-Step Wizards**: Todo formulario que use un wizard multi-paso DEBE incluir un `onKeyDown` en el `<form>` que bloquee Enter globalmente excepto para `<textarea>` y `type="submit"`. NUNCA usar `instanceof HTMLInputElement` como condición—usar `target.tagName !== 'TEXTAREA'` para cubrir todos los tipos de elemento (input, select, button, div contentEditable, etc.).

Tags:
[wizard] [form-submit] [enter-key] [ux] [data-loss]

---

## [Bug ID: 20260709-03]

Context:
`npm run dev` con Next.js 16.1.1/Turbopack en Windows.

Problem:
El servidor arrancaba, pero al abrir rutas aparecian errores como:
`Cannot find module 'next/dist/server/app-render/work-async-storage.external.js'`,
`Cannot find module 'react/jsx-runtime'`, `build-manifest.json ENOENT` y
`Persisting failed: Another write batch or compaction is already active`.

Root Cause:
Cache corrupta o bloqueada de Next/Turbopack mientras habia procesos `node`
anteriores escribiendo en paralelo. Los modulos realmente existian en
`node_modules`; el problema estaba en artefactos regenerables (`.next` y
`C:\Users\isaza\.next-crm`).

Fix Applied:
1. Detener procesos `node` que estaban escuchando en los puertos de desarrollo.
2. Borrar `.next` del proyecto.
3. Borrar `C:\Users\isaza\.next-crm`.
4. Levantar de nuevo `npm run dev`.

Prevention Rule:
**Next/Turbopack Cache Reset**: Si Next reporta modulos existentes como faltantes
o aparecen errores SST/build-manifest durante `next dev`, primero verificar si
hay varios procesos `node` activos y limpiar caches regenerables antes de
reinstalar dependencias.

Tags:
[nextjs] [turbopack] [cache] [windows] [dev-server]

---

## [Bug ID: 20260709-04]

Context:
Wizard de creacion de cuentas en `app/cuentas/nueva/CreateAccountWizard.tsx`.

Problem:
Al terminar el paso 2, la cuenta podia crearse inmediatamente y redirigir a
`/cuentas?id=...`, sin darle oportunidad al usuario de diligenciar el paso 3
de clasificacion.

Root Cause:
El boton final `Crear Cuenta` aparece en la misma posicion que `Siguiente`.
En transiciones rapidas, doble clics o activaciones repetidas podian disparar
el submit del formulario justo despues de pasar al ultimo paso.

Fix Applied:
Se definio `LAST_STEP_INDEX`, se bloqueo cualquier submit que no ocurra desde
el ultimo paso, y se agrego una ventana corta de habilitacion para el boton
final. Al entrar al paso 3, `Crear Cuenta` inicia deshabilitado por 500 ms,
evitando que un segundo clic heredado cree la cuenta antes de que el usuario
interactue con la pantalla final.

Prevention Rule:
**Wizard Final Submit Guard**: En wizards multi-paso, el `onSubmit` debe validar
explicitamente que el usuario esta en el ultimo paso. Si el boton final ocupa
la misma posicion que el boton de avance, deshabilitar el submit brevemente al
entrar al ultimo paso para evitar creaciones accidentales por doble clic.

Tags:
[wizard] [accounts] [form-submit] [double-click] [ux]

---

## [Bug ID: 20260710-01]

Context:
Wizards de creacion con boton de avance y boton final ubicados en la misma zona visual: actividades, contactos, pedidos y oportunidades.

Problem:
Al completar el penultimo paso, un doble clic o activacion repetida sobre "Siguiente" podia impactar el boton final recien renderizado y disparar la creacion del registro antes de que el usuario diligenciara o revisara el ultimo paso.

Root Cause:
React cambia de paso y reemplaza el boton "Siguiente" por el boton final en la misma posicion. Sin una guarda temporal, el segundo click del usuario puede caer sobre el boton de submit inmediatamente despues del render.

Fix Applied:
Cada wizard define un indice de ultimo paso, valida en `onSubmit` que el submit venga desde ese paso, y deshabilita el boton final durante 500 ms al entrar a la pantalla final. Se agrego cobertura E2E para actividades usando `/e2e/activities-wizard` y se mantuvo la prueba de cuentas.

Prevention Rule:
**Delayed Final Submit in Wizards**: Todo wizard de creacion cuyo boton final reemplace visualmente a "Siguiente" debe tener una guarda de ultimo paso y un delay corto antes de habilitar el submit final. La prueba E2E debe hacer doble clic en "Siguiente" desde el penultimo paso y verificar que no se cree ni se redirija.

Tags:
[wizard] [activities] [contacts] [orders] [opportunities] [form-submit] [double-click] [e2e]

---

## [Bug ID: 20260710-02]

Context:
Edicion de actividades tipo `TAREA` en `CreateActivityModal`, seccion "Actividades (Checklist Planner)".

Problem:
Los items agregados al checklist se veian en pantalla, pero no quedaban registrados en Dexie/Supabase ni se enviaban a Microsoft Planner.

Root Cause:
El checklist vive en estado React (`checklist`) y no en `react-hook-form`, asi que `useFormAutoSave` no detectaba cambios al agregar, editar, marcar o borrar items. Adicionalmente, `useActivities.updateActivity` filtraba `_sync_metadata` fuera de los cambios permitidos, por lo que el lugar natural para persistir `checklist` se descartaba antes de llegar a Dexie/outbox/Supabase.

Fix Applied:
Se agrego autosave debounced especifico para checklist en `CreateActivityModal`. Cada cambio guarda `checklist` dentro de `_sync_metadata`, intenta PATCH a `/api/microsoft/planner/tasks/[taskId]` y marca `pending_planner_update` cuando Planner no responde. `useActivities.updateActivity` ahora permite `_sync_metadata`, y `SyncEngine` procesa `pending_planner_update` para reintentar el PATCH.

Prevention Rule:
**Autosave External State**: Si un editor usa auto-save basado en `react-hook-form`, cualquier estado externo al formulario (checklists, adjuntos, asistentes, tags, ordenamientos) debe tener su propio autosave o debe sincronizarse explicitamente al form. Si el estado se guarda en metadata, la allowlist del hook de persistencia debe incluir esa columna.

Tags:
[activities] [planner] [checklist] [autosave] [dexie] [supabase] [sync]

---

## [Bug ID: 20260710-03]

Context:
Filtrado de actividades para roles restringidos, como VENDEDOR, en `app/actividades/page.tsx` durante el estado inicial de carga cuando `useCurrentUser` todavia no ha poblado `user`.

What I Did:
La logica original usaba una condicion equivalente a `if (!canViewAll && user) { ... return false; }`. Cuando `user` era `null` durante la carga, la condicion completa era falsa y se saltaba el filtro de rol.

Problem:
Un VENDEDOR podia ver momentanea o permanentemente todas las actividades al seleccionar "Todas las actividades", porque el filtro de seguridad no se aplicaba mientras `user` estaba vacio.

Root Cause:
Combinar la negacion de permiso (`!canViewAll`) con la presencia del usuario (`&& user`) crea un bypass fail-open. Si `user` aun no esta disponible, el bloque que debia ocultar registros no autorizados no corre.

Fix Applied:
Se separaron las condiciones: primero se verifica `if (!canViewAll)` y dentro se valida explicitamente `if (!user) return false`, denegando acceso mientras el usuario carga.

Prevention Rule:
**Fail-Secure Role Filters**: En filtros client-side donde la falta de permiso debe ocultar datos, nunca combines el check de permiso con el null-check del usuario usando `&&`. Si el usuario no esta cargado, el filtro debe negar por defecto.

Tags:
[react] [security] [data-leak] [filtering]

---

## [Bug ID: 20260710-04]

Context:
Filtrado por rol en hooks server-side (`useAccountsServer.ts`, `useOpportunitiesServer.ts`) al restringir visibilidad para VENDEDOR.

What I Did:
La logica incluia `const ids = [currentUserId, ...(user?.coordinadores || [])]` para determinar que registros podia ver un VENDEDOR.

Problem:
Los VENDEDORES podian ver cuentas y oportunidades propiedad de sus coordinadores. Si un coordinador tenia muchas cuentas, el vendedor heredaba visibilidad ascendente, saltandose la regla de "solo lo propio".

Root Cause:
Interpretacion incorrecta de `user.coordinadores`: ese arreglo contiene IDs de jefes del usuario, no subordinados. Un vendedor nunca debe ver datos de su jefe; solo un COORDINADOR debe ver hacia abajo usando `subordinateIds`.

Fix Applied:
Se elimino `user?.coordinadores` del conjunto de IDs permitidos para VENDEDOR. Para vendedores la lista queda estrictamente `[currentUserId]`; para coordinadores se usa `[currentUserId, ...subordinateIds]`.

Prevention Rule:
**No Upward Visibility**: Nunca concedas acceso a registros cuyo propietario este en `user.coordinadores`. Eso es visibilidad ascendente y es una fuga de seguridad. Usa `subordinateIds` solo para visibilidad descendente de managers y `currentUserId` para contribuidores individuales.

Tags:
[react] [security] [data-leak] [filtering] [rbac]

---

## [Bug ID: 20260714-01]

Context:
`app/cuentas/page.tsx`. Al seleccionar una cuenta en la tabla, el estado `editingAccount` se actualizaba inmediatamente pero el parámetro `id` de la URL se actualizaba mediante un useEffect con debounce de 500ms.

Problem:
Al seleccionar una cuenta diferente en la tabla, el panel se actualizaba temporalmente pero inmediatamente volvía a la cuenta anterior, impidiendo cambiar de selección.

Root Cause:
El `useEffect` de deep-linking se disparaba debido al cambio de `editingAccount?.id`. Al evaluar que el `id` en la URL era diferente del nuevo `editingAccount.id` (porque la URL aún no se había actualizado por el debounce de 500ms), el efecto asumía que la URL tenía la verdad y revertía `editingAccount` a la cuenta del ID viejo de la URL.

Fix Applied:
Se implementó un ref `lastProcessedUrlIdRef` para almacenar el último ID de la URL que fue procesado. Si el ID de la URL no ha cambiado con respecto al de la referencia, el efecto retorna inmediatamente, evitando revertir los cambios de selección local que aún no se han reflejado en la URL.

Prevention Rule:
**Debounced URL State Sync vs Deep Linking**: Al sincronizar un estado local con la URL de forma asíncrona o mediante un debounce, el efecto de "deep linking" (que sincroniza de la URL al estado) debe ignorar los cambios que provienen del estado local. Usa una referencia (`useRef`) para recordar el último parámetro de la URL procesado y evitar bucles o reversiones de estado indeseados mientras la URL se pone al día.

Tags:
[react] [deep-linking] [state-sync] [debounce] [accounts]

---

## [Bug ID: 20260724-01]

Context:
`app/informes/page.tsx` y exportación de informes / Proyección S&OP a Excel y CSV.

Problem:
La exportación de informes (especialmente la Proyección S&OP, Cotizaciones y Contactos) arrojaba error "column CRM_Pedidos.fecha_facturacion does not exist" o generaba archivos con columnas de nombres/importes en blanco.

Root Cause:
1. `CRM_Pedidos` no posee columnas `fecha_facturacion` ni `fecha_entrega`; las columnas reales en PostgreSQL provienen de campos SAP (`"EXTRA_Fecha de facturación"` y `"EXTRA_Fecha mínima requerida por comercial/cliente"`). Al consultar columnas inexistentes, Supabase devolvía error 42703.
2. `CRM_Contactos` usa la columna `nombre` en lugar de `nombres` y `apellidos`.
3. `CRM_Cotizaciones` usa `numero_cotizacion`, `total_amount` y `status` en lugar de `codigo`, `total_final` y `estado`.
4. `CRM_Oportunidades` no vinculaba `probabilidad` con la clave `probability` usada en el encabezado del informe.

Fix Applied:
1. Se corrigió la consulta `.select()` de `CRM_Pedidos` especificando los nombres de columnas de Supabase entre comillas dobles y con valores de respaldo (`closeDate`, `expectedCloseDate`).
2. Se mejoró `getYearAndMonth` para soportar formatos `DD/MM/YYYY`, `YYYY-MM-DD` e ISO.
3. Se alinearon los mapeos de `flattenFn` para Contactos, Cotizaciones, Oportunidades y Cuentas con las columnas reales de las tablas `CRM_*`.

---

## [Bug ID: 20260821-01]

Context:
`lib/sync.ts` y modo snapshot (`_complete_snapshot_`) en sincronización offline contra la función RPC `process_field_updates`.

Problem:
Al sincronizar cuentas en modo snapshot con números de NIT de 10 o más dígitos (o strings formateados), PostgreSQL arrojaba el error: `value "..." is out of range for type integer [Context: _complete_snapshot_ (INSERT)]` o `invalid input syntax for type integer`, abortando la inserción.

Root Cause:
Fix Applied:
Se agregó sanitización defensiva en `SyncEngine` (`lib/sync.ts`) para `CRM_Cuentas` antes de enviar el RPC: si `nit` no es un entero puro o supera `MAX_INT32 = 2147483647`, se establece en `null`, garantizando que `nit_base` conserve el NIT íntegro sin generar errores en PostgreSQL.

Prevention Rule:
**Integer Bounds Checking in Snapshot RPCs**: Al enviar payloads consolidados (`_complete_snapshot_`) a funciones dinámicas en PostgreSQL, asegurarse de que los campos con columnas legacy de tipo `integer` estén acotados (`<= 2147483647`) o sean enviados como `null` cuando exista una columna `text` correspondiente (`nit_base`).

Tags:
[sync] [snapshot] [postgres] [integer-range] [nit] [lww]

---

## [Bug ID: 20260821-02]

Context:
`lib/sync.ts`, ciclo de sincronización y generación de ítems en la cola `db.outbox`.

Problem:
Al editar un registro en la aplicación o iniciar la sincronización, el contador de pendientes se disparaba a más de 1,600 elementos ("Pendientes: 1685"), generando un bucle de carga masiva en el Outbox.

Root Cause:
1. Dentro de `pushBatch`, una validación de auto-curación consultaba `CRM_Cuentas` en Supabase con el JWT del asesor para verificar cuentas vinculadas a oportunidades del lote. Debido a políticas de RLS o latencia, la consulta devolvía menos cuentas, asumiendo que "faltaban" y re-encolando un nuevo snapshot con un UUID aleatorio (`uuidv4()`) en cada ciclo de sincronización.
2. La respuesta del RPC `process_field_updates` para `_complete_snapshot_` no completaba en bloque todas las mutaciones previas del mismo `entity_id`.
3. La compactación previa en `resetStuckItems` ignoraba ítems con `_complete_snapshot_`, impidiendo que los snapshots duplicados se fusionaran.

Fix Applied:
1. Se eliminó la re-consulta ciega dentro de `pushBatch`.
2. Se implementó deduplicación universal en `resetStuckItems()` que colapsa cualquier colección de snapshots y mutaciones repetidas de una misma entidad en su versión más reciente.
3. Se actualizó el procesador de respuesta del RPC para marcar como `COMPLETED` todas las mutaciones del mismo `entity_id` tras un snapshot exitoso.

Prevention Rule:
**Idempotent Outbox Mutations**: Las funciones de sincronización por lotes (`pushBatch`) nunca deben generar nuevas mutaciones de Outbox durante la ejecución del lote con IDs aleatorios. Cualquier auto-curación y compactación debe ser idempotente y ejecutarse antes del bucle de envío.

Tags:
[sync] [outbox] [deduplication] [infinite-loop] [self-healing]

---

## [Bug ID: 20260821-03]

Context:
`lib/sync.ts` y `lib/stores/useSyncStore.ts`, ciclo de sincronización reactiva al guardar/editar registros.

Problem:
Al editar cualquier campo de un registro (por ejemplo, el nombre de una cuenta), el navegador iniciaba una descarga masiva de miles de registros de todas las tablas ("descargando cientos de datos").

Root Cause:
1. `queueMutation` disparaba `triggerSync()`, el cual ejecutaba `pullChanges()` en cada mutación individual/autosave.
2. `useSyncStore` no utilizaba persistencia en `localStorage` para `lastSyncTime`, por lo que cada recarga o sesión nueva iniciaba con `lastSyncTime = null`, provocando que `pullChanges()` hiciera una descarga completa inicial de 3,000 cuentas, 3,000 oportunidades, 3,000 contactos, 3,000 cotizaciones, etc.

Fix Applied:
1. Se añadió `triggerPush()` a `SyncEngine` para que `queueMutation` realice un envío inmediato y ligero de los cambios locales sin descargar ninguna tabla.
2. Se configuró el middleware `persist` de Zustand en `useSyncStore` para guardar `lastSyncTime` en `localStorage`, garantizando que cualquier pull posterior sea estrictamente incremental (`gte('updated_at', lastSync)`).

Prevention Rule:
**Decouple Push from Pull in Local-First Outbox**: Las mutaciones locales del usuario deben disparar únicamente operaciones de envío (*push*). Las descargas completas o incrementales (*pull*) deben estar desacopladas y ejecutarse por intervalos de fondo, al iniciar la aplicación o por acción explícita del usuario.

Tags:
[sync] [push-pull-decoupling] [zustand-persist] [incremental-sync] [outbox]

---

## [Bug ID: 20260821-04]

Context:
`lib/sync.ts`, bloque `finally` de reintentos en `triggerSync()`.

Problem:
Al recargar la página en localhost o existir ítems en estado `FAILED` o `PENDING` en el Outbox, el motor de sincronización iniciaba un bucle infinito que ejecutaba `pullChanges()` cada 100ms, volviendo a descargar todas las tablas de Supabase continuamente.

Root Cause:
En el bloque `finally` de `triggerSync()`, al detectar ítems restantes para reintento se invocaba recursivamente `setTimeout(() => this.triggerSync(), ...)`. Al invocar `triggerSync` en vez de `triggerPush`, cada iteración de reintento del lote ejecutaba nuevamente la fase de descarga (`pullChanges`), saturando la red y la CPU.

Fix Applied:
Se cambió la reprogramación de reintentos en el bloque `finally` para invocar exclusivamente `this.triggerPush()`. La fase de descarga (`pullChanges`) queda confinada a ejecuciones únicas e independientes.

Prevention Rule:
**Never Retry Pull in Outbox Processing Loops**: Los bucles de reintento de la cola de salida (*outbox retry loops*) deben invocar únicamente funciones de envío (*push-only*). Jamás se debe invocar una rutina que contenga descargas (*pull*) dentro de la lógica de reintento de mutaciones.

Tags:
[sync] [infinite-pull-loop] [outbox-retry] [push-only]

---

## [Bug ID: 20260821-05]

Context:
`lib/hooks/useFormAutoSave.ts` y `lib/sync.ts` (`queueMutation`).

Problem:
Al editar un formulario (como el nombre de una cuenta), se acumulaban decenas o cientos de mutaciones idénticas (`_complete_snapshot_`) en la cola de salida (Outbox).

Root Cause:
1. En `useFormAutoSave.ts`, la suscripción a `form.watch` retornaba una función `() => clearTimeout(timer)` que no es ejecutada por el callback de react-hook-form, disparando un temporizador no cancelado por cada pulsación de tecla.
2. En `queueMutation`, cada llamada encolaba un nuevo registro con `id = uuidv4()` sin verificar si ya existía una mutación pendiente para la misma entidad en Dexie.

Fix Applied:
1. Se implementó `timerRef` persistente en `useFormAutoSave` para limpiar el debounce correctamente antes de iniciar un nuevo temporizador.
2. Se implementó deduplicación/upsert in-place en `queueMutation` al momento de encolar (`db.outbox.update(existing.id)`).

Prevention Rule:
**Debounce Cleanup via useRef and Enqueue-Time In-Place Upsert**: Todos los hooks de auto-guardado deben manejar temporizadores de debounce mediante `useRef` explícito. Las funciones de encolado del Outbox deben realizar un *upsert in-place* sobre mutaciones pendientes de la misma entidad para prevenir proliferación de registros redundantes.

Tags:
[autosave] [debounce-ref] [enqueue-upsert] [outbox-dedup]

---

## [Bug ID: 20260821-06]

Context:
`lib/sync.ts`, `components/layout/AppLayout.tsx` y mantenimiento de catálogos.

Problem:
Una recarga, el retorno a la pestaña, el intervalo de cinco minutos o un cambio menor podían volver a descargar ciudades, departamentos, países, fases y demás catálogos completos.

Root Cause:
Los catálogos no tenían vigencia propia y formaban parte de cada `pullChanges()`. Además, algunas operaciones administrativas usaban una sincronización global para refrescar una sola tabla.

Fix Applied:
Se creó un cursor de catálogo con TTL de 24 horas, se paginaron todos los catálogos y se añadió `refreshPhases()` para la recarga dirigida. Los cambios de clasificación actualizan Dexie directamente y ya no disparan un pull global.

Prevention Rule:
**Catalog Sync Has Its Own Lifecycle**: Los catálogos de baja volatilidad deben tener cursor/TTL independiente y refrescos dirigidos. Una mutación de configuración nunca debe descargar todas las tablas del CRM.

Tags:
[sync] [catalogs] [ttl] [pagination] [network]

---

## [Bug ID: 20260821-07]

Context:
`lib/sync.ts`, cursores incrementales y recuperación de pulls parciales.

Problem:
Si una tabla fallaba durante el pull, el error se registraba pero la sincronización podía considerarse terminada y avanzar el cursor. También se tomaba la hora al final, creando una ventana en la que un cambio remoto podía quedar fuera para siempre.

Root Cause:
Los errores internos se absorbían y el cursor global se actualizaba aunque el conjunto no fuera consistente. El límite superior de la ventana no se capturaba antes de empezar.

Fix Applied:
El motor captura `syncUpperBound` al inicio, limita cada consulta incremental a esa frontera, acumula y propaga cualquier error parcial y solo persiste el cursor durable en Dexie cuando todo el pull termina correctamente. El cursor queda aislado por usuario y tabla lógica.

Prevention Rule:
**Commit Cursor Only After Atomic Pull Success**: Un cursor incremental es un commit. Debe avanzar únicamente si todas las lecturas cubiertas por su ventana finalizaron, usando un límite superior capturado antes del pull.

Tags:
[sync] [cursor] [partial-failure] [data-loss] [indexeddb]

---

## [Bug ID: 20260821-08]

Context:
`lib/sync.ts`, ciclo de vida y reintentos del Outbox.

Problem:
Los reintentos se consumían casi de inmediato y, al llegar al máximo, la mutación se borraba. Una corrección posterior del usuario podía conservar el contador agotado y volver a fallar sin oportunidad real de recuperación.

Root Cause:
No existía `next_attempt_at`, el backoff no gobernaba la selección del lote y el estado terminal se modelaba como eliminación.

Fix Applied:
Se añadió backoff exponencial, selección exclusiva de mutaciones vencidas, estado `DEAD_LETTER`, recuperación manual y reactivación automática al editar nuevamente la entidad. Ningún error agotado elimina el cambio del usuario.

Prevention Rule:
**Failed Sync Data Is Evidence, Not Garbage**: Una mutación agotada debe quedar visible y recuperable. El retry count, error y próxima fecha de intento deben persistir; nunca se debe borrar automáticamente información no sincronizada.

Tags:
[sync] [outbox] [retry] [dead-letter] [data-preservation]

---

## [Bug ID: 20260821-09]

Context:
`lib/hooks/useFormAutoSave.ts` y callbacks inline de formularios.

Problem:
Un solo cambio podía no guardarse cuando el componente se volvía a renderizar antes de vencer el debounce.

Root Cause:
La suscripción dependía de la identidad de `onSave`. Los callbacks inline cambiaban en cada render, el cleanup cancelaba el temporizador pendiente y no llegaba a ejecutarse el guardado.

Fix Applied:
`onSave` se conserva en un ref actualizado y la suscripción depende únicamente de `form` y `delay`. Una prueba con temporizadores simulados verifica que un cambio se guarda exactamente una vez aunque el callback cambie de identidad.

Prevention Rule:
**Debounced Subscriptions Must Read the Latest Callback Through a Ref**: No incluyas callbacks inline en las dependencias de una suscripción cuyo cleanup cancela trabajo pendiente.

Tags:
[react] [autosave] [debounce] [use-ref] [regression-test]

---

## [Bug ID: 20260821-10]

Context:
`lib/sync.ts` y deltas de Supabase/PostgREST.

Problem:
Consultas supuestamente completas quedaban limitadas al máximo de filas del API. Además, las ediciones de `CRM_PedidoItems` no aparecían porque el pull incremental filtraba por `created_at`.

Root Cause:
No se recorrían rangos con orden determinista y la tabla de ítems no disponía de una marca de actualización mantenida por la base de datos.

Fix Applied:
Se implementó paginación por `.range()` con orden estable y topes de seguridad. La migración añade `updated_at`, trigger e índice a `CRM_PedidoItems`, y el cliente usa ese campo para sus deltas.

Prevention Rule:
**Every Incremental Collection Needs Pagination and a Mutable Cursor Column**: Toda tabla sincronizada debe tener orden estable, paginación explícita y `updated_at` actualizado en cada modificación.

Tags:
[supabase] [postgrest] [pagination] [updated-at] [pedido-items]

---

## [Bug ID: 20260821-11]

Context:
RPC PostgreSQL `process_field_updates` y estrategia LWW por campo.

Problem:
La función aceptaba un nombre de tabla y `p_user_id` proporcionados por el navegador, operaba como `SECURITY DEFINER` y la ruta de actualización de un solo campo no avanzaba su timestamp en `_sync_metadata`. La respuesta tampoco identificaba inequívocamente la mutación del Outbox.

Root Cause:
El contrato del RPC mezclaba privilegios elevados, SQL dinámico y datos de identidad no verificados. El resultado se correlacionaba por entidad/campo, que no es único cuando existen ediciones concurrentes.

Fix Applied:
La migración mueve la implementación heredada a un esquema no expuesto, la convierte en `SECURITY INVOKER`, crea un wrapper público con lista blanca de tablas y validación `p_user_id = auth.uid()`, repara el timestamp LWW y devuelve `mutation_id`. El acceso queda sujeto a RLS.

Prevention Rule:
**Dynamic Sync RPCs Must Be Allowlists Under RLS**: Nunca combines tabla arbitraria, identidad enviada por el cliente y `SECURITY DEFINER`. Correlaciona cada resultado por un ID de mutación estable.

Tags:
[supabase] [postgres] [rls] [rpc] [security] [lww]

---

## [Bug ID: 20260821-12]

Context:
`lib/sync.ts`, recuperación de elementos `SYNCING` y concurrencia entre pestañas.

Problem:
Una pestaña podía devolver inmediatamente a `PENDING` las mutaciones que otra pestaña acababa de reclamar, ocasionando envíos duplicados.

Root Cause:
`resetStuckItems()` trataba cualquier estado `SYNCING` como abandonado, sin registrar cuándo empezó el intento ni respetar una concesión temporal.

Fix Applied:
El reclamo del lote y su paso a `SYNCING` ocurren en una transacción Dexie; se registra `last_attempt_at` y solo se recuperan concesiones vencidas después de dos minutos.

Prevention Rule:
**Outbox Claims Need a Lease**: Reclama lotes atómicamente y no recicles trabajo `SYNCING` activo. La recuperación debe depender de una marca temporal y un timeout explícito.

Tags:
[sync] [multi-tab] [lease] [dexie] [idempotency]

---

## [Bug ID: 20260821-13]

Context:
`lib/sync.ts`, operación administrativa `cleanResync()`.

Problem:
La resincronización limpia podía fallar antes del pull o volver a usar un cursor obsoleto después de vaciar IndexedDB.

Root Cause:
El procedimiento referenciaba tablas Dexie inexistentes (`products`, `priceList`), llamaba un método Zustand que no existía y no eliminaba el cursor durable correspondiente al usuario.

Fix Applied:
Se alineó la transacción con las tablas reales, se corrigió la API del store, se preserva todo el Outbox —incluido `DEAD_LETTER`— y se elimina/recrea el cursor durable solo después de un pull completo exitoso.

Prevention Rule:
**Recovery Paths Must Be Tested Against the Current Local Schema**: Los flujos de recuperación no pueden depender de nombres históricos ni de cursores externos a la base local que acaban de limpiar.

Tags:
[sync] [recovery] [dexie] [cursor] [schema-drift]

## [Bug ID: 20260824-01]

Context:
`components/tiendas/CreateStoreSaleForm.tsx`, selectores dependientes de País, Departamento, Canal y Asesor.

Problem:
Flickering / parpadeo continuo en el selector de departamentos que impedía seleccionar departamentos o los revertía de inmediato.

Root Cause:
Dependencia circular reactiva entre `selectedDept`, `filteredAdvisors` y `selectedAdvisorId`. Un `useEffect` pasivo de sincronización bidireccional sobreescribía `departamento_id` cada vez que cambiaba el asesor o el departamento no coincidía con el asesor anterior, y otro `useEffect` auto-seleccionaba asesor cada vez que `filteredAdvisors` cambiaba, provocando un bucle infinito de re-renders.

Fix Applied:
Se eliminaron los `useEffect`s pasivos que forzaban la selección y sobreescritura de valores. Se delegó el reseteo de asesor (`setValue("asesor_id", "")`) a los eventos `onChange` explícitos de País, Departamento y Canal, y se añadió la opción por defecto `"Seleccione un asesor..."` con validación Zod.

Prevention Rule:
**Never Use Passive useEffects for Multi-Select Cascades**: El reseteo o propagación entre campos de formulario en cascada debe ocurrir en los manejadores de eventos de usuario (`onChange`), nunca en efectos reactivos que reaccionen a los propios valores que modifican.

## [Bug ID: 20260824-02]

Context:
`components/tiendas/CreateStoreSaleForm.tsx`, `lib/sync.ts` y `lib/hooks/useAccounts.ts`. Fallo en cola de sincronización `Contacto - _complete_snapshot_ FAILED` y falta de detección temprana de cuentas/contactos duplicados en el formulario de tienda.

Problem:
Al registrar clientes o ventas en el módulo de Tiendas, mutaciones de contactos (`CRM_Contactos`) quedaban atascadas en estado `FAILED` (`_complete_snapshot_ FAILED`) por violaciones de clave foránea `fk_crmcontactos_account` o de unicidad `unique_active_contact_phone`. Adicionalmente, el formulario no alertaba tempranamente si el NIT, teléfono o email ya pertenecían a un cliente existente.

Root Cause:
1. `resolveDuplicateAccount()` en `lib/sync.ts` solo actualizaba mutaciones donde `field_name === 'account_id'`, omitiendo las mutaciones de tipo snapshot (`_complete_snapshot_`) cuyo `account_id` está dentro del objeto `new_value`. Al reintentar, el snapshot enviaba el `badAccountId` inexistente.
2. `SyncEngine.pushBatch` no interceptaba los errores de duplicidad de teléfono (`unique_active_contact_phone`) ni de cuenta huérfana para contactos, dejando el ítem permanentemente en `FAILED`.
3. El formulario no advertía al usuario en tiempo real cuando ingresaba un NIT, teléfono o email de un cliente existente, ni pasaba los datos personalizados de contacto al crear la cuenta.

Fix Applied:
1. Se extendió `resolveDuplicateAccount` para escanear y actualizar `account_id` dentro de todos los snapshots `_complete_snapshot_` en el outbox.
2. Se implementaron los métodos de auto-curación `healDuplicateContactPhone` y `healOrphanedContactAccount` en `SyncEngine`.
3. Se integró detección temprana reactiva en `CreateStoreSaleForm.tsx` para `nit_base`, `telefono` y `email` con badges de advertencia visual y botón de acción rápida `⚡ Vincular a este cliente`.
4. Se habilitó el paso de `initialContactData` en `useAccounts.createAccount` para conservar datos reales de contacto.

Prevention Rule:
## [Bug ID: 20260826-01]

Context:
`supabase/migrations/` y función RPC `process_field_updates` en Supabase/PostgreSQL.

Problem:
Al sincronizar mutaciones de tipo snapshot (`_complete_snapshot_`) o campos individuales que contienen arreglos (como `contactos_ids` en `CRM_Oportunidades`), PostgreSQL arrojaba el error:
`malformed array literal: "[]" [Context: _complete_snapshot_ (INSERT)]`
provocando que el registro de oportunidad cayera a `DEAD_LETTER` y, en consecuencia, la actividad vinculada fallara por violación de clave foránea `fk_crmact_opp`.

Root Cause:
En la función dinámica `process_field_updates`, la conversión de valores para la consulta SQL usaba extracción de texto simple `($2->>'col')::udt_name`.
Cuando la columna es de tipo arreglo en PostgreSQL (ej. `uuid[]` cuyo `udt_name` es `_uuid`, `_text`, etc.), la extracción JSON a texto produce `"[]"`, el cual es un formato JSON con corchetes y NO una sintaxis de literal de arreglo de PostgreSQL (`"{}"`), causando el error `22P02: malformed array literal`.

Fix Applied:
1. Se actualizó la función `public.process_field_updates` en PostgreSQL para detectar si el tipo de columna es un arreglo usando `LEFT(v_col_type, 1) = '_'` (evitando el comodín de un solo caracter en SQL `LIKE '_%'` que accidentalmente coincidía con tipos como `varchar` y producía `type "archar" does not exist`).
2. Se implementó una cláusula `CASE` que convierte arreglos JSONB usando `jsonb_array_elements_text()` y `array_agg(elem::base_type)` con fallback a `ARRAY[]::base_type[]`, manejando tanto `_complete_snapshot_` como actualizaciones individuales.
3. Se generó la migración `20260826_fix_process_field_updates_array_types.sql`.

Prevention Rule:
**Never Use Unescaped SQL LIKE '_%' For Underscore Matching**: En SQL / PL/pgSQL, el caracter `_` es un comodín que coincide con cualquier caracter individual (haciendo que `varchar` coincida con `_%`). Para verificar si un string inicia con un guión bajo literal, usar siempre `LEFT(col, 1) = '_'` o `starts_with(col, '_')`.
**JSONB Arrays Must Be Aggregated to Postgres Arrays**: En funciones RPC dinámicas en PL/pgSQL, nunca castear un JSONB array extrayendo texto plano `($2->>'col')::array_type`. Siempre usar `jsonb_array_elements_text` + `array_agg` para construir arreglos nativos de PostgreSQL.

Tags:
[sync] [postgres] [rpc] [array-literal] [opportunities] [dead-letter] [sql-like-wildcard]

---

## [Bug ID: 20260826-02]

Context:
`lib/sync.ts`, `lib/hooks/useOpportunities.ts`, `lib/hooks/useAccounts.ts` y RPC `process_field_updates` en Supabase/PostgreSQL al eliminar oportunidades/cotizaciones o sincronizar snapshots de `CRM_CotizacionItems`.

Problem:
Al eliminar una oportunidad (o cotizaciones/cuentas con ítems), la mutación snapshot de `CRM_CotizacionItems` encolada en el Outbox fallaba sistemáticamente arrojando el error:
`[FAILED] CRM_CotizacionItems (_complete_snapshot_): column "subtotal" can only be updated to DEFAULT [Context: _complete_snapshot_ (UPDATE)]`
quedando atascada en el Outbox y bloqueando la sincronización de ítems eliminados.

Root Cause:
1. La columna `subtotal` de `CRM_CotizacionItems` es una columna generada en PostgreSQL (`is_generated = 'ALWAYS'`, expresión: `(cantidad * COALESCE(final_unit_price, precio_unitario))`). PostgreSQL prohíbe explícitamente actualizar o insertar valores en columnas generadas que no sean `DEFAULT`.
2. Al ejecutar `deleteOpportunity` (`useOpportunities.ts`) y `deleteAccount` (`useAccounts.ts`), se encolaba la mutación `{ ...item, is_deleted: true }` conservando la propiedad `subtotal` que proviene del almacenamiento local de Dexie.
3. El filtro en `lib/sync.ts` solo descartaba mutaciones donde `u.field === 'subtotal'`, pero omitía limpiar la clave `subtotal` contenida dentro de los objetos de modo snapshot `u.field === '_complete_snapshot_'`.
4. El RPC `process_field_updates` en PostgreSQL no comprobaba si las columnas detectadas en `information_schema.columns` eran columnas generadas (`is_generated = 'ALWAYS'`), intentando agregarlas a las cláusulas `UPDATE` e `INSERT`.

Fix Applied:
1. Se actualizó `public.process_field_updates` en PostgreSQL para consultar `is_generated` y omitir cualquier columna donde `COALESCE(is_generated, 'NEVER') = 'ALWAYS'`. (Migración: `20260826_fix_process_field_updates_generated_columns.sql`).
2. Se actualizó `lib/sync.ts` en `pushChanges` para limpiar la propiedad `subtotal` de los snapshots `_complete_snapshot_` de `CRM_CotizacionItems` antes de enviarlos al RPC, y en `queueMutation` para evitar persistir `subtotal` en la cola de salida.
3. Se corrigió `deleteOpportunity` en `lib/hooks/useOpportunities.ts` y `deleteAccount` en `lib/hooks/useAccounts.ts` desestructurando `{ subtotal, ...itemData }` antes de encolar las mutaciones de soft-delete.

## [Bug ID: 20260826-03]

Context:
`lib/utils.ts` (`includesNormalized`, `matchesSearchTokens`), `components/usuarios/UserList.tsx`, `components/cuentas/UserPickerFilter.tsx` y políticas RLS de `CRM_Usuarios` en Supabase/PostgreSQL.

Problem:
Al entrar al módulo de Gestión de Usuarios (`/usuarios`) o al abrir el selector de usuarios en filtros (`UserPickerFilter`), la lista aparecía vacía ("0 usuarios", "No se encontraron usuarios") a pesar de existir usuarios válidos en la base de datos.

Root Cause:
1. Las funciones utilitarias `includesNormalized` y `matchesSearchTokens` contenían una validación estricta `if (!text || !searchQuery) return false;`. Al cargar la interfaz con `searchTerm = ""` (cadena vacía inicial), `includesNormalized` retornaba `false`, filtrando todos los registros.
2. La tabla `CRM_Usuarios` en Supabase tenía activado RLS pero solo contaba con políticas asignadas al rol `authenticated`. Al realizar consultas durante la inicialización o antes de que el JWT del cliente SSR estuviese completamente adjunto, PostgREST evaluaba el rol `public`/`anon` y devolvía 0 registros.

Fix Applied:
1. Se actualizaron `includesNormalized` y `matchesSearchTokens` en `lib/utils.ts` para retornar `true` cuando `!searchQuery || !searchQuery.trim()`, comportándose de forma consistente con `String.prototype.includes("")`.
2. Se añadió de forma explícita y defensiva la condición `!searchTerm.trim() || ...` en `UserList.tsx` y `UserPickerFilter.tsx`.
3. Se creó y aplicó la política RLS `"Allow read access to public for CRM_Usuarios"` para permitir lectura de usuarios a nivel general en directorios y selectores (Migración: `20260826_allow_public_read_crm_usuarios.sql`).

Prevention Rule:
**Empty Search Queries Must Match Everything & User Directory Read Access**: Toda función de coincidencia de texto debe retornar `true` ante un query vacío. Tablas transversales de lectura como `CRM_Usuarios` deben tener políticas `FOR SELECT TO public` para evitar listas vacías durante la carga y refresco de tokens.

Tags:
[ui] [search] [filtering] [users] [utils] [rls] [supabase]

## [Bug ID: 20260827-02]

Context:
Búsqueda y filtrado multi-módulo (`lib/utils.ts`, `lib/hooks/useAccountsServer.ts`, `lib/hooks/useOpportunitiesServer.ts`, `lib/hooks/useActivitiesServer.ts`, `lib/hooks/useContactsServer.ts`, `lib/hooks/useProducts.ts`, `app/pedidos/page.tsx`, `components/usuarios/UserList.tsx`, `components/cuentas/UserPickerFilter.tsx`, `components/ui/SearchableSelect.tsx`, `components/tiendas/CreateStoreSaleForm.tsx`, `components/comisiones/`).

Problem:
Al buscar palabras con tildes, en orden invertido o con múltiples términos, el buscador no encontraba registros o devolvía resultados imprecisos debido a substrings rígidos en `ilike` y comparaciones `.includes()` sensibles a diacríticos. Además, en componentes de servidor (`useAccountsServer.ts`, etc.) faltaba posfiltrado estricto con tokens normalizados.

Root Cause:
1. `ilike` en SQL/PostgREST es sensible a acentos ('É' != 'e') y solo busca subcadenas contiguas exactas.
2. Los filtros en memoria (`localAccounts`, `data.filter`, `cmdk` en `SearchableSelect`) usaban `toLowerCase().includes()`, fallando ante tildes y palabras fuera de orden.
3. `matchesSearchTokens` no soportaba arrays de campos simultáneos.

Fix Applied:
1. Se extendió `matchesSearchTokens` en `lib/utils.ts` para soportar strings individuales o arrays de campos, normalizando acentos (`removeAccents`) y verificando que todos los tokens estén presentes en cualquier orden.
2. Se añadió `getSearchTokens` en `lib/utils.ts` para tokenizar búsquedas en el servidor Supabase.
3. Se integró `matchesSearchTokens` y tokenización en todos los hooks de servidor y vistas cliente (`useAccountsServer`, `useOpportunitiesServer`, `useActivitiesServer`, `useContactsServer`, `useProducts`, `app/pedidos`, `UserList`, `UserPickerFilter`, `SearchableSelect`, `CreateStoreSaleForm`, `CommissionCategoryManager`, `BonusRulesManager`, `CommissionRuleForm`).
4. Se agregó filtro personalizado con `matchesSearchTokens` a `<Command>` en `SearchableSelect.tsx`.

Prevention Rule:
**Universal Token Search**: Toda búsqueda de usuario (servidor y cliente) debe tokenizarse, ser insensible a mayúsculas/minúsculas y acentos (`removeAccents`), y buscar en arrays de campos con `matchesSearchTokens`.

Tags:
[search] [filtering] [normalization] [accents] [tokens] [performance]

## [Bug ID: 20260828-01]

Context:
`lib/db.ts`, `lib/sync.ts`, hooks CRUD offline y layout autenticado.

Problem:
Una sesion podia reutilizar datos IndexedDB de otro usuario y un cierre entre guardar la entidad y crear su mutacion de outbox podia producir un cambio local imposible de sincronizar.

Root Cause:
La base Dexie era un singleton compartido y la identidad local no era una frontera de almacenamiento. Entidades y outbox se confirmaban en transacciones separadas.

Fix Applied:
Se activo una base fisica por `user.id`; la migracion legado se reclama una sola vez y conserva el origen. Se introdujo `commitLocalChanges()` para confirmar datos y outbox en la misma transaccion y se migraron los hooks activos. Los reintentos reutilizan el `mutation_id` persistido y la UI muestra `Guardado`, `Pendiente` o `Requiere atencion`.

## [Bug ID: 20260831-01]

Context:
`lib/sync.ts`, `lib/hooks/useAccounts.ts`, `components/cuentas/AccountForm.tsx`, `app/cuentas/nueva/CreateAccountWizard.tsx`, `lib/pedidoFormalization.ts` y tabla `CRM_Cuentas` en Supabase/PostgreSQL.

Problem:
Al guardar o editar una cuenta sin NIT en el CRM o tiendas, la sincronización fallaba y la mutación caía en `DEAD_LETTER`:
`duplicate key value violates unique constraint "idx_crmcuentas_nit_base_root" [Context: _complete_snapshot_ (UPDATE)]`

Root Cause:
1. El formulario/código enviaba `nit_base: ""` (cadena vacía) en lugar de un valor único o no permitía cuentas sin NIT. Para PostgreSQL, `""` es un valor de texto real (`"" = ""` en índices únicos), por lo que la segunda cuenta guardada con texto vacío violaba la restricción de unicidad de cuentas principales `idx_crmcuentas_nit_base_root`.
2. Las cuentas creadas en tiendas o ferias sin NIT no tenían un identificador formal asignado, pero tampoco debían poder generar pedidos formales sin antes registrar el NIT real numérico del cliente.

Fix Applied:
1. Se creó `lib/nitUtils.ts` con `generateProvisionalNit()`, `isProvisionalNit()` y `isValidRealNit()`.
2. Toda cuenta creada o modificada sin NIT recibe automáticamente un NIT alfanumérico provisional único `PROV-XXXXXXXX`.
3. `SyncEngine` sanitiza defensivamente `CRM_Cuentas` asegurando que `nit_base` nunca viaje vacío o nulo hacia PostgreSQL.
4. En `lib/pedidoFormalization.ts`, `getMissingPedidoFormalizationFields()` valida que `pedido.nit_cliente_final` sea un NIT real numérico (`isValidRealNit()`), bloqueando la formalización y descarga del PDF hasta que el usuario actualice el NIT provisional al NIT real.
5. Se creó la migración `20260831_backfill_provisional_nits.sql` para actualizar cuentas históricas en la base de datos.

Prevention Rule:
**Provisional Unique Identifiers for Partial Domain Entities**: Nunca enviar cadenas vacías (`""`) a columnas con restricciones de unicidad en PostgreSQL. Cuando una entidad requiera identificación posterior, asignarle un identificador provisional alfanumérico único (`PROV-...`) y proteger las operaciones de orden/facturación validando estrictamente el formato real del dominio.

Tags:
[accounts] [nit] [provisional-id] [sync] [dead-letter] [unique-constraint] [pedidos] [formalization]

## [Bug ID: 20260902-01]

Context:
Búsqueda y asignación de colaboradores de Microsoft en el modal de actividades (`CreateActivityModal.tsx`, `lib/microsoft.ts`, `app/api/microsoft/users/route.ts`).

Problem:
Al buscar colaboradores en el paso 3 del wizard de actividades (ej. "luis"), la interfaz no mostraba resultados y desplegaba "No se encontraron personas con \"luis\"".

Root Cause:
1. `searchMicrosoftUsers` en `lib/microsoft.ts` utilizaba en primer orden la API de People Search (`search/query` con entidad `person`), la cual solo indexa interacciones recientes del usuario autenticado; cuando esta respondía HTTP 200 con `hits: []`, retornaba prematuramente un array vacío y nunca ejecutaba las rutas de búsqueda en el directorio del tenant (`/users`).
2. La constante `SCOPES` en `lib/microsoft.ts` no incluía `User.ReadBasic.All`, `User.Read.All` ni `People.Read`.
3. La autenticación en la ruta `/api/microsoft/users` dependía de cookies SSR de un solo chunk (`get(name)` en vez de `getAll()`) y carecía de soporte para token Bearer en cabecera `Authorization`. Si la sesión cookie no estaba presente, retornaba 401 en vez de resolver sobre el directorio de colaboradores.
4. El cliente en `CreateActivityModal.tsx` no enviaba cabecera `Authorization` ni tenía fallback de cliente hacia `CRM_Usuarios` si la API remota tardaba o no respondía.

Fix Applied:
1. Se reestructuró `searchMicrosoftUsers` para buscar en Azure AD vía `https://graph.microsoft.com/v1.0/users?$search=` con header `ConsistencyLevel: eventual`, y como respaldos secuenciales `users?$filter=startsWith(...)`, People Search (`search/query`) y `/me/people`.
2. Se incorporaron `User.ReadBasic.All`, `User.Read.All` y `People.Read` en `SCOPES`.
3. En `app/api/microsoft/users/route.ts`: se migró a `createClient()` de `@/lib/supabase/server` con soporte de cookies chunked (`getAll()`) y lectura de cabecera `Authorization: Bearer <token>`. Si no hay sesión o tokens de Microsoft, consulta `CRM_Usuarios` garantizando siempre HTTP 200 con colaboradores.
4. En `CreateActivityModal.tsx`: la llamada a `/api/microsoft/users` envía la cabecera `Authorization` de la sesión activa, y además implementa un fallback de cliente directo a `CRM_Usuarios` en Supabase si la API remota no retorna resultados o falla la red.
5. Se crearon las suites de pruebas en `pruebas unitarias/microsoftUsersSearch.test.ts` y `pruebas unitarias/microsoftUsersApi.test.ts`.

Prevention Rule:
**Multi-Tier Directory & Fallback Pattern for Graph/Identity Integrations**: Para búsquedas en directorios de Microsoft 365 / Entra ID, consultar siempre `/users` del tenant con `$search` o `$filter` en lugar de limitar la consulta a contactos personales recientes (`person`), y siempre proveer fallbacks encadenados para no devolver arreglos vacíos por respuestas 200 sin hits. En endpoints auxiliares de búsqueda, tolerar auth desacoplada y proveer fallback a datos locales.

Tags:
[microsoft-graph] [azure-ad] [activities] [users-search] [planner] [fallback] [auth-headers]

---

## [Bug ID: 20260902-02]

Context:
Módulo de oportunidades (`lib/hooks/useOpportunitiesServer.ts`, `app/oportunidades/page.tsx`). Filtro por canal, paginación en servidor y maquetación de la tabla Handsontable.

Problem:
1. Al filtrar por canal en oportunidades, el número de registros no disminuía (permanecía en 6882).
2. El filtro tardaba segundos en responder y congelaba la interfaz.
3. Se cargaban las 6882 oportunidades completas en el DOM/Handsontable, inutilizando la paginación y el botón "Cargar más resultados".
4. Experiencia de doble barra de desplazamiento (scroll del contenedor general `<main>` y scroll interno de Handsontable).

Root Cause:
1. `useOpportunitiesServer.ts` solicitaba `vendedor:CRM_Usuarios(full_name)` sin desambiguar la clave foránea. Al existir dos relaciones entre `CRM_Oportunidades` y `CRM_Usuarios` (`owner_user_id` y colaboradores), PostgREST respondía con error HTTP 300 / `PGRST201: Could not embed because more than one relationship was found`.
2. La consulta fallaba y caía al bloque `catch`. En el bloque `catch`, se realizaba un volcado masivo de `db.opportunities.toArray()` sin aplicar el filtro de canal (`channelFilter`) ni paginación (`pageSize`), cargando los 6882 registros de IndexedDB directamente a `data`.
3. En `app/oportunidades/page.tsx`, la altura fija de `HotTable` sumada a los encabezados, contador flotante superior, botón "Cargar más" inferior y padding `pb-12` sobrepasaba el viewport de `<main id="main-content">`, provocando que el contenedor general desplegara una barra vertical externa adicional a la barra interna de la tabla.

Fix Applied:
1. Se especificó la relación foránea explícita `vendedor:CRM_Usuarios!owner_user_id(full_name)` en `useOpportunitiesServer.ts`, resolviendo la ambigüedad en PostgREST y permitiendo que la consulta retorne el conteo exacto y 100 registros en ~100ms.
2. Se unificó la lógica de filtrado y paginación en `fetchOffline` compartida por modo offline y el bloque `catch`, aplicando `channelFilter` y `localOpps.slice(from, to + 1)`.
3. En `app/oportunidades/page.tsx`, se integró el pie de tabla con contador y paginación dentro de la tarjeta desktop, se adaptó la altura dinámica de la tabla (`calc(100vh - 280px)` / `calc(100vh - 490px)`), se ocultó el contador flotante exterior en desktop y se aisló el botón inferior para móvil (`md:hidden`), eliminando el desbordamiento de `<main>` y suprimiendo la doble barra de desplazamiento.
4. Se incorporaron pruebas unitarias en `pruebas unitarias/oportunidades.test.ts`.

Prevention Rule:
**Explicit Ambiguous Foreign Key Disambiguation in PostgREST and In-Card Table Pagination Layout**:
1. Cuando existan múltiples relaciones entre dos tablas en Supabase, siempre desambiguar en `.select()` con `!foreign_key_column` para prevenir fallos `PGRST201`.
2. Los bloques de fallback nunca deben cargar colecciones completas sin filtrar ni paginar.
3. Para evitar doble scrollbar en vistas con tablas de datos, integrar contadores y paginadores dentro de la tarjeta y dimensionar la tabla al espacio restante del viewport sin exceder el contenedor de la página.

Tags:
[postgrest] [pgrst201] [opportunities] [channel-filter] [pagination] [double-scrollbar] [handsontable] [offline-fallback]

---

## [Bug ID: 20260902-03]

Context:
Cálculo de resumen de actividades en oportunidades (`lib/opportunityActivities.ts`, `components/activities/CreateActivityModal.tsx`, `lib/hooks/useOpportunitiesServer.ts`).

Problem:
Una oportunidad ("remodelación casa") aparecía en la vista con el badge rojo de "1 atrasada" a pesar de que su única tarea pendiente ("validación de desarrollo") tenía fecha de vencimiento futura programada para el 9 de septiembre de 2026.

Root Cause:
1. En `CreateActivityModal.tsx`, las actividades de tipo `TAREA` solo exponen en la interfaz el campo "Fecha Vencimiento" asociado a `fecha_inicio`. El campo `fecha_fin` (oculto para tareas) se inicializaba por defecto con la hora del sistema + 1 hora al abrir el modal (`2026-09-02T23:08:00`) y nunca se actualizaba con la fecha elegida por el usuario.
2. `computeOpportunityActivitySummary` en `lib/opportunityActivities.ts` evaluaba únicamente `fecha_fin`. Al transcurrir la hora de apertura (11:08 p.m.), el comparador `actDate < nowTime` resultaba verdadero, marcando la tarea como vencida en el pasado inmediato a pesar de tener `fecha_inicio` en el futuro.
3. En `useOpportunitiesServer.ts`, la consulta de actividades no solicitaba `fecha_inicio` ni `tipo_actividad`.

Fix Applied:
1. En `lib/opportunityActivities.ts`, se actualizó `computeOpportunityActivitySummary` para priorizar `fecha_inicio` cuando `tipo_actividad === 'TAREA'` o cuando `fecha_fin` sea inconsistente (anterior a `fecha_inicio`).
2. En `CreateActivityModal.tsx`, se configuró la sincronización reactiva de `fecha_fin = fecha_inicio` cuando el tipo es `TAREA`, tanto en el efecto de cambio de fecha como en el saneamiento previo al `submit`.
3. En `useOpportunitiesServer.ts`, se agregaron `fecha_inicio` y `tipo_actividad` a la subconsulta de actividades de Supabase.
4. Se corrigió el registro de la actividad en base de datos y se agregaron pruebas en `pruebas unitarias/opportunityActivities.test.ts`.

Prevention Rule:
**Semantic Due Date Evaluation for Activities and Tasks**: En actividades de tipo tarea, `fecha_fin` debe coincidir con `fecha_inicio` (fecha de vencimiento). Los algoritmos de clasificación de estado deben evaluar la fecha semántica apropiada según el tipo y protegerse contra valores residuales huérfanos generados en la inicialización de formularios.

Tags:
[activities] [opportunities] [due-date] [task-deadline] [overdue-calculation] [form-initial-state]

---

## [Bug ID: 20260903-01]

Context:
Módulo de contactos (`app/contactos/page.tsx`). Selección y edición de contactos desde el listado global.

Problem:
Al hacer clic en cualquier contacto del listado para abrir su vista de edición o detalle, la aplicación crasheaba con pantalla blanca arrojando el error de Next.js / React:
"Application error: a client-side exception has occurred while loading crm-64yu.vercel.app (see the browser console for more information)".

Root Cause:
Violación estricta de las **Rules of Hooks** de React:
1. En `app/contactos/page.tsx`, existían retornos condicionales tempranos:
   - `if (isCreating && !selectedAccountIdForCreate) { return (...); }`
   - `if (selectedAccountIdForCreate || editingContact) { return (...); }`
2. Los hooks `useCurrentUser()`, `useState` (para `colWidths`), `useEffect` (para persistencia en `localStorage`) y `useCallback` (`handleColumnResize`) estaban declarados después de dichos retornos condicionales.
3. Cuando el usuario seleccionaba un contacto, el componente retornaba anticipadamente y saltaba la ejecución de estos hooks. React detectó: "Rendered fewer hooks than expected. This may be caused by an accidental early return statement" y disparó el ErrorBoundary / excepción client-side.

Fix Applied:
1. Se reubicaron incondicionalmente todos los hooks (`useCurrentUser()`, `useState(colWidths)`, `useEffect(colWidths)` y `useCallback(handleColumnResize)`) al inicio de `ContactsContent()`, antes de cualquier declaración `return`.
2. Se verificó que los módulos hermanos (`app/cuentas/page.tsx` y `app/oportunidades/page.tsx`) no tuvieran retornos tempranos antes de sus llamadas a hooks.

Prevention Rule:
**Strict React Hooks Top-Level Invariance**:
Nunca colocar llamadas a Hooks (`use*`, `useState`, `useEffect`, `useCallback`, etc.) debajo de declaraciones `return` condicionales o dentro de bloques `if / else`. Todos los hooks de un componente deben ejecutarse incondicionalmente y en el mismo orden exacto en cada ciclo de render.

Tags:
[react] [rules-of-hooks] [client-side-exception] [contacts] [conditional-return] [handsontable-col-widths]

---

## [Bug ID: 20260904-01]

Context:
Persistencia offline-first de campos editables en `CRM_Cuentas`,
`CRM_Contactos`, `CRM_Cotizaciones` y `CRM_Pedidos`; mapeos de pull en
`lib/sync.ts` y esquema Supabase/PostgreSQL.

Problem:
1. Los comentarios de contactos y cotizaciones parecian guardarse, pero no
   sobrevivian la sincronizacion ni estaban disponibles en otro dispositivo.
2. `email_contacto`, `tiene_escaleras`, `planos_hidromasaje` y `fecha_entrega`
   de pedidos solo persistian en IndexedDB.
3. Los campos F-V-29 copiados a la cotizacion no existian remotamente.
4. El pull eliminaba de la copia local `origen_cuenta` y campos validos de
   cotizaciones, incluidos identificadores SAP y datos de facturacion.

Root Cause:
1. Los formularios y tipos locales incorporaron campos sin que el esquema real
   recibiera todas las columnas correspondientes.
2. El RPC de snapshots omite claves desconocidas y puede confirmar el resto del
   snapshot, creando una perdida silenciosa.
3. Los pulls usaban allowlists manuales que quedaron obsoletas. Al aplicar
   `bulkPut`, Dexie reemplazaba el objeto local completo por esa proyeccion.

Fix Applied:
1. Se creo la migracion append-only
   `20260904193842_persist_crm_editable_fields.sql` con las columnas faltantes
   para contactos, cotizaciones y pedidos.
2. El pull de cuentas conserva `origen_cuenta` y el de contactos conserva
   `comentarios`.
3. El pull de cotizaciones conserva el registro remoto completo para que nuevas
   columnas no desaparezcan de IndexedDB.
4. `lib/persistence-contracts.test.ts` verifica permanentemente la migracion y
   los mapeos. La suite fallo RED en 3/3 casos antes del cambio y paso GREEN en
   3/3 despues.

Prevention Rule:
**Editable Field End-to-End Contract**: Todo campo editable debe existir en el
formulario/tipo local, payload de push, esquema PostgreSQL y mapeo de pull. Los
pulls de entidades extensibles deben conservar el registro remoto completo o
tener una prueba que obligue a actualizar su allowlist. Una mutacion no puede
considerarse validada solo porque el RPC acepte el resto del snapshot.

Tags:
[sync] [dexie] [supabase] [schema-drift] [contacts] [quotes] [orders] [data-loss]

---

## [Bug ID: 20260907-01]

Context:
`app/actividades/page.tsx`, `components/activities/CreateActivityModal.tsx`. El modal "Editar Actividad" se cerraba automáticamente casi inmediatamente después de abrirse al editar una actividad.

What I Did:
Corregí el efecto de deep linking en `app/actividades/page.tsx` agregando la referencia `lastProcessedUrlIdRef` y guardas de estado para no reejecutar el cierre del modal cuando cambie la referencia del arreglo `activities` emitido por Dexie (`useLiveQuery`) durante un guardado automático o sincronización en segundo plano.

Problem:
Al abrir la ventana modal de edición de una actividad, el hook `useFormAutoSave` o las sincronizaciones internas de Planner/Calendar realizaban un `updateActivity` en Dexie. Al actualizarse IndexedDB, `useLiveQuery` emitía un nuevo arreglo `activities`. El `useEffect` de deep-linking se disparaba por el cambio en la dependencia `activities`, y dado que la URL no tenía parámetro `?id=`, la rama `else if (!id)` se ejecutaba y reseteaba `isModalOpen(false)` y `selectedActivity(null)`, cerrando la ventana modal de inmediato mientras mostraba la píldora "Guardando...".

Root Cause:
Disparo involuntario de side-effect en `useEffect` con dependencias reactivas de datos en tiempo real (`activities`), sin verificar si el modal ya estaba abierto para esa misma entidad ni proteger la transición de estado ante actualizaciones emitidas por IndexedDB/Dexie.

Fix Applied:
1. Se implementó `lastProcessedUrlIdRef` y guardas en `useEffect` para evitar reejecutar apertura/cierre de modal si `id === lastProcessedUrlIdRef.current` y el modal ya está abierto.
2. Se unificó la gestión de apertura (`openActivityModal`) y cierre (`closeActivityModal`) asegurando la sincronización limpia de parámetros en la URL.
3. Se añadió la prueba permanente en `pruebas unitarias/actividades.test.ts`.

Prevention Rule:
**Live Query Modal Guard**: Cuando un `useEffect` controle la apertura/cierre de un modal mediante parámetros en la URL o enlaces profundos y dependa de un query en tiempo real (Dexie `useLiveQuery` o suscripción de Supabase), NUNCA incluir una cláusula de cierre incondicional sin verificar si el modal ya fue abierto por la misma entidad. Se debe rastrear el último ID procesado (`useRef`) y abortar reejecuciones si el modal ya está abierto para ese ID.

Tags:
[actividades] [deep-linking] [useLiveQuery] [autosave] [modal] [dexie]

---

## [Bug ID: 20260908-01]

Context:
`app/cuentas/nueva/CreateAccountWizard.tsx`, `components/cuentas/AccountForm.tsx`. Al intentar crear o editar una cuenta cuyo NIT, Razón Social, Teléfono o Email ya existía en Supabase, aparecía un mensaje de alerta nativo `alert(...)` genérico diciendo "El NIT ya existe". Los asesores de un canal/equipo (ej: Distribución) no entendían por qué no veían la cuenta en su listado si pertenecía a otro asesor (ej: Obras Nacionales).

What I Did:
Reemplacé las alertas nativas `alert(...)` por el nuevo componente `DuplicateAccountModal.tsx`. Amplié la consulta a Supabase para recuperar la información completa de la cuenta en conflicto (Razón Social, NIT, Canal) y consultar en `CRM_Usuarios` el Nombre Completo y Correo Institucional del **Asesor Propietario actual**. Añadí la prueba permanente en `tests/duplicateAccountModal.test.ts`.

Problem:
1. Alerta nativa `alert()` genérica y poco amigable.
2. Confusión de los vendedores ante la regla de visibilidad por RLS/propietario: al no ver un cliente en su listado personal, asumían que el NIT no existía en el CRM.

Root Cause:
Validación global de duplicados arrojaba excepciones genéricas mediante `alert(...)` sin revelar los datos de cartera ni la explicación de visibilidad del propietario actual.

Fix Applied:
1. Creación del componente `DuplicateAccountModal.tsx` con badges de coincidencia, tarjeta de cuenta, datos del asesor propietario actual (`CRM_Usuarios`) y caja explicativa de permisos de visibilidad.
2. Integración en `CreateAccountWizard.tsx` y `AccountForm.tsx`.
3. Prueba unitaria en `tests/duplicateAccountModal.test.ts`.

Prevention Rule:
**Duplicate Account Visibility Context**: Toda validación de duplicidad en entidades protegidas por ownership/RLS debe devolver los datos de la cuenta existente y la identidad del asesor propietario actual (`CRM_Usuarios`), explicando las reglas de visibilidad al usuario en un modal estructurado en lugar de bloquear con un `alert()` genérico.

Tags:
[cuentas] [duplicate-check] [ownership] [rls] [DuplicateAccountModal] [ui]

---

## [Bug ID: 20260908-02]

Context:
`components/cuentas/AccountForm.tsx`. Al presionar "Guardar Cambios" o autoguardar en la edición de una cuenta, los datos de campos modificados (`telefono`, `email`, `comentarios`) se borraban o revertían a sus valores originales inmediatamente después de aparecer la notificación verde "¡Cambios guardados correctamente!".

What I Did:
Corregí la sincronización del formulario en `components/cuentas/AccountForm.tsx` implementando las referencias `lastSyncedAccountIdRef` y `lastSyncedUpdatedAtRef`. Modifiqué el `useEffect` para que únicamente vuelva a sincronizar el formulario con la propiedad `account` si la cuenta cambió de ID o si el objeto `account` de las propiedades contiene una versión externa genuinamente más reciente. Añadí la prueba permanente `tests/accountFormReset.test.ts`.

Problem:
Al guardar cambios, `onSubmit` ejecutaba `updateAccount` en Dexie/Supabase y llamaba a `reset(data)`. La función `reset(data)` marcaba `isDirty = false`. Esto disparaba inmediatamente el `useEffect` que sincronizaba la propiedad `account`. Dado que el componente padre aún conservaba la referencia `account` previa al render con nuevos datos, el `useEffect` ejecutaba `reset(account)` con el objeto antiguo, sobrescribiendo en pantalla los valores recién guardados (`telefono`, `email`, `comentarios`).

Root Cause:
Re-evaluación no condicionada de `useEffect` dependiente de `[account, reset, isDirty]`. Al pasar `isDirty` a `false` por el `reset(data)` del submit, el efecto se ejecutaba con la propiedad `account` estancada (stale prop) del componente padre.

Fix Applied:
1. Implementación de `lastSyncedAccountIdRef` y `lastSyncedUpdatedAtRef` para registrar el ID y timestamp de la última mutación guardada.
2. Condicionamiento del `useEffect` de sincronización: sólo resetea el formulario si la propiedad `account` tiene un timestamp superior a `lastSyncedUpdatedAtRef.current` o cambió de ID.
3. Prueba de regresión en `tests/accountFormReset.test.ts`.

Prevention Rule:
**Stale Form Prop Sync Guard**: En componentes de formulario que sincronicen sus valores por defecto a través de una propiedad externa `entity` mediante `useEffect` al pasar `isDirty` a `false`, NUNCA ejecutar `reset(entity)` incondicionalmente sin verificar si el timestamp de `entity` es posterior a la última mutación local guardada. Se deben almacenar referencias del último submit/autoguardado para ignorar re-evaluaciones causadas por la transición de `isDirty`.

Tags:
[cuentas] [react-hook-form] [AccountForm] [reset] [isDirty] [stale-prop] [data-loss]

---

## [Bug ID: 20260908-03]

Context:
`app/oportunidades/[id]/page.tsx`, `components/opportunities/OpportunityQuickView.tsx`, `components/cuentas/AccountOpportunitiesTab.tsx`, `lib/utils.ts`. Presentación de importes de oportunidades.

What I Did:
Implementé la función `formatNumberCO` y `formatOpportunityAmount` en `lib/utils.ts` para aplicar el estándar de separadores de Colombia (`es-CO`: punto para miles, coma para decimales). Actualicé el `DetailHeader` de la oportunidad (`subtitle`), la tarjeta "Valor de la Oportunidad (Importe)" (con badge de previsualización formateada para campos de entrada numéricos y totales vinculados a cotizaciones) y los componentes de vista rápida y pestañas de cuenta. Añadí la prueba permanente `tests/opportunityAmountFormatting.test.ts`.

Problem:
Los importes de oportunidad se mostraban sin separadores de miles o con formato predeterminado sin locale `es-CO` (por ejemplo `COP 152266785.2` o `$ 152266785.2`), generando confusión visual en cifras de millones en COP.

Root Cause:
Uso de interpolación directa de variables numéricas `${opportunity.amount}` o invocación de `new Intl.NumberFormat().format(...)` / `toLocaleString()` sin especificar el locale `'es-CO'` ni la precisión de decimales requerida.

Fix Applied:
1. Creación de las utilidades `formatNumberCO` y `formatOpportunityAmount` en `lib/utils.ts` configurando `new Intl.NumberFormat('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 })`.
2. Actualización de las vistas de detalle y componentes de oportunidad.
3. Creación de la prueba unitaria `tests/opportunityAmountFormatting.test.ts`.

Prevention Rule:
**Colombian Currency Formatting Standard**: Toda visualización de montos de dinero u oportunidades en la interfaz debe utilizar las funciones centralizadas de `lib/utils.ts` (`formatNumberCO` o `formatOpportunityAmount`) o `new Intl.NumberFormat('es-CO')` explícito. NUNCA concatenar números directamente ni usar `new Intl.NumberFormat()` sin locale.

Tags:
[oportunidades] [currency] [es-CO] [formatNumberCO] [formatOpportunityAmount] [ui]

---

## [Bug ID: 20260914-01]

Context:
`app/oportunidades/page.tsx`, `app/cuentas/page.tsx`, `components/HotTableWrapper.tsx`, `lib/opportunityTableHelpers.ts`. Tablas interactivas con Handsontable y filtros internos por valor (`dropdownMenu: ['filter_by_value', 'filter_action_bar']`).

What I Did:
Corregí el mapeo de datos para la columna de actividades en la vista tabular de oportunidades (`actividades: actSummary.label`), asegurando que todos los valores pasados a las columnas sean strings o números primitivos. Implementé la resolución de filas físicas (`instance.toPhysicalRow(row)`) en renderers personalizados y en `afterOnCellMouseDown` (tanto en Oportunidades como en Cuentas). Corregí el desfase de columnas en `handleColumnResize` integrando `OPPORTUNITY_TABLE_COLUMN_KEYS`. Registré el diccionario de idioma `es-MX` de `handsontable/i18n` en `HotTableWrapper` para internacionalizar los controles del dropdown de filtros al español. Añadí la prueba permanente `tests/opportunityTableFilters.test.ts`.

Problem:
1. En el dropdown de la columna "Actividad", todas las opciones de filtro seleccionable mostraban `[object Object]` en lugar de las etiquetas legibles ("Sin actividad", "1 atrasada", etc.) y la barra interna "Search" no encontraba resultados.
2. Al filtrar u ordenar cualquier columna en Handsontable, hacer clic en una fila o renderizar enlaces de celdas (`cuenta`, `nombre`, `cierre`, `_original`) navegaba u obtenía datos de la fila física original desalineada en vez de la oportunidad/cuenta visible filtrada.
3. Al redimensionar columnas manualmente, la columna `actividades` no estaba en `activeKeys`, desfasando los anchos guardados en `localStorage`.
4. Los botones y etiquetas del filtro se mostraban en inglés ("Filter by value:", "Search", "Select all", "Clear", "OK", "Cancel").

Root Cause:
1. En `hotData`, la propiedad `actividades` recibía el objeto complejo `actSummary` en lugar de una cadena primitiva. El plugin de filtros de Handsontable convierte los valores a string con `String(cellValue)`, resultando en `"[object Object]"`.
2. En Handsontable, el argumento `row` en renderers y `coords.row` en `afterOnCellMouseDown` representan el índice visual (`visualRow`), el cual difiere del índice físico en los datos cuando hay filtros o reordenamientos activos si no se traduce con `instance.toPhysicalRow(visualRow)`.
3. Ausencia del registro del diccionario de idioma en `HotTableWrapper`.

Fix Applied:
1. Creación de `lib/opportunityTableHelpers.ts` con `buildOpportunityHotRow` (que asigna `actividades: actSummary.label || 'Sin actividad'` y `actividades_status: actSummary.status`) y `resolveHotRowData`.
2. Traducción a fila física mediante `instance.toPhysicalRow(row)` en todos los renderers y clics de fila.
3. Uso de `OPPORTUNITY_TABLE_COLUMN_KEYS` en `handleColumnResize` y `hotColumns`.
4. Registro de `esMX` en `HotTableWrapper` con `language: props?.language || esMX.languageCode`.
5. Creación de `tests/opportunityTableFilters.test.ts`.

Prevention Rule:
**Handsontable Filterable Data & Physical Row Translation**:
1. Toda propiedad mapeada en `hotData` para una columna de Handsontable DEBE ser un valor primitivo (`string` o `number`), NUNCA un objeto complejo. Los metadatos secundarios deben guardarse en propiedades auxiliares separadas (ej. `actividades_status`).
2. En tablas con filtros o plugins de ordenamiento, NUNCA indexar directamente `hotData[coords.row]` ni llamar a `getSourceDataAtRow(row)` con el índice visual. SIEMPRE traducir primero mediante `instance.toPhysicalRow(row)` o usar `resolveHotRowData`.

Tags:
[handsontable] [HotTable] [filtros] [filter_by_value] [object-object] [toPhysicalRow] [visualRow] [oportunidades] [cuentas]

---

## [Bug ID: 20260915-01]

Context:
`lib/pdfGenerator.ts`, exportación al PDF formal (formato F-V-29) de cotizaciones y pedidos desde el detalle de oportunidad y submódulo de Pedidos.

What I Did:
Corregí la lógica de cálculo de precios e IVA en `lib/pdfGenerator.ts`. Eliminé la división forzada `/ 1.19` en los precios unitarios y subtotales de línea. Exporté las funciones puras `calculatePdfItemRow` y `calculatePdfTotals` para garantizar que el precio unitario sea exactamente el de la lista de precios (sin IVA), el subtotal sea el valor neto tras descuento, el IVA (19%) se adicione al final después del descuento, y el Gran Total sea la suma de Subtotal + IVA. Añadí la prueba permanente `tests/pdfGeneratorTotals.test.ts`.

Problem:
En el PDF formal de cotizaciones/pedidos, los valores unitarios de los productos de la lista de precios se dividían erróneamente por 1.19 (ej. $7.904.580,50 se convertía en $6.642.502,94). El subtotal se dividía también por 1.19 y se calculaba el IVA hacia atrás para que el Gran Total forzara el subtotal de la cotización, recortándole indebidamente el 19% al valor del producto y alterando los precios oficiales de lista.

Root Cause:
En `lib/pdfGenerator.ts` se introdujo el supuesto erróneo de que todos los precios en la base de datos ya incluían IVA (`unitPriceBase = isExport ? unitPriceWithIva : unitPriceWithIva / 1.19` y `subtotal = isExport ? rawTotal : rawTotal / 1.19`), cuando en Firplak los precios de lista son base sin IVA.

Fix Applied:
1. Eliminación de `/ 1.19` en `calculatePdfItemRow` y `generateQuotePdf`.
2. `calculatePdfTotals` suma los subtotales netos de las líneas como `subtotal`, calcula el IVA al 19% al final (`subtotal * 0.19` para COP, 0 para USD), y fija `granTotal = subtotal + iva`.
3. Creación de la prueba permanente `tests/pdfGeneratorTotals.test.ts`.

Prevention Rule:
**Cálculo de Precios e IVA en Documentos Formales (PDF/Pedidos)**:
1. En el CRM Firplak, todos los precios unitarios de las listas de precios (`lista_base_obras`, `lista_base_cop`, `lista_base_exportaciones`, etc.) son base neta SIN IVA.
2. NUNCA dividir un precio unitario de cotización o ítem por `1.19` para "desglosar" IVA en interfaces o documentos.
3. El IVA (19%) siempre debe ser adicionado DESPUÉS del descuento sobre el Subtotal neto acumulado de las líneas.
4. Gran Total = Subtotal + IVA. Para exportaciones en USD, IVA = 0 y Gran Total = Subtotal.

Tags:
[pdfGenerator] [F-V-29] [cotizaciones] [pedidos] [precios-sin-iva] [iva-19] [subtotal] [gran-total]

---

## [Bug ID: 20260915-02]

Context:
Edición de cotizaciones en `app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx`, `lib/hooks/useOpportunities.ts` y control de precios de catálogo.

What I Did:
Bloqueé la edición manual del precio unitario para productos del catálogo en la interfaz y en la lógica del hook. Creé `lib/quotePricing.ts` con `isQuoteItemPriceEditable` y `sanitizeQuoteItemUpdates`. En la UI, los ítems de catálogo se renderizan como texto estático de solo lectura formateado como moneda, y solo los ítems manuales (`producto_id === null`) tienen input numérico. En `useOpportunities.ts`, `updateItem` descarta cualquier mutación manual de `precio_unitario` para productos de catálogo, preservando el recálculo legítimo por volumen. Añadí la prueba permanente `tests/quotePricingSecurity.test.ts`.

Problem:
En el editor de cotizaciones, los comerciales podían hacer clic y modificar arbitrariamente el campo `precio_unitario` de cualquier producto del catálogo maestro (`CRM_ListaDePrecios`), alterando el valor unitario, el subtotal y el monto total de la cotización y de la oportunidad en la base de datos, evadiendo las listas oficiales de precios y las políticas comerciales.

Root Cause:
Al implementar el soporte de "+ Ítem Manual" (`producto_id === null`), el párrafo estático de precio unitario se transformó en un `<input type="number">` genérico sin condicionar su editabilidad (`isQuoteItemPriceEditable`). Además, el hook `useQuoteItems.updateItem` aceptaba mutaciones de `precio_unitario` indiscriminadamente sin verificar si el ítem pertenecía al catálogo.

Fix Applied:
1. Creación de `lib/quotePricing.ts` con funciones puras `isManualQuoteItem`, `isQuoteItemPriceEditable` y `sanitizeQuoteItemUpdates`.
2. En `page.tsx` y `page-isazaale.tsx`, renderizado condicional: texto fijo formateado para productos del catálogo vs. `<input type="number">` para ítems manuales.
3. En `useOpportunities.ts` y `useOpportunities-isazaale.ts`, sanitización en `updateItem` para descartar mutaciones manuales de `precio_unitario` en productos de catálogo.
4. Creación de prueba permanente `tests/quotePricingSecurity.test.ts` (4/4 tests GREEN).

Prevention Rule:
**Catalog Items Price Immutability**: Los precios unitarios de productos vinculados al catálogo maestro (`producto_id !== null`) NUNCA deben ser editables en la UI ni aceptados en mutaciones arbitrarias del cliente. Su valor proviene exclusivamente de `CRM_ListaDePrecios` según canal y volumen. Únicamente los ítems manuales (`producto_id === null`) tienen precio unitario editable por el usuario.

Tags:
[cotizaciones] [quoteItems] [precio_unitario] [seguridad] [catalogo] [precios-inmutables] [items-manuales]

---

## [Bug ID: 20260915-03]

Context:
Submódulo de Pedidos (`components/quotes/PedidosEditor.tsx`, `lib/hooks/usePedidos.ts`, `lib/sync.ts`, migración `20260904193842_persist_crm_editable_fields.sql`).

What I Did:
Corregí la persistencia de los formularios de pedidos (tanto en creación como en edición y autoguardado). Apliqué la migración pendiente en Supabase (`CRM_Pedidos` y `CRM_Cotizaciones`), sincronicé bidireccionalmente `fecha_entrega` y `fecha_minima_requerida` hacia `EXTRA_Fecha mínima requerida por comercial/cliente` y columnas nativas, evité la eliminación de las columnas nativas booleanas `cierre_facturacion` y `es_muestra` en el payload, y creé el normalizador `normalizeDateToInput` para adaptar fechas de SAP (`DD/MM/YYYY`) a inputs HTML5 `YYYY-MM-DD`.

Problem:
Los comerciales reportaron que al modificar campos en el formulario de pedidos, como "Fecha Mínima de Entrega Solicitada", medio de acceso o notas de planos, los cambios no se guardaban o aparecían en blanco al recargar la página.

Root Cause:
1. Desalineación de nombres: `PedidosEditor.tsx` enviaba `fecha_entrega`, pero el campo histórico en SAP/Supabase es `EXTRA_Fecha mínima requerida por comercial/cliente` (mapeado en `usePedidos.ts` como `fecha_minima_requerida`).
2. Columnas no aplicadas en Supabase: La migración `20260904193842_persist_crm_editable_fields.sql` que añade `fecha_entrega`, `email_contacto`, `tiene_escaleras` y `planos_hidromasaje` a `CRM_Pedidos` no se había aplicado en Supabase, por lo que el RPC `process_field_updates` las descartaba.
3. Formato de fecha en HTML5: SAP devuelve fechas en `DD/MM/YYYY`, pero `<input type="date">` exige estrictamente `YYYY-MM-DD`. Al recibir `DD/MM/YYYY`, el input se mostraba en blanco.
4. Supresión de columnas booleanas: `usePedidos.ts` ejecutaba `delete serverPayload[local]` al mapear `cierre_facturacion` y `es_muestra`, eliminando las columnas nativas de `CRM_Pedidos`.

Fix Applied:
1. Aplicación de la migración `20260904193842_persist_crm_editable_fields.sql` en la base de datos Supabase con DDL idempotente.
2. Creación de `lib/pedidoHelpers.ts` con `normalizeDateToInput` y `mapPedidoServerPayload`.
3. Actualización de `lib/hooks/usePedidos.ts` para sincronizar `fecha_entrega` y `fecha_minima_requerida` y preservar las columnas booleanas nativas.
4. Actualización de `lib/sync.ts` en el pull de `CRM_Pedidos` para resolver fallback mutuo entre `fecha_entrega` y `EXTRA_Fecha mínima requerida por comercial/cliente`.
5. Actualización de `components/quotes/PedidosEditor.tsx` con `shouldUnregister: false`, normalización de fechas en defaults/efectos y envío sincronizado de fecha mínima en `pedData`.
6. Creación de prueba permanente `tests/pedidoPersistence.test.ts` (9/9 tests GREEN).

Prevention Rule:
**Persistencia de Pedidos y Fechas HTML5**:
1. Todo input de tipo fecha (`<input type="date">`) debe recibir su valor normalizado en formato `YYYY-MM-DD` mediante `normalizeDateToInput` para soportar tanto strings ISO como formatos SAP `DD/MM/YYYY`.
2. Los campos de fecha de entrega (`fecha_entrega` y `fecha_minima_requerida` / `EXTRA_Fecha mínima requerida por comercial/cliente`) deben mantenerse siempre sincronizados en Dexie y en Supabase para asegurar compatibilidad total con SAP, informes y CRM.
3. Al mapear campos locales a campos SAP `EXTRA_`, NUNCA eliminar (`delete`) columnas que existan de forma nativa en las tablas de PostgreSQL (e.g., `cierre_facturacion`, `es_muestra`, `fecha_facturacion`).

Tags:
[pedidos] [persistencia] [fecha_entrega] [fecha_minima_requerida] [normalizeDateToInput] [cierre_facturacion] [es_muestra] [supabase] [sync]

---

## [Bug ID: 20260922-01]

Context:
Módulo de Actividades (`app/actividades/page.tsx`, `components/activities/CreateActivityModal.tsx`, `lib/hooks/useActivities.ts`, `lib/db.ts`).

What I Did:
Auditoría integral y corrección del flujo de edición y visualización de actividades en las vistas Todo, Agenda y Mes.

Problem:
1. En la vista Mes, hacer clic en una actividad para editarla propagaba el evento al contenedor del día (`<div onClick={() => setView('agenda')}>`), cambiando intempestivamente la vista de Mes a Agenda debajo del modal.
2. Tooltip hover de la vista Mes no se mostraba porque el día tenía la clase `group` pero el tooltip requería `group/day`.
3. SchemaError en Dexie: `lib/sync.ts` ejecutaba `db.activities.where('account_id').equals(...)`, pero `account_id` no estaba indexado en el schema de Dexie (v12-14).
4. El campo `prioridad` se perdía en la sincronización y al crear actividades: no existía columna en `CRM_Actividades` de Supabase, no estaba en `DB_COLUMNS` de `useActivities.ts` y los botones de prioridad no marcaban dirty el formulario.
5. En `CreateActivityModal.tsx`, un `useEffect` sobreescribía `fecha_fin` sumándole 1 hora a `fecha_inicio` en el montaje, destruyendo la fecha fin original de actividades editadas y disparando el autosave.
6. `minDate={new Date()}` en `DateTimePicker` impedía editar actividades pasadas o vencidas.
7. En modo edición, reasignar usuario (`reassignUserId`) o modificar invitados/colaboradores (`attendees`) no persistía porque residían en estado local fuera de react-hook-form y el modo edición no cuenta con botón submit tradicional.
8. Existían archivos huérfanos/duplicados con sufijo `-isazaale` ocupando más de 110 KB.
9. Violación de clave foránea `fk_crmact_opp` en `CRM_Actividades (_complete_snapshot_)`: En `lib/sync.ts`, la sección 3.3c de auto-sanación de `opportunity_id` solo evaluaba mutaciones individuales (`u.field === 'opportunity_id'`) y pasaba por alto `_complete_snapshot_` (que es el formato emitido por `useActivities`). Adicionalmente, cadenas vacías `""` o espacios no se saneaban a `null`, y oportunidades huérfanas o eliminadas bloqueaban el Outbox con error `violates foreign key constraint fk_crmact_opp`.

Fix Applied:
1. Adición de `e.stopPropagation()` en los enlaces y preview de actividades en la vista Mes de `page.tsx`.
2. Asignación de `group/day` en el contenedor de cada día del calendario mensual.
3. Migración Supabase para añadir columna `prioridad TEXT DEFAULT 'Media'` a `CRM_Actividades`.
4. Actualización del schema de Dexie a versión 15 en `lib/db.ts` indexando `account_id`: `'id, opportunity_id, account_id, user_id, fecha_inicio, tipo_actividad'`.
5. Inclusión de `prioridad` en `DB_COLUMNS` y `createActivity` en `lib/hooks/useActivities.ts`.
6. Guard en `CreateActivityModal.tsx` para no recalcular `fecha_fin` en edición salvo que el usuario altere activamente `fecha_inicio` o `tipo_actividad`.
7. Ajuste de `minDate={isEditing ? undefined : new Date()}` en los `DateTimePicker`.
8. Persistencia inmediata de `reassignUserId` y `attendees` (con `_sync_metadata`) al mutar en modo edición.
9. Integración del switch de reunión Teams para actividades tipo EVENTO con cuenta Microsoft conectada.
10. Eliminación de archivos muertos `CreateActivityModal-isazaale.tsx` y `useActivitiesServer-isazaale.ts`.
11. Auto-sanación proactiva y reactiva de `fk_crmact_opp` y `account_id` en `lib/sync.ts`: extracción y saneamiento en `_complete_snapshot_`, nulificación de referencias huérfanas en Dexie y Outbox, y método de recuperación `healOrphanedActivityOpportunity`.

Prevention Rule:
**Edición y Modales Autosave en Actividades**:
1. En modales con autosave (`useFormAutoSave`), ningún `useEffect` debe mutar campos dependientes (como fechas calculadas) en el montaje inicial cuando `isEditing` sea verdadero; solo deben mutarse si el campo origen está marcado como `dirty`.
2. Los selectores de fecha (`DateTimePicker`) en formularios de edición NUNCA deben restringir `minDate={new Date()}` porque bloquean la visualización y reprogramación de registros históricos o vencidos.
3. Todo estado interactivo en modales autosave que viva fuera de react-hook-form (como reasignación o listas de asistentes) debe invocar `updateActivity` inmediatamente en su handler de cambio.
4. Toda consulta indexada de Dexie (e.g., `where('col').equals(...)`) debe contar con su índice declarado en el schema de la base de datos local para evitar `SchemaError`.
5. Todo filtro de auto-sanación de claves foráneas en `lib/sync.ts` DEBE inspeccionar tanto campos individuales como snapshots completos (`u.field === '_complete_snapshot_'`), sanitizando cadenas vacías `""` a `null` para no romper constraints de PostgreSQL.

---

## [Bug ID: 20261002-01]

Context:
Módulo de Actividades en vista "Mes" (`app/actividades/page.tsx`, `lib/hooks/useActivities.ts`, `lib/db.ts`, `components/layout/AppLayout.tsx`).

What I Did:
Diagnóstico y corrección de la pérdida de visualización de actividades en la vista Mes tras recargar la página (F5) en producción.

Problem:
Al refrescar la página en `/actividades?view=month`, la grilla de días 1 a 31 aparecía completamente en blanco. En la barra superior figuraba "Guardado" y abajo "Sincronizado", pero el calendario no mostraba ninguna actividad. En la navegación interna entre rutas el problema no se reproducía; solo ocurría en recargas en frío (*cold reload*).

Root Cause:
1. **Condición de carrera al recargar:** En recargas completas, la memoria JS se reinicia de cero; `lib/db.ts` inicia con `activeUserId = null` y `activeDatabase = CRMFirplakDB::anonymous`.
2. **Montaje prematuro:** `AppLayout.tsx` renderizaba `{children}` inmediatamente sin esperar a que `isLocalDataReady` fuera `true`.
3. **Suscripción huérfana en `useLiveQuery`:** `useActivities.ts` ejecutaba `useLiveQuery` contra la base anónima vacía y sus dependencias eran estáticas `[filters?.opportunity_id, ...]`. Al resolver la sesión asíncrona, `switchLocalDatabase` abría la base del usuario y cerraba la anónima. Al no cambiar las dependencias de `useLiveQuery` y estar cerrada la base original, el hook nunca re-ejecutaba la consulta y quedaba congelado con `activities = []`.
4. **Impacto en vista Mes:** La vista calculaba `activitiesByDay` a partir de un arreglo vacío, dibujando 31 celdas desiertas sin error en consola.

Fix Applied:
1. `lib/db.ts`: Se implementó un bus de eventos reactivo (`onDatabaseChange`, `useActiveLocalUserId`, `useActiveDatabaseVersion`, `activeDatabaseVersion++`) que notifica a React cada vez que la base activa cambia de usuario.
2. `lib/hooks/useActivities.ts`: Se agregaron `[activeUserId, dbVersion, ...]` a las dependencias de `useLiveQuery` para re-vincular la consulta automáticamente a la nueva base activa.
3. `components/layout/AppLayout.tsx`: Se condicionó el renderizado de `{children}` en páginas protegidas a que `isLocalDataReady === true`, mostrando un spinner elegante durante los ~100 ms de inicialización de sesión.
4. `app/actividades/page.tsx`: Se vincularon `activeUserId` y `dbVersion` a los `useLiveQuery` de catálogos secundarios (`classifications`, `subclassifications`, `accounts`, `opportunities`).
5. `lib/activities-database-reactivity.test.ts`: Se añadió prueba automatizada que verifica la notificación y el cambio efectivo de base en Dexie.

Prevention Rule:
**Dexie Multi-User / Lifecycle Reactivity**: En aplicaciones Local-First donde la instancia subyacente de la base de datos se cambia dinámicamente según la sesión del usuario (`switchLocalDatabase`), NUNCA asumas que un Proxy `db` re-suscribe automáticamente a `useLiveQuery`. Todo hook que consuma Dexie debe incluir en las dependencias de `useLiveQuery` el usuario activo (`activeUserId`) o la versión de la base (`dbVersion`). Adicionalmente, el layout principal (`AppLayout`) DEBE retrasar el montaje de las rutas protegidas hasta que la base de datos del usuario esté confirmada (`isLocalDataReady === true`).

Tags:
[actividades] [vista-mes] [dexie] [useLiveQuery] [switchLocalDatabase] [AppLayout] [cold-reload] [reactivity]

---

## [Bug ID: 20261022-01]

Context:
Listado de Oportunidades (`/oportunidades`, `useOpportunitiesServer.ts`, Supabase PostgreSQL `CRM_Oportunidades` & `CRM_Actividades`).

What I Did:
Diagnóstico y solución del fallo donde la vista de oportunidades quedaba congelada indefinidamente mostrando 4 barras de carga (skeletons), sin cargar las oportunidades comerciales de hoy ni las anteriores.

Problem:
Al entrar a `https://crm-64yu.vercel.app/oportunidades` (o en local), la página permanecía en estado de carga con esqueletos grises. En consola se capturó el error:
`canceling statement due to statement timeout (code: 57014)`
Y en consecuencia el hook activaba el fallback offline a Dexie (`db.opportunities`), el cual en sesiones nuevas o incógnito está vacío, dejando `loading: true` o en reintentos infinitos sin mostrar las oportunidades recién creadas de hoy.

Root Cause:
1. **Falta de índice foráneo en `CRM_Actividades(opportunity_id)`:**
   La consulta principal de `useOpportunitiesServer.ts` realiza un join relacional de actividades:
   `actividades:CRM_Actividades(id, fecha_inicio, fecha_fin, tipo_actividad, is_completed, is_deleted)`
   Al no existir índice en `opportunity_id` dentro de `CRM_Actividades` (~75,000 registros), PostgreSQL ejecutaba un Sequential Scan completo de 74,388 filas por CADA una de las 100 oportunidades del lote (`loops=100`), acumulando más de 1.3 a 2 segundos en crudo, y superando el límite de 8000 ms (timeout de PostgREST) al evaluar las políticas RLS.
2. **Falta de índice compuesto en `CRM_Oportunidades`:**
   El ordenamiento por defecto es `created_at DESC` con filtro `is_deleted = false`. Al no existir un índice en `(is_deleted, created_at DESC)`, la base realizaba ordenamiento por QuickSort en memoria y Parallel Seq Scan sobre 69,000 filas.

Fix Applied:
1. Se crearon los índices compuestos en PostgreSQL de Supabase:
   - `idx_actividades_opportunity_id` en `CRM_Actividades(opportunity_id)`.
   - `idx_oportunidades_deleted_created` en `CRM_Oportunidades(is_deleted, created_at DESC)`.
   - `idx_oportunidades_deleted_estado_created` en `CRM_Oportunidades(is_deleted, estado_id, created_at DESC)`.
2. **Impacto de rendimiento confirmado con `EXPLAIN ANALYZE`:**
   El tiempo de ejecución de la consulta se redujo de **2027.5 ms (con timeouts de >8000 ms)** a **3.29 ms** (una aceleración de más de 600x).
3. Se comprobó en navegador (local y producción) la carga instantánea de la tabla, visualizando inmediatamente las oportunidades de hoy (`Alejandro`, `Hugo`, `Diana`, `Marco`, etc.).
4. Se mejoró el formateo del log de error en `useOpportunitiesServer.ts` para que ante cualquier fallo futuro de PostgREST se impriman `message`, `code`, `details` y `hint`.

Prevention Rule:
**Relational Joins & Foreign Key Indexing en PostgREST**:
Toda tabla secundaria que participe en relaciones uno a muchos o joins embebidos en PostgREST (como `CRM_Actividades` asociada a `opportunity_id`) DEBE contar obligatoriamente con un índice B-tree en su clave foránea (`opportunity_id`). Sin este índice, PostgREST ejecuta sequential scans por cada fila del lote, provocando `statement timeout (57014)` en tablas medianas o grandes (>50,000 registros). Igualmente, toda columna sujeta a ordenamiento (`created_at DESC`) y filtros globales (`is_deleted = false`) debe tener un índice compuesto que permita Index Scan directo sin escaneo secuencial.

Tags:
[oportunidades] [performance] [postgrest] [statement-timeout] [57014] [indices] [crm-actividades] [crm-oportunidades]

---

## [Bug ID: 20261022-02]

Context:
Módulo de Informes y Exportaciones (`app/informes/page.tsx`, `lib/utils/informes.ts`, Supabase PostgREST exportación de Actividades y Oportunidades).

What I Did:
Diagnóstico y solución del fallo en la exportación de informes donde la descarga fallaba con el error emergente:
`Ocurrió un error al exportar: SyntaxError: Unterminated string in JSON at position 16919041`

Problem:
Al intentar descargar el informe de Actividades (o cualquier informe con filtros amplios o sin filtros), PostgREST intentaba serializar y transmitir más de 74.000 filas con múltiples tablas anidadas en una sola petición HTTP. La respuesta sin comprimir superaba los 67 MB, provocando que los proxies intermedios (Cloudflare / Edge buffer) cortaran el flujo a los ~16 MB exactos (posición 16.919.041), entregando un JSON truncado que hacía fallar `response.json()` con `Unterminated string in JSON`. Además, PostgREST tiene un límite duro de 50.000 filas por petición, omitiendo silenciosamente 24.000 registros si no se paginaba.

Root Cause:
1. **Falta de paginación/chunking en exportaciones**: `app/informes/page.tsx` realizaba un único `await query` para toda la tabla sin límites ni rangos.
2. **Proyección pesada innecesaria**: En `CRM_Actividades`, el `selectStr` incluía `*`, arrastrando columnas JSONB pesadas como `_sync_metadata`, `metadata` y campos de Microsoft Teams/Planner que no forman parte de las columnas del reporte.
3. **Ausencia de índices temporales en actividades**: No existían índices en `CRM_Actividades(created_at DESC)` ni `CRM_Actividades(fecha_fin DESC)`.

Fix Applied:
1. Se implementó la utilidad `fetchAllInChunks(baseQuery, batchSize, onProgress)` en `lib/utils/informes.ts`:
   - Descarga los registros en lotes de 2.500 filas mediante `.range(from, to)`.
   - Ordena explícitamente por `created_at DESC` para paginación consistente.
   - Cada paquete pesa solo ~1.5 MB, evitando el límite de buffer de 16 MB y garantizando la descarga de 100% de los datos (incluso >50.000 filas).
2. Se optimizó la consulta de `actividades` para solicitar únicamente las columnas requeridas por el reporte, reduciendo el tamaño de fila en más del 70%.
3. Se optimizó `downloadExcel` reemplazando inserciones fila por fila por `worksheet.addRows(data)`, acelerando la generación a nivel de memoria.
4. Se agregó retroalimentación visual en vivo (`exportProgress`) en la UI que informa al usuario la cantidad de registros descargados progresivamente.
5. Se crearon los índices `idx_actividades_created_at` e `idx_actividades_fecha_fin` en Supabase.
6. Se crearon pruebas unitarias automatizadas en `pruebas unitarias/informes.test.ts` con cobertura de paginación por lotes, consulta vacía y propagación de errores.

Prevention Rule:
**Exportación Masiva y Streaming PostgREST**:
NUNCA realices un `supabase.from(...).select(...)` masivo sin rango en el cliente web si la tabla puede superar los 2.000 - 5.000 registros. PostgREST tiene un límite por petición de 50.000 filas y los proxies HTTP cortan las respuestas de streaming que superen 16 MB. Toda exportación de reportes DEBE utilizar paginación por bloques (`fetchAllInChunks`) con `.range(from, to)`, proyección estricta de columnas (sin `*`), ordenamiento determinista y notificación de progreso al usuario.

Tags:
[informes] [exportacion] [excel] [csv] [postgrest] [chunking] [unterminated-string-json] [pagination]

---

## [Bug ID: 20261022-03]

Context:
Barra de herramientas y controles del módulo de Oportunidades (`app/oportunidades/page.tsx`, `components/oportunidades/QuickDateFilter.tsx`, `components/cuentas/UserPickerFilter.tsx`).

What I Did:
Diagnóstico y solución del fallo de diseño responsivo reportado por el equipo comercial (Juan Esteban Correa), donde el buscador de oportunidades quedaba colapsado a un cuadro diminuto de 42px al visualizarlo en computadores portátiles y pantallas estándar de 1280px a 1536px.

Problem:
Al agregar nuevos controles de filtrado a la barra superior (`QuickDateFilter`, `UserPickerFilter`, botón de Filtros y selector de Columnas), la barra de búsqueda en `/oportunidades` se comprimía en un cuadro cuadrado inutilizable de 42px x 42px. El usuario no podía ver lo que escribía ni el texto de búsqueda ni el placeholder.

Root Cause:
1. **Falta de `min-w` en el contenedor del buscador con `flex-1`:**
   El elemento del buscador `<div className="relative flex-1">` carecía de un ancho mínimo explícito (`min-w-[...]`). En CSS Flexbox, un hijo con `flex-1` sin `min-width` puede encogerse hasta el tamaño de su contenido mínimo o hasta colapsar cuando sus hermanos (`UserPickerFilter`, `QuickDateFilter`, `Filtros`, `ColumnPicker`) ocupan la mayor parte del ancho disponible.
2. **Breakpoint horizontal prematuro (`xl:flex-row` a 1280px):**
   El contenedor principal forzaba `flex-row` en el breakpoint `xl` (1280px). En un portátil corporativo típico (1366x768 o 1920x1080 con escala de 125%/150%), el ancho efectivo del viewport es de ~1280px. Con el menú lateral ocupando ~250px, el ancho disponible en la tarjeta es de ~980px. Las 5 pestañas de la izquierda ocupan ~520px y los 4 botones de la derecha ocupan ~477px. La suma (997px) excedía el espacio disponible, exprimiendo el buscador a 42px.

Fix Applied:
1. **Ancho mínimo garantizado en el buscador:**
   Se aplicó `min-w-[200px] sm:min-w-[220px]` en el contenedor del buscador:
   `<div className="relative flex-1 min-w-[200px] sm:min-w-[220px]">`.
2. **Reorganización responsiva a `2xl:flex-row`:**
   En el contenedor superior se cambió el breakpoint de alineación horizontal a `flex-col 2xl:flex-row`. De este modo, en portátiles y resoluciones entre 1280px y 1536px, las pestañas ocupan la fila superior con scroll táctil suave, y la fila inferior contiene los controles con el buscador expandido cómodamente a >320px de ancho. En pantallas de escritorio grandes (>= 1536px), ambas secciones conviven perfectamente en una sola línea horizontal.
3. **Botón de limpieza rápida:**
   Se agregó un botón `X` dentro del input de búsqueda cuando hay texto ingresado para limpiar rápidamente la consulta con un clic.
4. **Prueba de regresión permanente:**
   Se creó `tests/opportunityToolbarResponsive.test.ts` que valida el contrato de estilo y el ancho mínimo del buscador.

Prevention Rule:
**Flexbox Minimum Width & Viewport Budgeting for Toolbars**:
NUNCA utilices `flex-1` en inputs de búsqueda dentro de barras de herramientas con múltiples botones sin definir un `min-w-[...]` defensivo (mínimo `min-w-[180px]` o `min-w-[220px]`). Antes de fijar un breakpoint horizontal como `xl:flex-row`, calcula la suma de anchos mínimos de todos los elementos presentes (pestañas + filtros + botones fijos); si la suma supera los 950px considerando el sidebar del CRM, el breakpoint horizontal debe elevarse a `2xl:flex-row` o implementarse un diseño envolvente (`flex-wrap`).

Tags:
[oportunidades] [ui] [responsive] [flexbox] [search-bar] [min-width] [toolbar] [regression]

---

## [Bug ID: 20261022-04]

Context:
Migración, homologación y sincronización de oportunidades desde MySQL vTiger hacia Supabase CRM (`CRM_Oportunidades`, `execution/update_cross_opportunities_from_vtiger.mjs`, `execution/purge_all_pot_duplicates.mjs`).

What I Did:
Diagnóstico profundo y ejecución del plan de restauración completa de oportunidades nativas de 2026 tras el reporte de asesores que vieron oportunidades cerradas como perdidas, prefijadas con consecutivos `POT...` ajenos o desparecidas por deduplicación errónea.

Problem:
1. El equipo comercial reportó que a sus oportunidades se les agregó un prefijo `POT[número] - ` (ej. `POT49076 - Hidromasaje Galapagos 250, DELTA INGENIERA GROUP`), y que muchas oportunidades cambiaron de fase, se cerraron como perdidas (`estado_id = 3`) y desaparecieron de la vista de abiertas.
2. En otras, parecía haberse borrado información o asignado a asesores antiguos de vTiger.

Root Cause:
1. **Cruce difuso por teléfono/email (Fuzzy Cross-Matching Fallacy):**
   El script `update_cross_opportunities_from_vtiger.mjs` cruzó oportunidades nativas de 2026 contra vTiger buscando coincidencias en los últimos 7 dígitos del teléfono o email del cliente. Un cliente corporativo (como *DELTA INGENIERA GROUP*) tiene múltiples negocios a lo largo de los años. Al encontrar un registro antiguo de 2024/2025 que estaba en *Closed Lost* en vTiger, el script asumió erróneamente que la oportunidad nueva de 2026 era ese mismo registro antiguo:
   - Le antepuso el consecutivo `POT...` al nombre.
   - Cambió su estado de Abierta (1) a Cerrada Perdida (3) en 244 oportunidades de 2026.
   - Inyectó notas de bitácora antiguas con `--- [HISTORIAL VTIGER] ---`.
2. **Purga destructiva por código POT:**
   Posteriormente, `purge_all_pot_duplicates.mjs` agrupó por código `POT` y marcó como `is_deleted = true` a 4.153 oportunidades de 2026 que compartieron indebidamente el mismo código POT con registros anteriores con mayor número de actividades.

Fix Applied:
1. Se creó snapshot previo de seguridad: `CRM_Oportunidades_pre_restore_20261022`.
2. **Restauración de soft-delete:** Se reactivaron **4.153 oportunidades** de 2026 que habían sido apagadas (`is_deleted = false`).
3. **Reapertura de estado:** Se restableció el estado `estado_id = 1` (Abierta) a las **244 oportunidades** de 2026 cerradas indebidamente, limpiando motivos de pérdida.
4. **Limpieza de nombres:** Se eliminó el prefijo `POT[0-9]+ - ` de **4.904 oportunidades** nativas de 2026.
5. **Limpieza de comentarios:** Se removió el bloque inyectado `--- [HISTORIAL VTIGER] ---` de **4.224 comentarios**.
6. **Desvinculación de metadatos:** Se limpiaron los metadatos `vtiger_potentialid` y `vtiger_potential_no` de **4.904 oportunidades** de 2026.
7. Se validó visualmente en el CRM y en la base de datos la recuperación completa de la oportunidad de Edison Porras (*Hidromasaje Galapagos 250, DELTA INGENIERA GROUP* por $18.276.435,98 con cotización e ítems 100% íntegros).

Prevention Rule:
**Strict Isolation Between Native CRM Entities and Historical Migrations**:
NUNCA utilices heurísticas difusas (como coincidencias de teléfono o email de cuenta/contacto) para mutar el estado (`estado_id`), nombre o fase de oportunidades nativas ya creadas en el nuevo CRM. Un cliente puede tener decenas de proyectos distintos en diferentes años. Las migraciones deben ser estrictamente aditivas (`INSERT`) o guiadas por claves foráneas explícitas e inequívocas. Toda deduplicación masiva debe validar el año de creación (`created_at`) y NUNCA apagar registros recientes de vendedores activos a favor de registros históricos archivados.

Tags:
[vtiger] [migration] [cross-matching] [deduplication] [data-recovery] [opportunities] [pot-prefix]

---

## [Bug ID: 20261022-05]

Context:
Tabla interactiva de oportunidades (`app/oportunidades/page.tsx`, Handsontable `HotTable`, `useOpportunitiesServer.ts`, `components/oportunidades/FloatingColumnFilterPopover.tsx`).

What I Did:
Diagnóstico y solución del comportamiento de filtrado en cabeceras de columnas (`[▼]`) donde no aparecían todas las opciones de canales, fases, vendedores, países o ciudades debido a la carga progresiva por lotes (100 filas por página).

Problem:
1. El usuario reportó que al hacer clic en los filtros de los títulos de las columnas (ej. Canal, Ciudad, País, Fase), la lista desplegable de opciones estaba incompleta: solo aparecían los valores que por azar existían en las primeras 100 oportunidades cargadas en memoria. Si un canal (ej. `OBRAS_INT`) o una ciudad (ej. `Cartagena`) aparecía en la fila 150, no figuraba en la lista de opciones.
2. Además, al seleccionar una de las pocas opciones visibles, el plugin nativo de Handsontable (`filter_by_value`) filtraba de forma local y ciega en JavaScript sobre esas 100 filas, en lugar de solicitar a Supabase los resultados reales en toda la base de datos.

Root Cause:
El plugin nativo `filters` / `dropdownMenu` de Handsontable es estrictamente cliente (`client-side`). Su función interna `filter_by_value` obtiene las opciones invocando `instance.getDataAtCol(col)` sobre el array cargado en el navegador (`hotData`). En arquitecturas con paginación infinita o carga progresiva (donde se cargan 100 filas a la vez para optimizar rendimiento de red y memoria), Handsontable desconoce por completo la base de datos externa.

Fix Applied:
1. **Catálogos Maestros Ligeros bajo demanda (Server-side Options):**
   No es necesario descargar las 60.000 oportunidades para obtener los filtros. Se cargan únicamente los catálogos maestros de Supabase (`CRM_Canales`, `CRM_FasesOportunidad`, `CRM_Usuarios`, `CRM_OrigenesOportunidad`, `CRM_Paises`), cuyo peso total combinado no supera los 15 KB.
2. **Intercepción de Clics en Cabecera (`beforeDropdownMenuShow` / `onClickCapture`):**
   Al hacer clic en el botón `[▼]` (`.changeType`) de las columnas filtrables (`canal`, `fase`, `vendedor`, `estado`, `origen`, `pais`, `ciudad`), se cancela la apertura del menú ciego de Handsontable y se abre `FloatingColumnFilterPopover` anclado a la posición de la cabecera.
3. **Filtros por País y Ciudad en el Servidor (`useOpportunitiesServer.ts`):**
   Se integraron `countryFilter` y `cityFilter` en `useOpportunitiesServer`, activando `CRM_Cuentas!inner(...)` con `.eq('account.pais_id', countryFilter)` e `.ilike('account.ciudad', '%...%')`.
4. **Indicador Visual `🔵` y Sincronización:**
   Se aplicó el helper `formatColumnHeaderTitle` e `isColumnFilterActive` para marcar con un punto azul `🔵` cualquier columna con filtro activo.
5. **Pruebas Automatizadas:**
   Prueba unitaria en `tests/opportunityTableFilters.test.ts` (10/10 VERIFIED / GREEN).

Prevention Rule:
**Never Rely on In-Memory Client-Side Filters with Paginated Datasets**:
En tablas con carga progresiva o paginada en servidor, NUNCA permitas que el usuario interactúe con plugins de filtrado cliente tipo `filter_by_value` sin interceptarlos. El filtrado debe delegarse siempre al backend mediante consultas SQL parametrizadas, y las opciones desplegables deben poblarse desde tablas maestras/catálogos o consultas agregadas (`SELECT DISTINCT`), garantizando que el usuario elija entre el 100% de las opciones reales sin colapsar el rendimiento.

Tags:
[handsontable] [server-side-filtering] [catalogs] [progressive-loading] [popover] [opportunities] [active-filters]

---

## [Bug ID: 20261022-06]

Context:
Filtro de cabecera de la columna "FASE" en la tabla interactiva de oportunidades (`components/oportunidades/FloatingColumnFilterPopover.tsx`, `lib/opportunityColumnFilterHelpers.ts`, `lib/hooks/useOpportunitiesServer.ts`).

What I Did:
Restricción del embudo de fases en el popover para que dependa estrictamente del canal comercial del usuario (`selectedChannel` o `user.canales`), deduplicación por nombre de etapa, exclusión de estados terminales cerrados ("Cerrada Ganada", "Cerrada Perdida") y adición de la opción "Prospectos (Sin fase)" (`fase_id IS NULL`), resolviendo el problema puramente a nivel de aplicación sin alterar la base de datos de Supabase.

Problem:
Al abrir el filtro flotante de la columna "FASE", se mostraban indiscriminadamente todas las fases de todos los canales mezcladas (más de 70 filas de `CRM_FasesOportunidad`), ocasionando que aparecieran 5 veces opciones repetidas como "Cerrada Perdida" y "Cerrada ganada" (una por cada canal: FERIA, PROPIO, OBRAS_INT, OBRAS_NAC, DIST_INT, DIST_NAC), además de duplicados de fases activas como "Visita" que en la base de datos tienen dos IDs distintos para el mismo canal. Tampoco existía forma de filtrar por "Prospectos" (las 1.292 oportunidades que tienen `fase_id: null`).

Root Cause:
1. `CRM_FasesOportunidad` almacena las etapas separadas por `canal_id`. Al consultar la tabla sin restringir por canal, se obtenían las etapas de todos los canales combinadas.
2. Las fases "Cerrada Perdida" y "Cerrada Ganada" son estados terminales de cierre manejados por el filtro `ESTADO` (`statusFilter: 'won' | 'lost' | 'open'`), por lo que no deben contaminar el embudo comercial activo de fases.
3. Existían registros históricos duplicados por canal en `CRM_FasesOportunidad` (ej. ID 56 e ID 97 ambos con nombre "Visita" y canal "OBRAS_NAC").
4. El usuario solicitó explícitamente resolverlo en la aplicación sin tocar ni dañar la base de datos de Supabase.

Fix Applied:
1. **Filtrado Estricto por Canal y Exclusión de Fases Cerradas (`getAvailablePhasesForChannel`):**
   Solo se extraen las fases del canal activo (`selectedChannel` o el canal asignado al usuario en `CRM_Usuarios.canales`). Se filtran las que contienen "cerrada" (`!nombre.includes('cerrada')`) y se ordenan por su campo `orden`.
2. **Deduplicación Limpia en Interfaz:**
   Se deduplican las etapas por nombre para que cada paso del embudo (ej. "Visita") aparezca una sola vez numerado (Paso 1, 2, ...).
3. **Mapeo de IDs Equivalentes en Consultas (`getEquivalentPhaseIds`):**
   Al filtrar una etapa, `useOpportunitiesServer.ts` busca todos los IDs asociados a ese nombre y canal (ej. `[56, 97]`) y realiza la consulta con `.in('fase_id', equivalentIds)`, de modo que captura todas las oportunidades sin importar cuál ID tengan asignado, sin tocar la BD.
4. **Soporte de "Prospectos (Sin fase)" (`PROSPECTO_PHASE_ID = -1`):**
   Se agregó una opción explícita y visible para "Prospectos (Sin fase asignada)", que en backend consulta `.is('fase_id', null)` y en local filtra `!o.fase_id`.
5. **Selector de Canal en el Popover:**
   Si el usuario no ha seleccionado canal aún (ej. rol ADMIN), el popover le explica que las fases dependen del canal y le permite elegir el canal deseado con un clic para desplegar su embudo específico.
6. **Validación:**
   Pruebas unitarias en `tests/opportunityTableFilters.test.ts` (11/11 VERIFIED / GREEN).

Prevention Rule:
**Channel-Scoped Funnel Hierarchy**:
Las etapas de un embudo de ventas NUNCA deben mostrarse como una lista plana global si en el modelo de negocio pertenecen a canales comerciales diferenciados. Si la base de datos contiene duplicidades o variaciones por canal, deben aislarse mediante el canal del contexto/usuario, excluir los estados cerrados (que pertenecen al estado del negocio) y deduplicar a nivel de lógica de presentación sin ejecutar mutaciones destructivas en la base de datos en producción.

Tags:
[sales-funnel] [channels] [phases] [deduplication] [prospectos] [no-db-damage] [opportunities] [handsontable]

---

## [Bug ID: 20261022-07]

Context:
Carga y rendimiento del listado de oportunidades (`app/oportunidades/page.tsx`, `lib/hooks/useOpportunitiesServer.ts`, `lib/opportunityColumnFilterHelpers.ts`, `tests/opportunityTableFilters.test.ts`).

What I Did:
Optimización integral del tiempo de carga de oportunidades mediante carga progresiva (lotes de 30 ítems) y desacoplamiento de la consulta de totales (`countQuery` con `head: true` en paralelo), eliminando el escaneo masivo sobre joins de actividades en Supabase y visualizando los totales de registros y valor de pipeline sin comprometer ningún dato.

Problem:
El usuario reportó lentitud en la carga de oportunidades al entrar a la página o cambiar filtros, solicitando carga progresiva y consultas optimizadas para traer los totales más fácilmente sin comprometer los datos ("dale sin miedo").
1. En `useOpportunitiesServer.ts`, la consulta principal solicitaba `{ count: 'exact' }` incrustado directamente dentro de un `select(...)` pesado con 5 tablas relacionadas, incluyendo `CRM_Actividades` (con más de 72.000 filas). En PostgREST, esto obligaba a PostgreSQL a materializar el grafo completo de joins solo para calcular el conteo total.
2. Cada scroll de paginación (`loadMore`) volvía a ejecutar la consulta con `{ count: 'exact' }`, provocando recálculos redundantes e innecesarios de más de 67.000 oportunidades en cada página.
3. El tamaño de página estaba configurado en 100 oportunidades completas (`pageSize: 100`), lo que demoraba la descarga inicial por red y congelaba temporalmente el hilo de Handsontable al montar 100 filas a la vez.

Root Cause:
Acoplamiento de la operación de conteo agregada (`COUNT(*)`) dentro de la consulta de datos paginados con joins laterales/relacionales de uno a muchos (`CRM_Actividades`), sumado a un tamaño de lote excesivo para el primer render.

Fix Applied:
1. **Desacoplamiento de la Consulta de Totales (`countQuery` con `head: true`):**
   Se separó la obtención de totales en una consulta dedicada ultra-ligera:
   `supabase.from('CRM_Oportunidades').select(relation, { count: 'exact', head: true })`.
   - Utiliza exclusivamente los índices existentes (`idx_oportunidades_deleted_estado_created`).
   - Envía una petición HTTP `HEAD`, por lo que transmite 0 bytes de datos de filas (solo lee el header `Content-Range`).
   - Ejecuta en **11-13 ms** en PostgreSQL.
   - Solo se ejecuta en la carga inicial y al cambiar filtros. En la paginación (`loadMore`), no se repite el conteo.
2. **Carga Progresiva de Alto Rendimiento (`pageSize = 30`):**
   - El lote inicial se redujo de 100 a 30 registros, logrando que el primer render ocurra en menos de 200 ms.
   - Handsontable e interfaz móvil montan instantáneamente.
   - Conforme el usuario se desplaza, `useInfiniteScroll` solicita los siguientes lotes de 30 sin bloquear la interfaz.
3. **Consulta de Datos Limpia (Sin Conteo Embebido):**
   `dataQuery` ya no solicita conteo en su cabecera, liberando a PostgreSQL de contar la tabla entera mientras pagina.
4. **Cálculo y Exposición de Totales (`calculateTotalAmount`):**
   Se integró el helper `calculateTotalAmount` en `lib/opportunityColumnFilterHelpers.ts` y se expone `totalAmount` en `useOpportunitiesServer`, mostrándolo en el pie de tabla de escritorio y en la cabecera de tarjetas móvil.
5. **Validación:**
   - 13/13 pruebas unitarias aprobadas en `tests/opportunityTableFilters.test.ts`.
   - Pruebas de scroll infinito aprobadas en `pruebas unitarias/infiniteScroll.test.ts`.
   - Verificación visual y de red en navegador confirmando carga inmediata ("Mostrando 30 de 701 oportunidades", valor total cargado formateado).

Prevention Rule:
**Decouple Aggregate Counting from Relational Pagination Queries**:
En vistas de alto volumen con joins relacionales (especialmente tablas uno-a-muchos como actividades), NUNCA combines `{ count: 'exact' }` con el `select` de los datos de la página. Separa el conteo en una petición `HEAD` paralela indexada (`head: true`) y mantén los lotes de renderizado inicial pequeños (25-30 ítems) para garantizar First Contentful Paint < 250 ms.

Tags:
[performance] [progressive-loading] [supabase] [postgrest] [decoupled-count] [head-request] [handsontable] [totals]

---

## [Bug ID: 20261022-08]

Context:
Filtro de fechas (creación y fecha de cierre estimada) en el módulo de Oportunidades (`useOpportunitiesServer.ts`, `lib/dateFilterHelpers.ts`, `app/oportunidades/page.tsx`).

Problem:
Al seleccionar como fecha de fin el día de hoy (o rangos como "Hoy" o "Creadas hoy"), no aparecía ninguna de las oportunidades creadas durante el día de hoy, arrojando 0 resultados o excluyendo los negocios más recientes.

Root Cause:
En JavaScript, `new Date("YYYY-MM-DD")` se analiza según la especificación ECMAScript como medianoche UTC (`YYYY-MM-DDT00:00:00.000Z`).
En Colombia (UTC-5), esa medianoche UTC corresponde a las 19:00 (7:00 PM) del día **anterior**.
Al invocar `end.setHours(23, 59, 59, 999)`, JavaScript modificaba las horas del día local anterior (ej: 21 de octubre a las 23:59:59.999-05:00), cuya conversión con `end.toISOString()` resultaba en `2026-10-22T04:59:59.999Z` (11:59:59 PM de **ayer** en hora local de Colombia).
Por consiguiente, la cláusula enviada a Supabase PostgreSQL:
`q.lte('created_at', '2026-10-22T04:59:59.999Z')`
excluía sistemáticamente cualquier oportunidad creada hoy después de las 00:00 AM hora Colombia (05:00:00Z en adelante).

Fix Applied:
1. Se crearon los helpers `toStartOfDayISO(dateStr)` y `toEndOfDayISO(dateStr)` en `lib/dateFilterHelpers.ts`.
   - Descomponen la cadena en `[year, month, day]` numéricos para instanciar el objeto `Date` en la zona horaria local exacta (`new Date(year, month - 1, day, 23, 59, 59, 999)`).
   - Para hoy `2026-10-22`, genera `2026-10-23T04:59:59.999Z` (23:59:59.999 hora Colombia), cubriendo el día entero.
2. Se reemplazó el cálculo erróneo en `useOpportunitiesServer.ts` tanto para la consulta online de Supabase (`startDate`, `endDate`, `startClosingDate`, `endClosingDate`) como para el fallback offline de Dexie.
3. Se actualizó `formatLocalDateToYMD` en `DATE_FILTER_PRESETS` para evitar que `toISOString().split('T')[0]` devuelva el día de mañana después de las 7:00 PM hora Colombia.
4. Se incorporó prueba permanente en `tests/opportunityTableFilters.test.ts` que valida que las oportunidades creadas en el transcurso del día de hoy (ej: 08:11 AM y 01:25 PM) queden estrictamente dentro del rango de `toStartOfDayISO` y `toEndOfDayISO`.

Prevention Rule:
**Timezone-Aware Date Boundary Helpers**:
NUNCA uses `new Date("YYYY-MM-DD").setHours(23, 59, 59, 999)` para calcular límites de fecha finales en clientes que operan en husos horarios negativos respecto a UTC (como UTC-5 Colombia). Siempre descompón la fecha en componentes numéricos `(year, month - 1, day, 23, 59, 59, 999)` o usa `toEndOfDayISO` / `toStartOfDayISO` para que el límite superior represente el final del día local real y no el final del día anterior.

Tags:
[date-filter] [timezone] [utc-offset] [opportunities] [today-filter]

---

## [Bug ID: 20261022-09]

Context:
Búsqueda y visualización de contactos en `/contactos` para usuarios con rol `VENDEDOR` (`lib/hooks/useContactsServer.ts`, `lib/contactVisibility.ts`, `tests/contactVisibility.test.ts`).

Problem:
Los usuarios comerciales con rol `VENDEDOR` (por ejemplo `comercialbogota@firplak.com`) no obtenían resultados al buscar contactos por número de celular (p. ej. `3007367088`) u otros campos cuando la cuenta asociada al contacto pertenecía a otro asesor (ej. cuenta asignada a `claudia.granada@firplak.com`). La interfaz indicaba "No se encontraron coincidencias" a pesar de que el contacto existía en la base de datos.

Root Cause:
En `useContactsServer.ts`, la variable `needsAccountFilter` se definía como `isVendedor || userRole === 'COORDINADOR'`.
Al ser `true`, la consulta a Supabase forzaba una cláusula `.not('account_id', 'is', null)` y un inner join `.select('*, CRM_Cuentas!inner(...)')` filtrando exclusivamente por cuentas donde `owner_user_id` coincidiera con el usuario autenticado (`account_id IN (myAccountIds)`).
De igual manera, el fallback de Dexie aplicaba `c.account_id && myAccountIds.includes(c.account_id)`.
Esto contradecía la regla de negocio del directorio de contactos (`wiki/pages/contactos.md`), según la cual todos los roles comerciales tienen visibilidad de los contactos para facilitar la prospección, validación de clientes y evitar duplicados entre canales y ferias.

Fix Applied:
1. Se creó el helper desacoplado `lib/contactVisibility.ts` con la función `shouldRestrictContactsByAccountOwner`, configurada para devolver `false` (visibilidad global de directorio de contactos) y `filterContactsForUser` para escenarios donde se requiera filtrado en memoria.
2. Se actualizó `useContactsServer.ts` para condicionar `needsAccountFilter` a `shouldRestrictContactsByAccountOwner(userRole)`.
3. Se garantizó que tanto la consulta online a Supabase como el fallback local de Dexie muestren y permitan buscar en la totalidad de contactos para el rol `VENDEDOR`.
4. Se incorporó suite de pruebas permanente `tests/contactVisibility.test.ts` con 5 casos que validan que el rol `VENDEDOR` no restrinja contactos por dueño de cuenta y mantenga accesibles todos los registros en búsquedas.

Prevention Rule:
**Separate Entity Directory Lookup from Account-Ownership Restrictions**:
No restrinjas la búsqueda de personas de contacto (`CRM_Contactos`) por el propietario de la cuenta mercantil (`CRM_Cuentas.owner_user_id`) a menos que exista un requerimiento de privacidad explícito. Los asesores comerciales necesitan poder consultar teléfonos o correos de personas para saber si ya han sido atendidos o si están vinculados a ferias/canales corporativos, evitando crear prospectos duplicados.

Tags:
[contactos] [vendedor] [roles-y-permisos] [account-owner] [search-filter] [directory-visibility]

---

## [Bug ID: 20261023-01]

Context:
Ingreso y captura de oportunidades desde la web de Firplak (WordPress) vía Edge Function (`supabase/functions/wordpress-lead-intake/index.ts`, `lib/leadDeduplication.ts`, `tests/leadDeduplication.test.ts`).

Problem:
Oportunidades entrantes de la web se duplicaban en intervalos de pocos segundos (15 a 35 s por doble clic/re-envío) o pocos minutos (1 a 4 min por combinaciones de formulario OptIn y botón de WhatsApp). Los asesores comerciales se veían forzados a cerrar manualmente la oportunidad repetida con el pareto/motivo "Duplicado" (5 oportunidades cerradas por esta razón el 22-oct y 2 el 23-oct).

Root Cause:
1. `wordpress-lead-intake` deduplicaba cuentas por teléfono/correo y contactos dentro de la cuenta, pero en el paso de oportunidad ejecutaba siempre un `.insert()` ciego e incondicional en `CRM_Oportunidades`.
2. El trigger de Postgres `prevent_duplicate_oportunidades` solo comprobaba una ventana de 10 segundos (`NOW() - INTERVAL '10 seconds'`), por lo que cualquier re-envío tras 15 segundos o cambio de formulario evitaba la detección.
3. Además, el trigger generaba un `RAISE EXCEPTION` que rompía la respuesta HTTP a WordPress, pudiendo generar errores visibles al usuario final en la web.

Fix Applied:
1. Se implementó deduplicación inteligente en `wordpress-lead-intake` activa para todas las oportunidades entrantes de aquí en adelante.
2. Antes de crear una oportunidad nueva, la función consulta si la cuenta (`cuentaId`) ya tiene una oportunidad abierta (`estado_id IN (1, 8)`: Abierta o Contacto Inicial) creada en las últimas 24 horas.
3. Si existe una oportunidad abierta reciente:
   - No se inserta una segunda fila duplicada en `CRM_Oportunidades`.
   - Se anexa la nueva interacción (fuente de conversión, URL de producto, asesor solicitado y comentarios adicionales) al campo `comentarios` de la oportunidad abierta existente y se actualiza `updated_at`.
   - Se devuelve respuesta HTTP 200 con `success: true` y `duplicado_prevenido: true` a WordPress.
4. Las oportunidades históricas previas se preservaron intactas sin alteraciones.
5. Se creó la suite de pruebas unitarias permanente `tests/leadDeduplication.test.ts` (5/5 pruebas GREEN) y el módulo helper `lib/leadDeduplication.ts`.
6. Se desplegó la versión 19 de la Edge Function en Supabase en producción.

Prevention Rule:
**Debounce and Consolidate Multi-Touch Inbound Web Leads**:
Cuando recibas leads desde formularios web de marketing (OptIns, landing pages, botones WhatsApp), nunca insertes incondicionalmente una entidad comercial padre (Oportunidad) sin verificar antes si el cliente ya cuenta con una negociación en etapa inicial abierta en una ventana de 24 horas. Consolida la nueva interacción como nota o actividad en la oportunidad activa para evitar dispersión del embudo y cargas operativas innecesarias en el equipo de ventas.

Tags:
[wordpress] [lead-intake] [edge-function] [deduplication] [oportunidades] [pareto-duplicado]
## [Bug ID: 20261027-01]

Context:
Resolución de identidad y roles de usuario para el Servidor MCP de CRM Firplak (`app/api/mcp/route.ts`, `bin/crm-mcp.ts`, `components/config/McpIntegrationCard.tsx`).

Problem:
Usuarios con rol administrativo en el CRM (como `ismael.correa@firplak.com` y `alejandro.isaza@firplak.com`) se resolvían erróneamente con permisos de `VENDEDOR` en el endpoint `/api/mcp` al autenticarse con token Bearer, impidiendo el uso de herramientas de reasignación y configuración.

Root Cause:
1. `app/api/mcp/route.ts` ejecutaba `select('id, email, rol')` contra la tabla `CRM_Usuarios`. En la base de datos Postgres de Supabase, la columna se llama `role` (en inglés), no `rol`. La consulta fallaba silenciosamente y caía en el fallback por defecto (`VENDEDOR`).
2. En `bin/crm-mcp.ts`, si no se pasaba `CRM_USER_ROLE` explícito en las variables de entorno, no se consultaba la base de datos para resolver el rol real del usuario autenticado.

Fix Applied:
1. Se corrigió la consulta en `app/api/mcp/route.ts` para seleccionar `role` y resolver tanto por `user.id` como por `user.email`.
2. Se actualizó `bin/crm-mcp.ts` para que consulte `CRM_Usuarios` por email y garantice el rol `ADMIN` a usuarios como `ismael.correa@firplak.com`.
3. Se añadió prueba unitaria permanente en `tests/crm-mcp.test.ts`.

Prevention Rule:
**Verify Postgres Database Column Names in Supabase Queries**:
Al consultar esquemas de usuario (`CRM_Usuarios`), no asumas nombres en español (`rol`) cuando la definición de la tabla use inglés (`role`). Verifica siempre el catálogo de columnas con `information_schema.columns` antes de escribir selectores SQL / PostgREST.

Tags:
[mcp] [roles] [permissions] [crm-usuarios] [admin-access]


---

## [Bug ID: 20261030-01]

Context:
Cálculo de precios de catálogo para el canal Propio / B2C (`PROPIO`) en cotizaciones, pedidos y formalización de documentos PDF (`lib/salesChannels.ts`, `lib/hooks/useOpportunities.ts`, `app/oportunidades/nueva/CreateOpportunityWizard.tsx`, `app/oportunidades/[id]/cotizaciones/[quoteId]/page.tsx`, migración `20261030122500_map_propio_to_pvp_sin_iva.sql`).

Problem:
Para productos del canal B2C (`PROPIO`), el sistema cotizaba mapeando a la columna `distribuidor_pvp_iva`, la cual en las listas de precios oficiales ya contiene el IVA del 19% incluido (PVP con IVA). Al generar el pedido formal o cotización en PDF (formato F-V-29), el generador asumía que el precio unitario era base neta y le adicionaba nuevamente el 19% de IVA sobre el subtotal, incurriendo en un doble cobro de IVA indebido para el cliente final B2C.

Root Cause:
En `CRM_Canales` y en las funciones de resolución de precios (`getProductPrice` y `useQuoteItems`), el canal `PROPIO` estaba asignado a la columna `distribuidor_pvp_iva` en lugar de la columna base neta `pvp_sin_iva`.

Fix Applied:
1. Se actualizó el mapeo del canal `PROPIO` en `lib/salesChannels.ts` a `pvp_sin_iva`.
2. Se sincronizó la resolución de precios unitarios en `lib/hooks/useOpportunities.ts`, `CreateOpportunityWizard.tsx` y `page.tsx` de cotizaciones.
3. Se generó la migración append-only `supabase/migrations/20261030122500_map_propio_to_pvp_sin_iva.sql` para actualizar `CRM_Canales.columna_precio = 'pvp_sin_iva'` para el canal `PROPIO`.
4. Se actualizó la prueba permanente `tests/salesChannels.test.ts` validando que `PROPIO` resuelva `pvp_sin_iva`.

Prevention Rule:
**Mapeo de Listas de Precios por Canal**:
Todos los canales de venta en Firplak deben mapearse exclusivamente a columnas de base neta sin IVA (`lista_base_obras`, `lista_base_cop`, `lista_base_exportaciones`, `pvp_sin_iva`), dado que el motor de documentos formales y pedidos (F-V-29) aplica el IVA del 19% al final sobre el subtotal neto. Nunca mapear un canal a columnas que ya incluyan IVA como precio unitario base.

Tags:
[canales-de-venta] [propio] [b2c] [pvp_sin_iva] [distribuidor_pvp_iva] [iva-19] [cotizaciones] [pedidos]

---

## [Bug ID: 20261030-02]

Context:
Visualización de aclaración de precios por canal en el asistente de creación de oportunidades / cotizaciones / pedidos (`app/oportunidades/nueva/CreateOpportunityWizard.tsx`) y en la pestaña de Productos del detalle de oportunidad (`app/oportunidades/[id]/page.tsx`).

Problem:
Al seleccionar productos para ingresar una cotización o pedido en el asistente de creación de oportunidad, o al consultar la oportunidad, la aplicación se bloqueaba completamente con la pantalla de error inesperado de Next.js (`app/error.tsx`) mostrando el mensaje: `channel is not defined`. El usuario interpretaba que el canal del cliente faltaba en la base de datos, aunque estaba correctamente configurado en la cuenta.

Root Cause:
En `CreateOpportunityWizard.tsx`, dentro del `items.map(...)` que renderiza la lista de productos seleccionados, se invocaba `getPriceClarification(channel, ...)` utilizando una variable libre `channel` no declarada en ese ámbito de bloque (en lugar de `selectedAccount?.canal_id || 'DIST_NAC'`), disparando un `ReferenceError: channel is not defined` en tiempo de ejecución. Adicionalmente, en `app/oportunidades/[id]/page.tsx`, `ProductsTab` invocaba `getPriceClarification(account?.canal_id, ...)` sin importar la función ni declarar la suscripción a `account`.

Fix Applied:
1. En `app/oportunidades/nueva/CreateOpportunityWizard.tsx`, se declaró `const channel = selectedAccount?.canal_id || 'DIST_NAC';` dentro del mapeo de items.
2. En `app/oportunidades/[id]/page.tsx`, se importó `getPriceClarification` desde `@/lib/salesChannels` y se obtuvo `account` con `useLiveQuery` en `ProductsTab`.
3. Se añadió prueba unitaria en `tests/salesChannels.test.ts` para verificar robustez y fallbacks ante canales nulos o indefinidos.

Prevention Rule:
**Evitar variables libres no verificadas en JSX**:
Al añadir helpers visuales en bucles o funciones de renderizado JSX (como `.map`), asegurarse siempre de que las variables pasadas como argumento estén declaradas en el scope local del componente o del callback y ejecutar `npx tsc --noEmit` para atrapar variables libres antes de finalizar.

Tags:
[channel] [reference-error] [wizard] [oportunidades] [cotizaciones] [pedidos] [sales-channels]

---

## [Bug ID: 20261203-02]

Context:
Listado `/actividades` al filtrar «Asignado a» como coordinador (`app/actividades/page.tsx`, `lib/serverHydration.ts`). Caso Christian Alvarez Roman, vista Todo, estado Todos, orden Fecha reciente.

Problem:
La pantalla mostraba «Total de registros: 232» y un badge «Atrasadas» de unas tres cifras. En Supabase ese asesor tiene 2714 actividades no borradas, 642 pendientes y unas 495 atrasadas por día de calendario. Las pendientes viejas, por ejemplo un Seguimiento Setter del 3 de noviembre, no aparecían.

Root Cause:
La carga directa pedía solo las 1000 actividades más recién modificadas (`.limit(1000)` + `updated_at` descendente). La sync inicial tampoco pasa de las 3000 más recientes de toda la empresa, y el relleno de actividades propias no corre para el asesor filtrado. El badge contaba la copia local completa del coordinador, sin el `user_id` elegido. «Omitir terminadas», el rango de fechas y la Agenda no explican la ausencia de esas pendientes: en Todo no hay recorte de Agenda y, sin fechas, el total solo excluye las ya hechas.

Fix Applied:
1. `hydrateAdvisorActivities` pagina con `.range` de 1000 hasta agotar, pendientes primero, sin pisar Dexie ni el outbox.
2. `countScopedOverdueActivities` aplica el rol y los asesores elegidos antes de contar el día calendario.
3. Pruebas permanentes en `lib/advisorActivitiesHydration.test.ts`.
4. Registro `INC-2026-024` (R6).

Prevention Rule:
**Al filtrar actividades por asesor, no cerrar la lectura en 1000 filas**: paginar con un orden estable (`is_completed`, `fecha_inicio`, `id`) hasta que la página venga corta, y calcular el badge sobre ese mismo conjunto. Asesor, tienda y modo sin red no deben disparar esa lectura.

Tags:
[actividades] [asignado-a] [paginacion] [atrasadas] [dexie] [r6]

---

## [Bug ID: 20261203-01]

Context:
Ingreso de leads desde la web Firplak (`supabase/functions/wordpress-lead-intake/index.ts`, `categoryInference.ts`). WordPress a veces envía `categoria_oportunidad` vacía, `''` o `-`.

Problem:
La Edge Function copiaba ese valor y creaba la oportunidad sin categoría de interés. El monto mínimo por categoría tampoco podía aplicarse, y un recontacto dentro de 24 horas no completaba la categoría si la oportunidad abierta tampoco la tenía.

Root Cause:
`categoria_oportunidad` se asignaba con el body tal cual (`join` si venía en array) y no había inferencia desde `url_origen`, nombre o comentarios.

Fix Applied:
1. `resolveLeadCategory` conserva una categoría usable y, si no hay, infiere en ese orden. Sin coincidencia usa `Deseo contactar un asesor`.
2. La creación y el monto mínimo usan esa categoría. En el duplicado solo se escribe si la oportunidad abierta está vacía, en blanco o es `-`.
3. Pruebas permanentes en `tests/leadCategoryInference.test.ts`.
4. Registro `INC-2026-023` (R7).

Prevention Rule:
**No persistir una oportunidad web sin categoría**: vacío, espacios y `-` no son categoría. Inferir por URL, nombre y comentarios, y no pisar una categoría que ya sea válida.

Tags:
[wordpress] [lead-intake] [categoria] [oportunidades] [r7]

---

## [Bug ID: 20261103-01]

Context:
Ingreso de leads desde la web Firplak (`supabase/functions/wordpress-lead-intake/index.ts`, `leadNaming.ts`, `lib/leadDeduplication.ts`). Caso Caralina / `3162572644`.

Problem:
La cuenta, el contacto y la oportunidad se creaban como **Consumidor Final**. En MySQL/vTiger el contacto era **Caralina** y la oportunidad **Por definir**.

Root Cause:
La Edge Function solo leía `contacto.nombre`. WordPress/vTiger suelen mandar el nombre en `lastname`/`apellido` y la oportunidad como `Por definir`. El fallback `Consumidor Final` tapaba el nombre real.

Fix Applied:
1. Helper `resolveLeadPersonName` / `resolveLeadOpportunityName` que ignora placeholders y usa firstname+lastname.
2. La Edge Function crea y, si hace falta, corrige cuenta/contacto/oportunidad placeholder cuando llega un nombre real.
3. Pruebas permanentes en `tests/leadDeduplication.test.ts` (10/10).
4. Registro `INC-2026-013` (R7).

Prevention Rule:
**No persistir Consumidor Final si hay cualquier campo de nombre real**: al ingerir leads web, resolver el nombre de persona concatenando `nombre`/`firstname` y `apellido`/`lastname`, tratar `Por definir`, `-` y `Consumidor Final` como vacíos, y usar ese valor para cuenta, contacto y oportunidad.

Tags:
[wordpress] [lead-intake] [consumidor-final] [vtiger] [nombres] [r7]

---

## [Bug ID: 20261105-01]

Context:
Actividades vencidas y notificaciones para asesores (rol `VENDEDOR`) en canal B2C (`PROPIO`) donde el setter crea actividades en oportunidades asignadas al asesor (`supabase/migrations/20261105120000_fix_check_overdue_activities_assigned_user.sql`, `lib/sellerVisibility.ts`, `lib/hooks/useNotifications.ts`, `lib/hooks/useOpportunitiesServer.ts`, `lib/hooks/useActivitiesServer.ts`, `app/actividades/page.tsx`, `app/oportunidades/[id]/page.tsx`).

Problem:
Los asesores comerciales veían actividades vencidas que no eran suyas, generando alarma. Al ingresar, encontraban que la actividad estaba a nombre del setter (e.g. Christian Alvarez Roman / canalpropio). La campana in-app (`CRM_Notifications`) les generaba notificaciones de tipo `ACTIVITY_OVERDUE` ("La actividad '2. Seguimiento Setter' está vencida..."), el badge de oportunidades marcaba "1 atrasada", la pestaña de actividades de la oportunidad mostraba la tarea del setter y el contador de vencidas en `/actividades` subía.

Root Cause:
1. En la base de datos, la función periódica `check_overdue_activities()` enlazaba `CRM_Oportunidades o` y usaba `o.owner_user_id` (el asesor dueño de la oportunidad) como destinatario de la notificación de actividad vencida en lugar del usuario asignado a la actividad (`a.user_id`). Esto causó 13,264 falsas notificaciones a asesores por tareas del setter.
2. En `lib/hooks/useOpportunitiesServer.ts`, en modo offline `itemActs` no se filtraba con `activitiesVisibleToViewer`, y en modo online `o.actividades` no se filtraba por visor, permitiendo que las actividades del setter contaminaran los conteos y badges del asesor.
3. En `app/actividades/page.tsx`, la condición `isCollaborator` permitía a los asesores ver actividades de terceros en oportunidades colaborativas, y el contador `overdueCount` no exigía estrictamente `act.user_id === effectiveUserId`.
4. En `app/oportunidades/[id]/page.tsx`, `ActivitiesTab` dependía únicamente de la carga asíncrona de `viewerRole`, pudiendo exponer temporalmente actividades del setter.
5. En `useNotifications.ts`, no existía filtro de defensa en profundidad para omitir notificaciones de actividades asignadas a otros usuarios si llegaban a la campana.

Fix Applied:
1. Migración `20261105120000_fix_check_overdue_activities_assigned_user.sql`: `check_overdue_activities()` ahora asigna la notificación al usuario de la actividad (`a.user_id`), no al dueño de la oportunidad. Se eliminaron las 13,264 notificaciones erróneas acumuladas en `CRM_Notifications`.
2. En `lib/sellerVisibility.ts`, se añadió y exportó `shouldShowActivityNotification()`.
3. En `lib/hooks/useNotifications.ts`, se aplicó `shouldShowActivityNotification()` para filtrar en cliente cualquier notificación `ACTIVITY_OVERDUE` no asignada al asesor.
4. En `lib/hooks/useOpportunitiesServer.ts`, se filtran `actividades` y `activity_summary` con `activitiesVisibleToViewer` tanto online como offline, y se previene ejecución con rol no resuelto.
5. En `app/actividades/page.tsx`, se restringió la visibilidad y el contador `overdueCount` para que `VENDEDOR` solo compute actividades con `act.user_id === effectiveUserId`.
6. En `app/oportunidades/[id]/page.tsx`, `ActivitiesTab` aplica `activitiesVisibleToViewer` explícitamente en `sortedActivities`.
7. En `tests/sellerVisibility.test.ts`, se agregaron pruebas unitarias (8/8 GREEN).

Prevention Rule:
**Las actividades de un setter nunca deben atribuirse al asesor**:
Toda consulta, contador (`overdueCount`, `activity_summary`), pestaña de detalle y notificación relacionada con actividades para el rol `VENDEDOR` debe evaluar estrictamente `activity.user_id === currentUserId`. Una actividad pertenece a quien la ejecuta, nunca al dueño de la oportunidad ni de la cuenta si son personas distintas.

Tags:
[setter] [b2c] [actividades-vencidas] [notificaciones] [seller-visibility] [oportunidades] [cuentas]

---

## [Bug ID: 20261110-01]

Context:
`/actividades` (`app/actividades/page.tsx`, `components/activities/CreateActivityModal.tsx`, `lib/serverHydration.ts`). Un asesor en `?user=` no podia abrir el popup y no veia las actividades de hoy.

Problem:
1. Clic en la lista o en el mes: el popup no queda abierto y la URL pierde `?user=` y los demas filtros.
2. Deep link `?id=` no abre si la actividad no esta en Dexie.
3. El encabezado del modal solo enlazaba cuenta y oportunidad si ambas ya estaban en la copia local.
4. "Hasta la fecha" + orden "proxima" lista de la mas vieja a la mas nueva, de 20 en 20. Con 127 atrasadas, las de hoy empiezan en la 128.

Root Cause:
El `href` era `/actividades?id=` sin filtros. El `router.replace` debounced reescribia la query sin `id` y el efecto de deep link cerraba el modal. Ese efecto no consultaba Supabase. Los links del modal exigian `relatedOpportunity && relatedAccount`. El orden `soonest` no separaba el dia de hoy.

Fix Applied:
1. `lib/activityListParams.ts`: el enlace conserva filtros; la sync de la URL respeta el id fijado y no cierra el modal por un replace atrasado.
2. `hydrateActivityById` / `hydrateActivityReferences`: lectura de la actividad, su oportunidad y su cuenta. No pisa Dexie ni escribe en Supabase.
3. `activityEntityHrefs`: "Ir a la cuenta" y "Ir a la oportunidad" con los ids, y se deja el detalle que el modal ya mostraba.
4. `splitUpToDateSections`: en "Hasta la fecha", Hoy va antes de Atrasadas.

Prevention Rule:
**El id del popup y los filtros de /actividades viajan juntos.** Un replace de filtros no puede borrar `id` mientras el modal sigue abierto, y el href de la fila tiene que copiar la query actual. "Hasta la fecha" muestra primero el bloque de hoy y despues las atrasadas; no se esconden las vencidas.

Tags:
[actividades] [modal] [deep-link] [filtros] [hasta-la-fecha] [dexie] [r6]

---

## [Bug ID: 20261124-01]

Context:
Desplegable «Razón de Pérdida» en el detalle de oportunidad (`app/oportunidades/[id]/page.tsx`), al marcar Cerrada Perdida. Catálogo `CRM_RazonesPerdida` en Supabase (`lnphhmowklqiomownurw`).

Problem:
«Cliente abandonado» (id 35, activa, creada 2026-11-24) no aparecía. Tampoco «INT - Cliente abandonado » (id 34, con espacio final). El desplegable mostraba una lista fija: N-, RED-, INT- y Duplicado. No mostraba Precio, Diseño ni el resto de ids 1-7.

Root Cause:
`LOSS_REASONS` estaba hardcodeado en el detalle. No era un filtro por canal ni un catálogo Dexie vencido. `CRM_RazonesPerdida` no tiene `canal_id`. Dexie sí recibe el catálogo en la hidratación, pero el select no lo leía. El sync de catálogos tampoco pedía esa tabla.

Fix Applied:
1. `lib/lossReasonCatalog.ts` elige filas con `is_active !== false` y descripción no vacía, ordenadas por id. El valor es el texto exacto; la etiqueta se recorta.
2. El detalle consulta Supabase al abrir el resumen y usa Dexie si no hay red. La hidratación y el refresh de catálogos reemplazan la copia local.
3. Prueba permanente `tests/lossReasonCatalog.test.ts`. Registro `INC-2026-021` (R3).

Prevention Rule:
**Las razones de pérdida del desplegable salen de `CRM_RazonesPerdida`.** No volver a copiar descripciones en un array. Ocultar una razón es `is_active = false` en el catálogo, no un cambio de código. El texto guardado en `razon_perdida` tiene que ser el `descripcion` exacto.

Tags:
[razon-perdida] [oportunidades] [catalogo] [dexie] [propio] [r3]
