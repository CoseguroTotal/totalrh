-- Multiempresa, etapa 2, tanda 6: panel de soporte (/soporte/organizaciones).
-- Todo es sólo para soporte (is_superadmin). Borrar una organización va por la edge function demo-admin,
-- porque los archivos se borran con la API de Storage.
-- Vuelta atrás: docs/multiempresa/vuelta_atras_e2_t6.sql

-- ── 1. Lista de organizaciones, con su actividad ──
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

-- ── 2. Cambios de estado ──
-- extender: suma días a la prueba (desde hoy si ya venció). activar: queda contratada, sin vencimiento.
-- suspender: con motivo. reactivar: vuelve a la prueba si le quedan días (o si es una demo); si no, queda contratada.
CREATE FUNCTION public.soporte_cambiar_organizacion(_org uuid, _accion text, _dias integer DEFAULT NULL, _motivo text DEFAULT NULL)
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

-- ── 3. Altas de empresas de los últimos días, terminadas o no, para seguirlas ──
CREATE FUNCTION public.soporte_altas_recientes(_dias integer DEFAULT 7)
RETURNS TABLE(id uuid, empresa text, cuit text, nombre text, email text, telefono text, pedida timestamptz,
              codigo_vence timestamptz, creada timestamptz, organizacion_id uuid)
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
  SELECT a.id, a.empresa, a.cuit, a.nombre, a.email, a.telefono, a.created_at, a.expira_at, a.consumido_at, a.organizacion_id
    FROM public.altas_empresa a
   WHERE a.created_at > now() - make_interval(days => least(greatest(coalesce(_dias, 7), 1), 90))
   ORDER BY a.created_at DESC
   LIMIT 500;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.soporte_organizaciones() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.soporte_cambiar_organizacion(uuid, text, integer, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.soporte_altas_recientes(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soporte_organizaciones() TO authenticated;
GRANT EXECUTE ON FUNCTION public.soporte_cambiar_organizacion(uuid, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.soporte_altas_recientes(integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
