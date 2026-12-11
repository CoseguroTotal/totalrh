-- Deshace la etapa 2, tanda 1 (supabase/migrations/20261207150000_multiempresa_e2_t1_estado_organizacion.sql):
-- org_actual, org_de_usuario, mis_organizaciones y multiempresa_revision vuelven a como estaban
-- (definiciones copiadas de la base de la Demo el 2026-12-11) y se borra todo lo nuevo.
-- Ninguna organización queda bloqueada: org_actual vuelve a no mirar el estado.
-- Los datos de organizaciones creadas con crear_organizacion NO se borran (bórrelas antes con borrar_organizacion
-- si eran de prueba); sólo se pierden las columnas nuevas (prueba_hasta, cuit, origen, contacto, motivo).

BEGIN;

-- ── 1. Primero las funciones que usan las nuevas, así se pueden borrar ──
CREATE OR REPLACE FUNCTION public.org_actual()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT coalesce(
    (SELECT a.organizacion_id
       FROM public.usuario_organizacion_activa a
      WHERE a.user_id = auth.uid()
        AND EXISTS (SELECT 1 FROM public.user_roles r
                     WHERE r.user_id = a.user_id AND r.organizacion_id = a.organizacion_id)),
    (SELECT r.organizacion_id
       FROM public.user_roles r
       JOIN public.organizaciones o ON o.id = r.organizacion_id
      WHERE r.user_id = auth.uid()
      ORDER BY o.created_at, o.id
      LIMIT 1)
  )
$$;

CREATE OR REPLACE FUNCTION public.org_de_usuario(_user_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT coalesce(
    (SELECT a.organizacion_id
       FROM public.usuario_organizacion_activa a
      WHERE a.user_id = _user_id
        AND EXISTS (SELECT 1 FROM public.user_roles r
                     WHERE r.user_id = a.user_id AND r.organizacion_id = a.organizacion_id)),
    (SELECT r.organizacion_id
       FROM public.user_roles r
       JOIN public.organizaciones o ON o.id = r.organizacion_id
      WHERE r.user_id = _user_id
      ORDER BY o.created_at, o.id
      LIMIT 1)
  )
$$;

CREATE OR REPLACE FUNCTION public.mis_organizaciones()
RETURNS TABLE(id uuid, nombre text, slug text, rol app_role, actual boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT o.id, o.nombre, o.slug, r.role, o.id = public.org_actual()
    FROM public.user_roles r
    JOIN public.organizaciones o ON o.id = r.organizacion_id
   WHERE r.user_id = auth.uid()
   ORDER BY o.nombre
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
     WHERE relname NOT IN ('demo_bloqueos', 'demo_codigo_maestro', 'demo_codigos', 'demo_cuentas', 'demo_intentos', 'demo_leads', 'push_config', 'push_suscripciones', 'organizaciones', 'usuario_organizacion_activa')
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

-- Soporte vuelve a sólo la organización habilitada (definiciones copiadas de la Demo el 2026-12-11)
DROP POLICY "Aislamiento por organización" ON public.soporte_mensajes;
CREATE POLICY "Aislamiento por organización" ON public.soporte_mensajes AS RESTRICTIVE FOR ALL TO authenticated
  USING ((organizacion_id = (SELECT public.org_vigente())) OR (SELECT public.es_soporte()))
  WITH CHECK ((organizacion_id = (SELECT public.org_vigente())) OR (SELECT public.es_soporte()));

CREATE OR REPLACE FUNCTION public.forzar_organizacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  -- Sin sesión (edge functions con clave de servicio) se respeta lo que venga o el valor por defecto.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  -- La organización de un registro no cambia nunca.
  IF TG_OP <> 'INSERT' THEN
    NEW.organizacion_id := OLD.organizacion_id;
    RETURN NEW;
  END IF;
  -- Dentro de una función SECURITY DEFINER (corre como su dueño) la función ya eligió la organización.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  -- Soporte contesta dentro de la organización del usuario que consultó.
  -- (IF anidado y to_jsonb: las demás tablas no tienen usuario_id)
  IF TG_TABLE_NAME = 'soporte_mensajes' THEN
    IF public.es_soporte() AND (to_jsonb(NEW) ->> 'usuario_id')::uuid IS DISTINCT FROM auth.uid() THEN
      NEW.organizacion_id := coalesce(public.soporte_org_de((to_jsonb(NEW) ->> 'usuario_id')::uuid), public.org_vigente());
      RETURN NEW;
    END IF;
  END IF;
  NEW.organizacion_id := public.org_vigente();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.soporte_org_de(_usuario_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.es_soporte() THEN coalesce(
    (SELECT m.organizacion_id FROM public.soporte_mensajes m
      WHERE m.usuario_id = _usuario_id AND m.autor_id = _usuario_id
      ORDER BY m.created_at DESC LIMIT 1),
    public.org_de_usuario(_usuario_id)
  ) END
$function$;

-- ── 2. Lo nuevo ──
DROP FUNCTION IF EXISTS public.crear_organizacion(text, text, text, integer, uuid, text, text);
DROP FUNCTION IF EXISTS public.borrar_organizacion(uuid);
DROP FUNCTION IF EXISTS public.mi_organizacion_estado();
DROP FUNCTION IF EXISTS public.org_seleccionada();
DROP FUNCTION IF EXISTS public.org_seleccionada_de(uuid);
DROP FUNCTION IF EXISTS public.org_habilitada(uuid);
DROP FUNCTION IF EXISTS public.cuit_valido(text);

DROP TABLE IF EXISTS public.plantilla_conceptos;
DROP TABLE IF EXISTS public.feriados_nacionales;

DROP INDEX IF EXISTS public.organizaciones_cuit_unico;
ALTER TABLE public.organizaciones
  DROP CONSTRAINT IF EXISTS organizaciones_origen_check,
  DROP CONSTRAINT IF EXISTS organizaciones_cuit_formato,
  DROP COLUMN IF EXISTS prueba_hasta,
  DROP COLUMN IF EXISTS cuit,
  DROP COLUMN IF EXISTS origen,
  DROP COLUMN IF EXISTS contacto_nombre,
  DROP COLUMN IF EXISTS contacto_email,
  DROP COLUMN IF EXISTS suspendida_motivo;

COMMIT;
