-- Multiempresa, etapa 2, tanda 1: estado de cada organización (prueba, activa, suspendida, baja),
-- bloqueo al vencer la prueba, plantillas globales y funciones para crear y borrar organizaciones.
-- Plan: docs/PLAN_MULTIEMPRESA_ETAPA2.md. Vuelta atrás: docs/multiempresa/vuelta_atras_e2_t1.sql

-- ── 1. Datos de la organización ──
ALTER TABLE public.organizaciones
  ADD COLUMN prueba_hasta timestamptz,
  ADD COLUMN cuit text,
  ADD COLUMN origen text NOT NULL DEFAULT 'manual',
  ADD COLUMN contacto_nombre text,
  ADD COLUMN contacto_email text,
  ADD COLUMN suspendida_motivo text;

ALTER TABLE public.organizaciones
  ADD CONSTRAINT organizaciones_origen_check CHECK (origen IN ('registro', 'demo', 'manual')),
  ADD CONSTRAINT organizaciones_cuit_formato CHECK (cuit IS NULL OR cuit ~ '^\d{11}$');

-- Una prueba por CUIT
CREATE UNIQUE INDEX organizaciones_cuit_unico ON public.organizaciones (cuit) WHERE cuit IS NOT NULL;

COMMENT ON COLUMN public.organizaciones.prueba_hasta IS 'Fin de la prueba gratis. NULL: sin vencimiento.';
COMMENT ON COLUMN public.organizaciones.origen IS 'registro (alta sola), demo (interesado de la demo) o manual (soporte).';

-- CUIT válido: 11 dígitos con dígito verificador (módulo 11)
CREATE OR REPLACE FUNCTION public.cuit_valido(_cuit text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE
  d text := regexp_replace(coalesce(_cuit, ''), '\D', '', 'g');
  pesos int[] := ARRAY[5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  suma int := 0;
  dv int;
BEGIN
  IF length(d) <> 11 THEN RETURN false; END IF;
  FOR i IN 1..10 LOOP suma := suma + substr(d, i, 1)::int * pesos[i]; END LOOP;
  dv := 11 - (suma % 11);
  IF dv = 11 THEN dv := 0; END IF;
  IF dv = 10 THEN RETURN false; END IF;
  RETURN dv = substr(d, 11, 1)::int;
END;
$$;

-- ── 2. Cuándo una organización está habilitada ──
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

-- La organización elegida por el usuario, esté o no habilitada (lo que antes hacía org_actual)
CREATE OR REPLACE FUNCTION public.org_seleccionada()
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

CREATE OR REPLACE FUNCTION public.org_seleccionada_de(_user_id uuid)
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

-- org_actual: la elegida, sólo si está habilitada (soporte entra igual, para ayudar o exportar).
-- Todas las políticas (vía org_vigente) y las funciones que filtran por org_actual quedan bloqueadas
-- para una organización vencida o suspendida, sin tocar cada tabla.
CREATE OR REPLACE FUNCTION public.org_actual()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT x.s FROM (SELECT public.org_seleccionada() AS s) x
   WHERE x.s IS NOT NULL AND (public.org_habilitada(x.s) OR public.is_superadmin())
$$;

-- org_de_usuario (edge functions): sin organización si no está habilitada
CREATE OR REPLACE FUNCTION public.org_de_usuario(_user_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT x.s FROM (SELECT public.org_seleccionada_de(_user_id) AS s) x
   WHERE x.s IS NOT NULL AND public.org_habilitada(x.s)
$$;

-- El selector marca la elegida aunque esté bloqueada, para poder cambiar a otra
CREATE OR REPLACE FUNCTION public.mis_organizaciones()
RETURNS TABLE(id uuid, nombre text, slug text, rol app_role, actual boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT o.id, o.nombre, o.slug, r.role, o.id = public.org_seleccionada()
    FROM public.user_roles r
    JOIN public.organizaciones o ON o.id = r.organizacion_id
   WHERE r.user_id = auth.uid()
   ORDER BY o.nombre
$$;

-- Estado de la organización elegida, para que la app muestre la pantalla correcta
CREATE OR REPLACE FUNCTION public.mi_organizacion_estado()
RETURNS TABLE(id uuid, nombre text, estado text, prueba_hasta timestamptz, dias_restantes integer, habilitada boolean, soporte boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT o.id, o.nombre, o.estado, o.prueba_hasta,
         CASE WHEN o.estado = 'prueba' AND o.prueba_hasta IS NOT NULL
              THEN greatest(0, ceil(extract(epoch FROM o.prueba_hasta - now()) / 86400))::int END,
         public.org_habilitada(o.id),
         public.is_superadmin()
    FROM public.organizaciones o
   WHERE o.id = public.org_seleccionada()
$$;

REVOKE EXECUTE ON FUNCTION public.org_habilitada(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.org_seleccionada() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.org_seleccionada_de(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mi_organizacion_estado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_habilitada(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_seleccionada() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_seleccionada_de(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mi_organizacion_estado() TO authenticated;

-- ── 3. Plantillas globales para organizaciones nuevas ──
CREATE TABLE public.feriados_nacionales (
  fecha date NOT NULL,
  nombre text NOT NULL CHECK (char_length(nombre) BETWEEN 2 AND 120),
  tipo text NOT NULL DEFAULT 'inamovible' CHECK (tipo IN ('inamovible', 'trasladable', 'puente')),
  PRIMARY KEY (fecha, nombre)
);
ALTER TABLE public.feriados_nacionales ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Feriados nacionales: los ve cualquiera con sesión" ON public.feriados_nacionales
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Feriados nacionales: sólo soporte los modifica" ON public.feriados_nacionales
  FOR ALL TO authenticated USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());
COMMENT ON TABLE public.feriados_nacionales IS
  'Feriados nacionales que se copian a cada organización nueva. Los trasladables de cada año se cargan cuando sale el decreto.';

-- 2026: el calendario oficial (el mismo que tiene la Demo). 2027: sólo los inamovibles por ley
-- (Carnaval y Viernes Santo salen de la Pascua, 28/03/2027). Los trasladables de 2027 se cargan con el decreto.
INSERT INTO public.feriados_nacionales (fecha, nombre, tipo) VALUES
  ('2026-01-01', 'Año Nuevo', 'inamovible'),
  ('2026-02-16', 'Carnaval', 'inamovible'),
  ('2026-02-17', 'Carnaval', 'inamovible'),
  ('2026-03-24', 'Día Nacional de la Memoria por la Verdad y la Justicia', 'inamovible'),
  ('2026-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas', 'inamovible'),
  ('2026-04-03', 'Viernes Santo', 'inamovible'),
  ('2026-05-01', 'Día del Trabajador', 'inamovible'),
  ('2026-05-25', 'Día de la Revolución de Mayo', 'inamovible'),
  ('2026-06-15', 'Paso a la Inmortalidad del Gral. Martín Miguel de Güemes', 'trasladable'),
  ('2026-06-20', 'Paso a la Inmortalidad del Gral. Manuel Belgrano', 'inamovible'),
  ('2026-07-09', 'Día de la Independencia', 'inamovible'),
  ('2026-08-17', 'Paso a la Inmortalidad del Gral. José de San Martín', 'trasladable'),
  ('2026-10-12', 'Día del Respeto a la Diversidad Cultural', 'trasladable'),
  ('2026-11-23', 'Día de la Soberanía Nacional', 'trasladable'),
  ('2026-12-08', 'Inmaculada Concepción de María', 'inamovible'),
  ('2026-12-25', 'Navidad', 'inamovible'),
  ('2027-01-01', 'Año Nuevo', 'inamovible'),
  ('2027-02-08', 'Carnaval', 'inamovible'),
  ('2027-02-09', 'Carnaval', 'inamovible'),
  ('2027-03-24', 'Día Nacional de la Memoria por la Verdad y la Justicia', 'inamovible'),
  ('2027-03-26', 'Viernes Santo', 'inamovible'),
  ('2027-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas', 'inamovible'),
  ('2027-05-01', 'Día del Trabajador', 'inamovible'),
  ('2027-05-25', 'Día de la Revolución de Mayo', 'inamovible'),
  ('2027-06-20', 'Paso a la Inmortalidad del Gral. Manuel Belgrano', 'inamovible'),
  ('2027-07-09', 'Día de la Independencia', 'inamovible'),
  ('2027-12-08', 'Inmaculada Concepción de María', 'inamovible'),
  ('2027-12-25', 'Navidad', 'inamovible');

CREATE TABLE public.plantilla_conceptos (
  codigo text PRIMARY KEY,
  nombre text NOT NULL,
  tipo public.tipo_concepto NOT NULL,
  porcentaje numeric,
  monto_fijo numeric,
  aplica_a text NOT NULL DEFAULT 'todos',
  activo boolean NOT NULL DEFAULT true,
  grupo text DEFAULT 'General',
  base_calculo text DEFAULT 'basico',
  base_codigo text REFERENCES public.plantilla_conceptos (codigo),
  unidad text DEFAULT 'porcentaje',
  cantidad_default numeric DEFAULT 1,
  orden integer DEFAULT 0,
  tope_base numeric,
  aplica_valores text[] NOT NULL DEFAULT '{}'
);
ALTER TABLE public.plantilla_conceptos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Plantilla de conceptos: sólo soporte" ON public.plantilla_conceptos
  FOR ALL TO authenticated USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());
COMMENT ON TABLE public.plantilla_conceptos IS 'Conceptos de liquidación que se copian a cada organización nueva.';

-- Los mismos 9 conceptos con los que arranca la Demo
INSERT INTO public.plantilla_conceptos (codigo, nombre, tipo, porcentaje, monto_fijo, grupo, base_calculo, unidad, orden) VALUES
  ('100', 'Sueldo básico', 'remunerativo', NULL, NULL, 'Haberes', 'basico', NULL, 10),
  ('110', 'Antigüedad', 'remunerativo', 1, NULL, 'Haberes', 'basico', 'años', 20),
  ('120', 'Presentismo', 'remunerativo', 8.33, NULL, 'Haberes', 'remunerativo', NULL, 30),
  ('130', 'Horas extras 50%', 'remunerativo', 50, NULL, 'Haberes', 'hora', 'horas', 40),
  ('200', 'Jubilación', 'deduccion', 11, NULL, 'Deducciones', 'remunerativo', NULL, 50),
  ('210', 'Ley 19.032 (INSSJP)', 'deduccion', 3, NULL, 'Deducciones', 'remunerativo', NULL, 60),
  ('220', 'Obra social', 'deduccion', 3, NULL, 'Deducciones', 'remunerativo', NULL, 70),
  ('230', 'Cuota sindical', 'deduccion', 2, NULL, 'Deducciones', 'remunerativo', NULL, 80),
  ('300', 'Asignación no remunerativa', 'no_remunerativo', NULL, 0, 'Haberes', NULL, NULL, 90);

-- ── 4. Crear y borrar organizaciones (sólo el servidor) ──
CREATE OR REPLACE FUNCTION public.crear_organizacion(
  _nombre text, _cuit text, _origen text, _dias_prueba integer,
  _admin uuid DEFAULT NULL, _contacto_nombre text DEFAULT NULL, _contacto_email text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _org uuid := gen_random_uuid();
  _empresa uuid := gen_random_uuid();
  _cuit_limpio text := nullif(regexp_replace(coalesce(_cuit, ''), '\D', '', 'g'), '');
  _base text;
  _slug text;
  _n int := 1;
BEGIN
  IF char_length(coalesce(trim(_nombre), '')) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'El nombre de la empresa tiene que tener entre 2 y 120 caracteres' USING ERRCODE = '22023';
  END IF;
  IF _cuit_limpio IS NOT NULL AND NOT public.cuit_valido(_cuit_limpio) THEN
    RAISE EXCEPTION 'El CUIT no es válido' USING ERRCODE = '22023';
  END IF;
  IF _cuit_limpio IS NOT NULL AND EXISTS (SELECT 1 FROM public.organizaciones WHERE cuit = _cuit_limpio) THEN
    RAISE EXCEPTION 'Ya hay una organización con ese CUIT' USING ERRCODE = '23505';
  END IF;

  -- slug único a partir del nombre
  _base := trim(BOTH '-' FROM regexp_replace(translate(lower(trim(_nombre)), 'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc'), '[^a-z0-9]+', '-', 'g'));
  _base := trim(BOTH '-' FROM left(coalesce(nullif(_base, ''), 'empresa'), 50));
  _slug := _base;
  WHILE EXISTS (SELECT 1 FROM public.organizaciones WHERE slug = _slug) LOOP
    _n := _n + 1;
    _slug := _base || '-' || _n;
  END LOOP;

  INSERT INTO public.organizaciones (id, nombre, slug, estado, plan, prueba_hasta, cuit, origen, contacto_nombre, contacto_email)
  VALUES (_org, trim(_nombre), _slug,
          CASE WHEN _dias_prueba IS NULL THEN 'activa' ELSE 'prueba' END,
          CASE WHEN _origen = 'demo' THEN 'demo' ELSE 'prueba' END,
          CASE WHEN _dias_prueba IS NULL THEN NULL ELSE now() + make_interval(days => _dias_prueba) END,
          _cuit_limpio, _origen, _contacto_nombre, lower(_contacto_email));

  INSERT INTO public.configuracion_grupo (organizacion_id, nombre_grupo, cuit, email, registro_codigo)
  VALUES (_org, trim(_nombre), _cuit_limpio, lower(_contacto_email), public.nuevo_codigo_registro());

  INSERT INTO public.empresas (id, organizacion_id, nombre, razon_social, cuit)
  VALUES (_empresa, _org, trim(_nombre), trim(_nombre), _cuit_limpio);
  INSERT INTO public.sucursales (organizacion_id, empresa_id, nombre) VALUES (_org, _empresa, 'Casa central');

  -- Vacaciones según la LCT (art. 150)
  INSERT INTO public.vacaciones_config (organizacion_id, empresa_id, anios_antiguedad_min, anios_antiguedad_max, dias_correspondientes)
  VALUES (_org, _empresa, 0, 5, 14), (_org, _empresa, 5, 10, 21), (_org, _empresa, 10, 20, 28), (_org, _empresa, 20, 99, 35);

  -- Feriados nacionales de este año y el siguiente
  INSERT INTO public.feriados (organizacion_id, fecha, nombre, tipo)
  SELECT _org, f.fecha, f.nombre, f.tipo FROM public.feriados_nacionales f
   WHERE f.fecha >= date_trunc('year', current_date) AND f.fecha < date_trunc('year', current_date) + interval '2 years';

  -- Conceptos de liquidación, con su concepto base si lo tienen
  INSERT INTO public.conceptos_liquidacion (organizacion_id, codigo, nombre, tipo, porcentaje, monto_fijo, aplica_a, activo, grupo,
                                            base_calculo, unidad, cantidad_default, orden, tope_base, aplica_valores)
  SELECT _org, p.codigo, p.nombre, p.tipo, p.porcentaje, p.monto_fijo, p.aplica_a, p.activo, p.grupo,
         p.base_calculo, p.unidad, p.cantidad_default, p.orden, p.tope_base, p.aplica_valores
    FROM public.plantilla_conceptos p;
  UPDATE public.conceptos_liquidacion c SET concepto_base_id = b.id
    FROM public.plantilla_conceptos p, public.conceptos_liquidacion b
   WHERE c.organizacion_id = _org AND p.codigo = c.codigo AND p.base_codigo IS NOT NULL
     AND b.organizacion_id = _org AND b.codigo = p.base_codigo;

  IF _admin IS NOT NULL THEN
    INSERT INTO public.user_roles (organizacion_id, user_id, role) VALUES (_org, _admin, 'admin');
    INSERT INTO public.usuario_organizacion_activa (user_id, organizacion_id, updated_at)
    VALUES (_admin, _org, now())
    ON CONFLICT (user_id) DO UPDATE SET organizacion_id = EXCLUDED.organizacion_id, updated_at = now();
  END IF;

  RETURN _org;
END;
$$;

-- Borra una organización con todos sus datos y las cuentas que no pertenecen a otra.
-- Los archivos físicos se borran antes con la API de Storage (acá sólo se borran sus filas).
CREATE OR REPLACE FUNCTION public.borrar_organizacion(_org uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  t text; n int; progreso boolean; trabadas int; vueltas int := 0;
  _cuentas uuid[];
  _borradas int := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Sólo soporte puede borrar una organización' USING ERRCODE = '42501';
  END IF;
  IF _org = 'de000000-0000-4000-8000-000000000001' THEN
    RAISE EXCEPTION 'Grupo Demo no se puede borrar' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizaciones WHERE id = _org) THEN
    RETURN 0;
  END IF;

  -- Cuentas que sólo pertenecen a esta organización (y no son soporte)
  SELECT array_agg(DISTINCT r.user_id) INTO _cuentas
    FROM public.user_roles r
   WHERE r.organizacion_id = _org
     AND NOT EXISTS (SELECT 1 FROM public.user_roles o WHERE o.user_id = r.user_id AND o.organizacion_id <> _org)
     AND r.user_id IS DISTINCT FROM public.soporte_user_id();

  -- Todas las tablas con organizacion_id; las trabadas por claves foráneas se reintentan
  LOOP
    vueltas := vueltas + 1; progreso := false; trabadas := 0;
    FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organizacion_id' AND NOT a.attisdropped
             WHERE ns.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE organizacion_id = $1', t) USING _org;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN progreso := true; END IF;
      EXCEPTION WHEN foreign_key_violation THEN trabadas := trabadas + 1;
      END;
    END LOOP;
    EXIT WHEN trabadas = 0;
    IF NOT progreso OR vueltas > 20 THEN
      RAISE EXCEPTION 'No se pudo borrar todo: % tablas trabadas por claves foráneas', trabadas;
    END IF;
  END LOOP;

  PERFORM set_config('storage.allow_delete_query', 'true', true);
  DELETE FROM storage.objects WHERE split_part(name, '/', 1) = _org::text;

  IF _cuentas IS NOT NULL THEN
    DELETE FROM auth.users WHERE id = ANY (_cuentas);
    GET DIAGNOSTICS _borradas = ROW_COUNT;
  END IF;
  DELETE FROM public.organizaciones WHERE id = _org;
  RETURN _borradas;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crear_organizacion(text, text, text, integer, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.borrar_organizacion(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_organizacion(text, text, text, integer, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.borrar_organizacion(uuid) TO service_role;

-- ── 5. La revisión del catálogo conoce las dos tablas globales nuevas ──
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
                           'feriados_nacionales', 'plantilla_conceptos')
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

-- ── 6. Una organización bloqueada igual puede escribirle a soporte (para contratar o pedir ayuda) ──
-- Sólo su propia conversación, dentro de la organización elegida aunque no esté habilitada.
DROP POLICY "Aislamiento por organización" ON public.soporte_mensajes;
CREATE POLICY "Aislamiento por organización" ON public.soporte_mensajes AS RESTRICTIVE FOR ALL TO authenticated
  USING (organizacion_id = (SELECT public.org_vigente()) OR (SELECT public.es_soporte())
         OR (usuario_id = auth.uid() AND organizacion_id = (SELECT public.org_seleccionada())))
  WITH CHECK (organizacion_id = (SELECT public.org_vigente()) OR (SELECT public.es_soporte())
              OR (usuario_id = auth.uid() AND organizacion_id = (SELECT public.org_seleccionada())));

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
    -- Quien escribe a soporte desde una organización bloqueada queda en la organización que eligió
    NEW.organizacion_id := coalesce(public.org_vigente(), public.org_seleccionada());
    RETURN NEW;
  END IF;
  NEW.organizacion_id := public.org_vigente();
  RETURN NEW;
END;
$function$;

-- Soporte responde en la organización del usuario aunque esté bloqueada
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
    public.org_seleccionada_de(_usuario_id)
  ) END
$function$;
