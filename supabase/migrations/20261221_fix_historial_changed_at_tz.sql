-- Corrige el desfase de 5 horas en el historial de modificaciones del CRM.
--
-- Causa: CRM_HistorialModificaciones.changed_at tenía por defecto
-- timezone('utc', now()). Esa función devuelve la hora UTC sin zona y, como la
-- base está en America/Bogota, el valor se interpretaba como hora de Colombia,
-- quedando 5 horas adelantado.
--
-- Aplicada en producción el 21/12/2026 (migración fix_historial_changed_at_tz).

-- 1. Valor por defecto correcto para los registros nuevos.
ALTER TABLE public."CRM_HistorialModificaciones"
    ALTER COLUMN changed_at SET DEFAULT now();

-- Otras tablas con el mismo valor por defecto (solo se cambia el default, no los datos).
ALTER TABLE public.whatsapp_asesores
    ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.whatsapp_assignment_state
    ALTER COLUMN updated_at SET DEFAULT now();

-- 2. Corrección de los datos existentes: YA APLICADA el 21/12/2026 sobre los
--    119.334 registros que existían en ese momento (respaldo previo en
--    public."CRM_HistorialModificaciones_bk_tz_20261221"). NO volver a ejecutar:
--    restaría otras 5 horas a registros que ya están correctos.
--
-- UPDATE public."CRM_HistorialModificaciones" h
-- SET changed_at = h.changed_at - interval '5 hours'
-- WHERE h.id IN (SELECT id FROM public."CRM_HistorialModificaciones_bk_tz_20261221");
