-- Multiempresa, etapa 2, tanda 3: altas de empresa con email verificado por código.
-- Plan: docs/PLAN_MULTIEMPRESA_ETAPA2.md. Vuelta atrás: docs/multiempresa/vuelta_atras_e2_t3.sql

-- ── 1. Altas pedidas desde /crear-empresa ──
-- La escribe y la lee sólo la edge function alta-empresa (clave de servicio): sin políticas, nadie más entra.
-- La contraseña no se guarda nunca: se pide junto con el código.
CREATE TABLE public.altas_empresa (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa text NOT NULL CHECK (char_length(empresa) BETWEEN 2 AND 120),
  cuit text NOT NULL CHECK (cuit ~ '^\d{11}$'),
  nombre text NOT NULL CHECK (char_length(nombre) BETWEEN 2 AND 120),
  email text NOT NULL CHECK (char_length(email) <= 255),
  telefono text CHECK (char_length(telefono) <= 40),
  codigo_hash text NOT NULL,
  expira_at timestamptz NOT NULL,
  intentos integer NOT NULL DEFAULT 0,
  terminos_version text NOT NULL,
  terminos_at timestamptz NOT NULL DEFAULT now(),
  ip text,
  consumido_at timestamptz,
  -- NULL hasta que se crea. Al borrar la organización se borra también el alta (datos de contacto).
  organizacion_id uuid REFERENCES public.organizaciones (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX altas_empresa_organizacion ON public.altas_empresa (organizacion_id);
CREATE INDEX altas_empresa_created_at ON public.altas_empresa (created_at);
ALTER TABLE public.altas_empresa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.altas_empresa FROM anon, authenticated;
GRANT ALL ON public.altas_empresa TO service_role;
COMMENT ON TABLE public.altas_empresa IS
  'Altas de empresa pedidas desde la web. Las que no se confirman se borran a los 7 días; las confirmadas quedan como constancia de los términos aceptados.';

-- ── 2. ¿Ese email ya tiene cuenta? (sólo el servidor: no se le informa a quien completa el formulario) ──
CREATE OR REPLACE FUNCTION public.email_registrado(_email text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = lower(trim(_email)))
$$;
REVOKE EXECUTE ON FUNCTION public.email_registrado(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_registrado(text) TO service_role;

-- ── 3. La revisión del catálogo conoce la tabla nueva ──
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
