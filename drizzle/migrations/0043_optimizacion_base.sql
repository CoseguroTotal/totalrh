-- Multiempresa, etapa 2, tanda 7: optimización de la base, sin cambios de comportamiento.
-- 1. Índices para las claves foráneas que no tenían (búsquedas por legajo, borrados en cascada, borrar_organizacion).
-- 2. Se quitan dos índices repetidos (ya los cubre una restricción UNIQUE).
-- 3. Las políticas calculan el usuario y su rol una vez por consulta, no una vez por fila:
--    auth.uid() y las funciones de rol sin argumentos pasan a ( SELECT f() AS f ). El resultado es el mismo.
--    Las políticas originales quedan en multiempresa_respaldo.politicas_e2_t7 para la vuelta atrás.
-- 4. search_path fijo en tres funciones que no lo tenían.
-- Vuelta atrás: docs/multiempresa/vuelta_atras_e2_t7.sql

-- ── 1. Índices de claves foráneas ──
CREATE INDEX IF NOT EXISTS asignaciones_turno_organizacion_id_empleado_id_fk ON public.asignaciones_turno (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS candidatos_organizacion_id_vacante_id_fk ON public.candidatos (organizacion_id, vacante_id);
CREATE INDEX IF NOT EXISTS chat_mensajes_organizacion_id_conversacion_id_fk ON public.chat_mensajes (organizacion_id, conversacion_id);
CREATE INDEX IF NOT EXISTS chat_participantes_organizacion_id_conversacion_id_fk ON public.chat_participantes (organizacion_id, conversacion_id);
CREATE INDEX IF NOT EXISTS conceptos_liquidacion_organizacion_id_concepto_base_id_fk ON public.conceptos_liquidacion (organizacion_id, concepto_base_id);
CREATE INDEX IF NOT EXISTS datos_medicos_organizacion_id_empleado_id_fk ON public.datos_medicos (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS documentos_legajo_organizacion_id_empleado_id_fk ON public.documentos_legajo (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS empleados_organizacion_id_empresa_id_fk ON public.empleados (organizacion_id, empresa_id);
CREATE INDEX IF NOT EXISTS empleados_organizacion_id_sucursal_id_fk ON public.empleados (organizacion_id, sucursal_id);
CREATE INDEX IF NOT EXISTS empleados_cambios_cambiado_por_fk ON public.empleados_cambios (cambiado_por);
CREATE INDEX IF NOT EXISTS empleados_cambios_organizacion_id_empleado_id_fk ON public.empleados_cambios (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS encuesta_participaciones_organizacion_id_encuesta_id_fk ON public.encuesta_participaciones (organizacion_id, encuesta_id);
CREATE INDEX IF NOT EXISTS encuesta_participaciones_user_id_fk ON public.encuesta_participaciones (user_id);
CREATE INDEX IF NOT EXISTS encuesta_preguntas_organizacion_id_encuesta_id_fk ON public.encuesta_preguntas (organizacion_id, encuesta_id);
CREATE INDEX IF NOT EXISTS encuesta_respuestas_organizacion_id_encuesta_id_fk ON public.encuesta_respuestas (organizacion_id, encuesta_id);
CREATE INDEX IF NOT EXISTS encuesta_respuestas_organizacion_id_pregunta_id_fk ON public.encuesta_respuestas (organizacion_id, pregunta_id);
CREATE INDEX IF NOT EXISTS encuesta_respuestas_respondente_fk ON public.encuesta_respuestas (respondente);
CREATE INDEX IF NOT EXISTS encuestas_creada_por_fk ON public.encuestas (creada_por);
CREATE INDEX IF NOT EXISTS encuestas_organizacion_id_publicacion_id_fk ON public.encuestas (organizacion_id, publicacion_id);
CREATE INDEX IF NOT EXISTS estudios_empleado_organizacion_id_empleado_id_fk ON public.estudios_empleado (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS evento_asistencias_organizacion_id_evento_id_fk ON public.evento_asistencias (organizacion_id, evento_id);
CREATE INDEX IF NOT EXISTS eventos_organizacion_id_publicacion_id_fk ON public.eventos (organizacion_id, publicacion_id);
CREATE INDEX IF NOT EXISTS eventos_legajo_organizacion_id_empleado_id_fk ON public.eventos_legajo (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS feriados_created_by_fk ON public.feriados (created_by);
CREATE INDEX IF NOT EXISTS fichadas_organizacion_id_empleado_id_fk ON public.fichadas (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS fichadas_organizacion_id_turno_id_fk ON public.fichadas (organizacion_id, turno_id);
CREATE INDEX IF NOT EXISTS grupo_familiar_organizacion_id_empleado_id_fk ON public.grupo_familiar (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS grupo_miembros_organizacion_id_grupo_id_fk ON public.grupo_miembros (organizacion_id, grupo_id);
CREATE INDEX IF NOT EXISTS liquidacion_lineas_organizacion_id_concepto_id_fk ON public.liquidacion_lineas (organizacion_id, concepto_id);
CREATE INDEX IF NOT EXISTS liquidacion_lineas_organizacion_id_liquidacion_id_fk ON public.liquidacion_lineas (organizacion_id, liquidacion_id);
CREATE INDEX IF NOT EXISTS liquidaciones_organizacion_id_empleado_id_fk ON public.liquidaciones (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS memorandums_organizacion_id_destinatario_empleado_id_fk ON public.memorandums (organizacion_id, destinatario_empleado_id);
CREATE INDEX IF NOT EXISTS memorandums_organizacion_id_empresa_id_fk ON public.memorandums (organizacion_id, empresa_id);
CREATE INDEX IF NOT EXISTS muro_comentarios_autor_id_fk ON public.muro_comentarios (autor_id);
CREATE INDEX IF NOT EXISTS muro_comentarios_organizacion_id_publicacion_id_fk ON public.muro_comentarios (organizacion_id, publicacion_id);
CREATE INDEX IF NOT EXISTS muro_lecturas_organizacion_id_publicacion_id_fk ON public.muro_lecturas (organizacion_id, publicacion_id);
CREATE INDEX IF NOT EXISTS muro_lecturas_user_id_fk ON public.muro_lecturas (user_id);
CREATE INDEX IF NOT EXISTS muro_publicaciones_autor_id_fk ON public.muro_publicaciones (autor_id);
CREATE INDEX IF NOT EXISTS muro_publicaciones_organizacion_id_grupo_id_fk ON public.muro_publicaciones (organizacion_id, grupo_id);
CREATE INDEX IF NOT EXISTS muro_publicaciones_mencion_user_id_fk ON public.muro_publicaciones (mencion_user_id);
CREATE INDEX IF NOT EXISTS muro_reacciones_organizacion_id_publicacion_id_fk ON public.muro_reacciones (organizacion_id, publicacion_id);
CREATE INDEX IF NOT EXISTS muro_reacciones_user_id_fk ON public.muro_reacciones (user_id);
CREATE INDEX IF NOT EXISTS novedades_asistencia_organizacion_id_empleado_id_fk ON public.novedades_asistencia (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS plantilla_conceptos_base_codigo_fk ON public.plantilla_conceptos (base_codigo);
CREATE INDEX IF NOT EXISTS qr_sesiones_organizacion_id_consumido_por_fk ON public.qr_sesiones (organizacion_id, consumido_por);
CREATE INDEX IF NOT EXISTS rostros_empleados_organizacion_id_empleado_id_fk ON public.rostros_empleados (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS rostros_empleados_registrado_por_fk ON public.rostros_empleados (registrado_por);
CREATE INDEX IF NOT EXISTS rostros_empleados_verificado_por_fk ON public.rostros_empleados (verificado_por);
CREATE INDEX IF NOT EXISTS sanciones_organizacion_id_empleado_id_fk ON public.sanciones (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS solicitudes_alta_organizacion_id_empleado_id_fk ON public.solicitudes_alta (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS solicitudes_alta_organizacion_id_empresa_id_fk ON public.solicitudes_alta (organizacion_id, empresa_id);
CREATE INDEX IF NOT EXISTS solicitudes_alta_revisado_por_fk ON public.solicitudes_alta (revisado_por);
CREATE INDEX IF NOT EXISTS solicitudes_alta_organizacion_id_sucursal_id_fk ON public.solicitudes_alta (organizacion_id, sucursal_id);
CREATE INDEX IF NOT EXISTS solicitudes_alta_user_id_fk ON public.solicitudes_alta (user_id);
CREATE INDEX IF NOT EXISTS solicitudes_permiso_organizacion_id_empleado_id_fk ON public.solicitudes_permiso (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS solicitudes_vacaciones_organizacion_id_empleado_id_fk ON public.solicitudes_vacaciones (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS soporte_mensajes_autor_id_fk ON public.soporte_mensajes (autor_id);
CREATE INDEX IF NOT EXISTS sucursales_organizacion_id_empresa_id_fk ON public.sucursales (organizacion_id, empresa_id);
CREATE INDEX IF NOT EXISTS tokens_asistencia_organizacion_id_empleado_id_fk ON public.tokens_asistencia (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS tokens_consumidos_organizacion_id_empleado_id_fk ON public.tokens_consumidos (organizacion_id, empleado_id);
CREATE INDEX IF NOT EXISTS usuario_organizacion_activa_organizacion_id_fk ON public.usuario_organizacion_activa (organizacion_id);
CREATE INDEX IF NOT EXISTS vacaciones_config_organizacion_id_empresa_id_fk ON public.vacaciones_config (organizacion_id, empresa_id);
CREATE INDEX IF NOT EXISTS vacantes_organizacion_id_empresa_id_fk ON public.vacantes (organizacion_id, empresa_id);

-- ── 2. Índices repetidos (los cubren configuracion_grupo_organizacion_key y qr_sesiones_codigo_key) ──
DROP INDEX IF EXISTS public.configuracion_grupo_organizacion_id_idx;
DROP INDEX IF EXISTS public.idx_qr_sesiones_codigo;

-- ── 3. Políticas: usuario y rol una vez por consulta ──
CREATE TABLE IF NOT EXISTS multiempresa_respaldo.politicas_e2_t7 (
  tabla text NOT NULL,
  nombre text NOT NULL,
  usando text,
  con_control text,
  PRIMARY KEY (tabla, nombre)
);
REVOKE ALL ON multiempresa_respaldo.politicas_e2_t7 FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  p record;
  t text[];
  s text;
  i int;
  _sql text;
BEGIN
  FOR p IN SELECT tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname = 'public' LOOP
    t := ARRAY[p.qual, p.with_check];
    FOR i IN 1..2 LOOP
      s := t[i];
      CONTINUE WHEN s IS NULL;
      -- lo que ya está envuelto se aparta, para no envolverlo dos veces
      s := regexp_replace(s, '\( SELECT auth\.uid\(\) AS uid\)', '@@UID@@', 'g');
      s := regexp_replace(s, '\( SELECT (\w+)\(\) AS \1\)', '@@\1@@', 'g');
      -- has_role(auth.uid(), 'x'::app_role) entero, una vez por consulta
      s := regexp_replace(s, 'has_role\(auth\.uid\(\), (''\w+''::app_role)\)', '##\1##', 'g');
      s := regexp_replace(s, 'auth\.uid\(\)', '@@UID@@', 'g');
      s := regexp_replace(s, '(^|[^\w.])(is_manager_or_contador|is_manager|muro_es_moderador|es_soporte|my_empleado_id|is_superadmin|org_vigente|org_actual|org_seleccionada)\(\)', '\1@@\2@@', 'g');
      s := regexp_replace(s, '##(''\w+''::app_role)##', '( SELECT has_role(auth.uid(), \1) AS has_role)', 'g');
      s := regexp_replace(s, '@@UID@@', '( SELECT auth.uid() AS uid)', 'g');
      s := regexp_replace(s, '@@(\w+)@@', '( SELECT \1() AS \1)', 'g');
      t[i] := s;
    END LOOP;
    CONTINUE WHEN t[1] IS NOT DISTINCT FROM p.qual AND t[2] IS NOT DISTINCT FROM p.with_check;

    INSERT INTO multiempresa_respaldo.politicas_e2_t7 (tabla, nombre, usando, con_control)
    VALUES (p.tablename, p.policyname, p.qual, p.with_check)
    ON CONFLICT (tabla, nombre) DO NOTHING;

    _sql := format('ALTER POLICY %I ON public.%I', p.policyname, p.tablename);
    IF t[1] IS NOT NULL THEN _sql := _sql || ' USING (' || t[1] || ')'; END IF;
    IF t[2] IS NOT NULL THEN _sql := _sql || ' WITH CHECK (' || t[2] || ')'; END IF;
    EXECUTE _sql;
  END LOOP;
END;
$$;

-- ── 4. search_path fijo ──
ALTER FUNCTION public.es_soporte() SET search_path = public;
ALTER FUNCTION public.nuevo_codigo_registro() SET search_path = public;
ALTER FUNCTION public.soporte_email() SET search_path = public;

NOTIFY pgrst, 'reload schema';
