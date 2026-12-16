-- Deshace la etapa 2, tanda 7 (supabase/migrations/20261216120000_optimizacion_base.sql).
-- Vuelve las políticas a su texto original (guardado por la migración), quita los índices nuevos,
-- recrea los dos repetidos y saca el search_path de las tres funciones.

BEGIN;

DO $$
DECLARE
  r record;
  _sql text;
BEGIN
  FOR r IN SELECT * FROM multiempresa_respaldo.politicas_e2_t7 LOOP
    _sql := format('ALTER POLICY %I ON public.%I', r.nombre, r.tabla);
    IF r.usando IS NOT NULL THEN _sql := _sql || ' USING (' || r.usando || ')'; END IF;
    IF r.con_control IS NOT NULL THEN _sql := _sql || ' WITH CHECK (' || r.con_control || ')'; END IF;
    EXECUTE _sql;
  END LOOP;
END;
$$;
DROP TABLE multiempresa_respaldo.politicas_e2_t7;

DROP INDEX IF EXISTS public.asignaciones_turno_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.candidatos_organizacion_id_vacante_id_fk;
DROP INDEX IF EXISTS public.chat_mensajes_organizacion_id_conversacion_id_fk;
DROP INDEX IF EXISTS public.chat_participantes_organizacion_id_conversacion_id_fk;
DROP INDEX IF EXISTS public.conceptos_liquidacion_organizacion_id_concepto_base_id_fk;
DROP INDEX IF EXISTS public.datos_medicos_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.documentos_legajo_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.empleados_organizacion_id_empresa_id_fk;
DROP INDEX IF EXISTS public.empleados_organizacion_id_sucursal_id_fk;
DROP INDEX IF EXISTS public.empleados_cambios_cambiado_por_fk;
DROP INDEX IF EXISTS public.empleados_cambios_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.encuesta_participaciones_organizacion_id_encuesta_id_fk;
DROP INDEX IF EXISTS public.encuesta_participaciones_user_id_fk;
DROP INDEX IF EXISTS public.encuesta_preguntas_organizacion_id_encuesta_id_fk;
DROP INDEX IF EXISTS public.encuesta_respuestas_organizacion_id_encuesta_id_fk;
DROP INDEX IF EXISTS public.encuesta_respuestas_organizacion_id_pregunta_id_fk;
DROP INDEX IF EXISTS public.encuesta_respuestas_respondente_fk;
DROP INDEX IF EXISTS public.encuestas_creada_por_fk;
DROP INDEX IF EXISTS public.encuestas_organizacion_id_publicacion_id_fk;
DROP INDEX IF EXISTS public.estudios_empleado_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.evento_asistencias_organizacion_id_evento_id_fk;
DROP INDEX IF EXISTS public.eventos_organizacion_id_publicacion_id_fk;
DROP INDEX IF EXISTS public.eventos_legajo_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.feriados_created_by_fk;
DROP INDEX IF EXISTS public.fichadas_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.fichadas_organizacion_id_turno_id_fk;
DROP INDEX IF EXISTS public.grupo_familiar_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.grupo_miembros_organizacion_id_grupo_id_fk;
DROP INDEX IF EXISTS public.liquidacion_lineas_organizacion_id_concepto_id_fk;
DROP INDEX IF EXISTS public.liquidacion_lineas_organizacion_id_liquidacion_id_fk;
DROP INDEX IF EXISTS public.liquidaciones_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.memorandums_organizacion_id_destinatario_empleado_id_fk;
DROP INDEX IF EXISTS public.memorandums_organizacion_id_empresa_id_fk;
DROP INDEX IF EXISTS public.muro_comentarios_autor_id_fk;
DROP INDEX IF EXISTS public.muro_comentarios_organizacion_id_publicacion_id_fk;
DROP INDEX IF EXISTS public.muro_lecturas_organizacion_id_publicacion_id_fk;
DROP INDEX IF EXISTS public.muro_lecturas_user_id_fk;
DROP INDEX IF EXISTS public.muro_publicaciones_autor_id_fk;
DROP INDEX IF EXISTS public.muro_publicaciones_organizacion_id_grupo_id_fk;
DROP INDEX IF EXISTS public.muro_publicaciones_mencion_user_id_fk;
DROP INDEX IF EXISTS public.muro_reacciones_organizacion_id_publicacion_id_fk;
DROP INDEX IF EXISTS public.muro_reacciones_user_id_fk;
DROP INDEX IF EXISTS public.novedades_asistencia_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.plantilla_conceptos_base_codigo_fk;
DROP INDEX IF EXISTS public.qr_sesiones_organizacion_id_consumido_por_fk;
DROP INDEX IF EXISTS public.rostros_empleados_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.rostros_empleados_registrado_por_fk;
DROP INDEX IF EXISTS public.rostros_empleados_verificado_por_fk;
DROP INDEX IF EXISTS public.sanciones_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.solicitudes_alta_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.solicitudes_alta_organizacion_id_empresa_id_fk;
DROP INDEX IF EXISTS public.solicitudes_alta_revisado_por_fk;
DROP INDEX IF EXISTS public.solicitudes_alta_organizacion_id_sucursal_id_fk;
DROP INDEX IF EXISTS public.solicitudes_alta_user_id_fk;
DROP INDEX IF EXISTS public.solicitudes_permiso_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.solicitudes_vacaciones_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.soporte_mensajes_autor_id_fk;
DROP INDEX IF EXISTS public.sucursales_organizacion_id_empresa_id_fk;
DROP INDEX IF EXISTS public.tokens_asistencia_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.tokens_consumidos_organizacion_id_empleado_id_fk;
DROP INDEX IF EXISTS public.usuario_organizacion_activa_organizacion_id_fk;
DROP INDEX IF EXISTS public.vacaciones_config_organizacion_id_empresa_id_fk;
DROP INDEX IF EXISTS public.vacantes_organizacion_id_empresa_id_fk;

CREATE INDEX IF NOT EXISTS configuracion_grupo_organizacion_id_idx ON public.configuracion_grupo USING btree (organizacion_id);
CREATE INDEX IF NOT EXISTS idx_qr_sesiones_codigo ON public.qr_sesiones USING btree (codigo);

ALTER FUNCTION public.es_soporte() RESET search_path;
ALTER FUNCTION public.nuevo_codigo_registro() RESET search_path;
ALTER FUNCTION public.soporte_email() RESET search_path;

NOTIFY pgrst, 'reload schema';

COMMIT;
