-- ANS histórico de Vtiger para las oportunidades migradas.
-- Fuente: MySQL cfirplak_crmv. Se usa vtiger_potentialscf.cf_1289 ("ANS 2 (Minutos)")
-- cuando es mayor que 0. Si Vtiger no lo guardó, se calculan los minutos hábiles
-- (America/Bogota, lunes a jueves 07:00-16:10, viernes 07:00-15:10) entre la creación
-- y la primera salida de "Contacto identificado 0%" según vtiger_modtracker.
-- Enlace con el CRM: CRM_Oportunidades._sync_metadata->>'vtiger_potentialid'.
-- Backup previo: public."CRM_Oportunidades_bk_ans_vtiger_20261222".

alter table public."CRM_Oportunidades" add column if not exists ans_vtiger_min integer;
comment on column public."CRM_Oportunidades".ans_vtiger_min is 'ANS (minutos hábiles hasta primer contacto) de la oportunidad en Vtiger. Tomado de vtiger_potentialscf.cf_1289 "ANS 2 (Minutos)"; si Vtiger no lo guardó, minutos hábiles entre la creación y la salida de "Contacto identificado 0%" según vtiger_modtracker. Enlace: _sync_metadata.vtiger_potentialid.';
