-- Vuelta atrás de la etapa 3, tanda 1 (20261217120000_cobro_base.sql).
-- Deja las funciones como estaban y borra las tablas del cobro. OJO: se pierden los pagos registrados;
-- antes de correrla, exportá soporte_pagos si ya hubo cobros reales.

-- Funciones como estaban
CREATE OR REPLACE FUNCTION public.org_habilitada(_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organizaciones o
     WHERE o.id = _org
       AND (o.estado = 'activa'
            OR (o.estado = 'prueba' AND (o.prueba_hasta IS NULL OR o.prueba_hasta > now())))
  )
$$;

DROP FUNCTION public.mi_organizacion_estado();
CREATE FUNCTION public.mi_organizacion_estado()
RETURNS TABLE(id uuid, nombre text, estado text, prueba_hasta timestamptz, dias_restantes integer, habilitada boolean, soporte boolean, demo boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT o.id, o.nombre, o.estado, o.prueba_hasta,
         CASE WHEN o.estado = 'prueba' AND o.prueba_hasta IS NOT NULL
              THEN greatest(0, ceil(extract(epoch FROM o.prueba_hasta - now()) / 86400))::int END,
         public.org_habilitada(o.id),
         public.is_superadmin(),
         o.origen = 'demo' AND o.estado = 'prueba'
    FROM public.organizaciones o
   WHERE o.id = public.org_seleccionada()
$$;
REVOKE EXECUTE ON FUNCTION public.mi_organizacion_estado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_organizacion_estado() TO authenticated, service_role;

DROP FUNCTION public.soporte_organizaciones();
CREATE FUNCTION public.soporte_organizaciones()
RETURNS TABLE(id uuid, nombre text, estado text, origen text, prueba_hasta timestamptz, creada timestamptz, cuit text,
              contacto_nombre text, contacto_email text, suspendida_motivo text, habilitada boolean,
              empleados integer, usuarios integer, ultimo_ingreso timestamptz)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Sólo soporte' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH cuentas AS (
    -- La cuenta de soporte no cuenta como usuario de nadie
    SELECT r.organizacion_id AS org, count(DISTINCT r.user_id)::int AS n, max(u.last_sign_in_at) AS ultimo
      FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id
     WHERE r.user_id IS DISTINCT FROM public.soporte_user_id()
     GROUP BY r.organizacion_id
  ), personal AS (
    SELECT e.organizacion_id AS org, count(*)::int AS n FROM public.empleados e WHERE e.estado <> 'Baja' GROUP BY e.organizacion_id
  )
  SELECT o.id, o.nombre, o.estado, o.origen, o.prueba_hasta, o.created_at, o.cuit, o.contacto_nombre, o.contacto_email,
         o.suspendida_motivo, public.org_habilitada(o.id), coalesce(p.n, 0), coalesce(c.n, 0), c.ultimo
    FROM public.organizaciones o
    LEFT JOIN cuentas c ON c.org = o.id
    LEFT JOIN personal p ON p.org = o.id
   ORDER BY o.created_at DESC;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.soporte_organizaciones() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soporte_organizaciones() TO authenticated;

CREATE OR REPLACE FUNCTION public.soporte_cambiar_organizacion(_org uuid, _accion text, _dias integer DEFAULT NULL, _motivo text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  o record;
  _texto text := nullif(btrim(coalesce(_motivo, '')), '');
  _nuevo text;
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Sólo soporte' USING ERRCODE = '42501';
  END IF;
  IF _org = 'de000000-0000-4000-8000-000000000001' THEN
    RAISE EXCEPTION 'Grupo Demo no se cambia desde el panel' USING ERRCODE = '42501';
  END IF;
  SELECT x.id, x.estado, x.origen, x.prueba_hasta INTO o FROM public.organizaciones x WHERE x.id = _org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe la organización' USING ERRCODE = 'P0002';
  END IF;

  IF _accion = 'extender' THEN
    IF _dias IS NULL OR _dias NOT BETWEEN 1 AND 365 THEN
      RAISE EXCEPTION 'Los días tienen que estar entre 1 y 365' USING ERRCODE = '22023';
    END IF;
    IF o.estado <> 'prueba' THEN
      RAISE EXCEPTION 'Sólo se extiende una organización en prueba' USING ERRCODE = '22023';
    END IF;
    UPDATE public.organizaciones
       SET prueba_hasta = greatest(now(), coalesce(prueba_hasta, now())) + make_interval(days => _dias)
     WHERE id = _org;
    _nuevo := 'prueba';
  ELSIF _accion = 'activar' THEN
    -- Las cuentas de una demo tienen emails inventados: el interesado crea su empresa desde "Probá gratis"
    IF o.origen = 'demo' THEN
      RAISE EXCEPTION 'Una demo no se activa: el interesado tiene que crear su empresa desde "Probá gratis"' USING ERRCODE = '22023';
    END IF;
    IF o.estado NOT IN ('prueba', 'activa') THEN
      RAISE EXCEPTION 'Primero reactivala' USING ERRCODE = '22023';
    END IF;
    UPDATE public.organizaciones SET estado = 'activa', prueba_hasta = NULL, suspendida_motivo = NULL WHERE id = _org;
    _nuevo := 'activa';
  ELSIF _accion = 'suspender' THEN
    IF _texto IS NULL OR char_length(_texto) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'Escribí el motivo (entre 3 y 300 caracteres)' USING ERRCODE = '22023';
    END IF;
    IF o.estado NOT IN ('prueba', 'activa') THEN
      RAISE EXCEPTION 'Ya está suspendida o dada de baja' USING ERRCODE = '22023';
    END IF;
    UPDATE public.organizaciones SET estado = 'suspendida', suspendida_motivo = _texto WHERE id = _org;
    _nuevo := 'suspendida';
  ELSIF _accion = 'reactivar' THEN
    IF o.estado NOT IN ('suspendida', 'baja') THEN
      RAISE EXCEPTION 'No está suspendida' USING ERRCODE = '22023';
    END IF;
    _nuevo := CASE WHEN o.origen = 'demo' OR o.prueba_hasta > now() THEN 'prueba' ELSE 'activa' END;
    UPDATE public.organizaciones SET estado = _nuevo, suspendida_motivo = NULL WHERE id = _org;
  ELSE
    RAISE EXCEPTION 'Acción desconocida' USING ERRCODE = '22023';
  END IF;
  RETURN _nuevo;
END;
$$;

CREATE OR REPLACE FUNCTION public.multiempresa_revision()
RETURNS TABLE(objeto text, problema text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  WITH tablas AS (
    SELECT c.oid, c.relname, c.relrowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
  ), cliente AS (
    SELECT * FROM tablas
     WHERE relname NOT IN ('demo_bloqueos', 'demo_codigo_maestro', 'demo_codigos', 'demo_cuentas', 'demo_intentos', 'demo_leads',
                           'push_config', 'push_suscripciones', 'organizaciones', 'usuario_organizacion_activa',
                           'feriados_nacionales', 'plantilla_conceptos', 'altas_empresa')
  )
  SELECT relname::text, 'sin RLS activado' FROM tablas WHERE NOT relrowsecurity
  UNION ALL
  SELECT relname::text, 'sin columna organizacion_id obligatoria' FROM cliente t
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'organizacion_id' AND a.attnotnull AND NOT a.attisdropped)
  UNION ALL
  SELECT relname::text, 'sin política restrictiva por organización' FROM cliente t
   WHERE NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid AND NOT p.polpermissive
                       AND pg_get_expr(p.polqual, p.polrelid) LIKE '%organizacion_id%')
  UNION ALL
  SELECT relname::text, 'sin trigger forzar_organizacion' FROM cliente t
   WHERE relname <> 'user_roles'
     AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = t.oid AND g.tgname = 'forzar_organizacion')
  UNION ALL
  SELECT p.proname::text, 'función SECURITY DEFINER sin search_path fijo'
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prosecdef
     AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')
  UNION ALL
  SELECT 'storage.objects', 'sin política restrictiva por organización'
   WHERE NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = 'storage.objects'::regclass AND NOT p.polpermissive
                       AND pg_get_expr(p.polqual, p.polrelid) LIKE '%storage_org%')
  UNION ALL
  SELECT 'storage.objects: ' || p.polname, 'política que controla la primera carpeta sin storage_carpeta()'
    FROM pg_policy p
   WHERE p.polrelid = 'storage.objects'::regclass
     AND coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') LIKE '%foldername%'
$$;

-- Lo nuevo
DROP FUNCTION public.mi_cobro();
DROP FUNCTION public.tramo_de_organizacion(uuid);
DROP FUNCTION public.cobro_activar_por_suscripcion(uuid);
DROP FUNCTION public.cobro_registrar_pago(uuid, text, numeric, text, timestamptz);
DROP FUNCTION public.soporte_pagos(date, date);
DROP FUNCTION public.soporte_marcar_factura(uuid, text);
DROP TRIGGER suscripciones_no_borrar_activa ON public.suscripciones;
DROP TABLE public.cobro_eventos;
DROP TABLE public.cobro_pagos;
DROP TABLE public.suscripciones;
DROP TABLE public.cobro_tramos;
DROP FUNCTION public.suscripciones_no_borrar_activa();
DROP FUNCTION public.cobro_tramos_actualizado();
DROP FUNCTION public.cobro_estado(text, timestamptz);
ALTER TABLE public.organizaciones DROP COLUMN pago_hasta;
DROP FUNCTION public.cobro_dias_gracia();

NOTIFY pgrst, 'reload schema';
