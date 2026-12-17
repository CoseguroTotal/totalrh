-- Etapa 3, tanda 1: base del cobro (débito automático de Mercado Pago, tramos por empleados, 15 días de gracia).
-- Plan: docs/PLAN_COBRO_ETAPA3.md. Vuelta atrás: docs/multiempresa/vuelta_atras_e3_t1.sql
--
-- Las tablas del cobro son del servicio, no de la empresa: no llevan la política restrictiva por organización.
-- Las empresas no las leen directo; ven lo suyo con mi_cobro(), que funciona aunque estén bloqueadas
-- (es la salida del bloqueo). Escribe sólo el servidor (service_role) y, para la factura, soporte.

-- ── 1. Días de gracia ──
CREATE FUNCTION public.cobro_dias_gracia()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$ SELECT 15 $$;

-- ── 2. Hasta cuándo está pago el servicio ──
-- Vacía en las organizaciones activadas a mano por soporte (pagan por fuera): no vencen.
ALTER TABLE public.organizaciones ADD COLUMN pago_hasta timestamptz;
COMMENT ON COLUMN public.organizaciones.pago_hasta IS
  'Fin del período pago. Con la gracia (cobro_dias_gracia) sigue habilitada; después se bloquea. NULL = sin vencimiento.';

-- ── 3. Tramos y precios ──
CREATE TABLE public.cobro_tramos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  desde integer NOT NULL CHECK (desde >= 0),
  hasta integer CHECK (hasta IS NULL OR hasta >= desde),
  precio numeric(12, 2) NOT NULL DEFAULT 0 CHECK (precio >= 0 AND precio <= 100000000),
  actualizado timestamptz NOT NULL DEFAULT now(),
  -- Dos tramos no pueden pisarse
  CONSTRAINT cobro_tramos_sin_superposicion EXCLUDE USING gist (int4range(desde, hasta, '[]') WITH &&)
);
COMMENT ON TABLE public.cobro_tramos IS
  'Precio mensual (pesos) según los empleados activos. hasta NULL = sin tope. Precio 0 = sin precio: no se puede contratar.';
ALTER TABLE public.cobro_tramos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Tramos: los ve cualquiera" ON public.cobro_tramos
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Tramos: sólo soporte los cambia" ON public.cobro_tramos
  FOR ALL TO authenticated USING ((SELECT public.is_superadmin())) WITH CHECK ((SELECT public.is_superadmin()));

CREATE FUNCTION public.cobro_tramos_actualizado()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$ BEGIN NEW.actualizado := now(); RETURN NEW; END $$;
CREATE TRIGGER cobro_tramos_actualizado BEFORE UPDATE ON public.cobro_tramos
  FOR EACH ROW EXECUTE FUNCTION public.cobro_tramos_actualizado();

-- Sin precios: soporte los carga desde el panel
INSERT INTO public.cobro_tramos (desde, hasta, precio) VALUES
  (0, 10, 0), (11, 25, 0), (26, 50, 0), (51, 100, 0), (101, NULL, 0);

-- ── 4. Suscripción de cada organización ──
CREATE TABLE public.suscripciones (
  organizacion_id uuid PRIMARY KEY REFERENCES public.organizaciones(id) ON DELETE CASCADE,
  mp_preapproval_id text UNIQUE,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'autorizada', 'pausada', 'cancelada')),
  tramo_id uuid REFERENCES public.cobro_tramos(id) ON DELETE SET NULL,
  monto numeric(12, 2) CHECK (monto IS NULL OR monto >= 0),
  payer_email text CHECK (payer_email IS NULL OR char_length(payer_email) <= 254),
  proximo_cobro timestamptz,
  creada timestamptz NOT NULL DEFAULT now(),
  actualizada timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.suscripciones IS
  'Débito automático de Mercado Pago (preapproval) de cada organización. La escribe sólo el servidor.';
ALTER TABLE public.suscripciones ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Suscripciones: sólo soporte las ve" ON public.suscripciones
  FOR SELECT TO authenticated USING ((SELECT public.is_superadmin()));

-- Con el débito activo en Mercado Pago, la organización no se puede borrar: seguiría cobrando.
-- El servidor primero lo cancela en Mercado Pago y lo marca 'cancelada'.
CREATE FUNCTION public.suscripciones_no_borrar_activa()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.estado IN ('autorizada', 'pausada') THEN
    RAISE EXCEPTION 'Tiene un débito automático activo en Mercado Pago: cancelalo antes de borrar' USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER suscripciones_no_borrar_activa BEFORE DELETE ON public.suscripciones
  FOR EACH ROW EXECUTE FUNCTION public.suscripciones_no_borrar_activa();

-- ── 5. Pagos ──
-- La columna se llama organizacion_ref (no organizacion_id) a propósito: borrar_organizacion borra todas las
-- tablas con organizacion_id, y los pagos tienen que quedar para la contabilidad. Por eso también guardan
-- el nombre y el CUIT del momento del pago.
CREATE TABLE public.cobro_pagos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_ref uuid REFERENCES public.organizaciones(id) ON DELETE SET NULL,
  empresa text NOT NULL,
  cuit text,
  mp_pago_id text NOT NULL UNIQUE,
  monto numeric(12, 2) NOT NULL CHECK (monto >= 0),
  estado text NOT NULL CHECK (estado IN ('aprobado', 'pendiente', 'rechazado', 'devuelto')),
  fecha timestamptz NOT NULL,
  periodo_desde timestamptz,
  periodo_hasta timestamptz,
  factura_numero text CHECK (factura_numero IS NULL OR char_length(factura_numero) BETWEEN 1 AND 40),
  facturada_el timestamptz,
  creado timestamptz NOT NULL DEFAULT now(),
  actualizado timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.cobro_pagos IS
  'Cobros de Mercado Pago. Los registra el servidor (cobro_registrar_pago); soporte sólo marca la factura.';
ALTER TABLE public.cobro_pagos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Pagos: sólo soporte los ve" ON public.cobro_pagos
  FOR SELECT TO authenticated USING ((SELECT public.is_superadmin()));

-- ── 6. Avisos recibidos de Mercado Pago (para no procesar dos veces el mismo) ──
CREATE TABLE public.cobro_eventos (
  id text PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 200),
  tipo text NOT NULL,
  data_id text NOT NULL,
  recibido timestamptz NOT NULL DEFAULT now(),
  procesado timestamptz,
  resultado text
);
ALTER TABLE public.cobro_eventos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Eventos de cobro: sólo soporte los ve" ON public.cobro_eventos
  FOR SELECT TO authenticated USING ((SELECT public.is_superadmin()));

-- Las empresas no escriben nada del cobro, ni siquiera con una política mal puesta en el futuro
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.suscripciones, public.cobro_pagos, public.cobro_eventos FROM anon, authenticated;
REVOKE ALL ON public.suscripciones, public.cobro_pagos, public.cobro_eventos FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cobro_tramos FROM anon;

CREATE INDEX cobro_pagos_organizacion_idx ON public.cobro_pagos (organizacion_ref, fecha DESC);
CREATE INDEX cobro_pagos_fecha_idx ON public.cobro_pagos (fecha DESC);
CREATE INDEX suscripciones_tramo_id_fk ON public.suscripciones (tramo_id);

-- ── 7. Habilitada: activa y paga (más la gracia), o en prueba vigente ──
CREATE OR REPLACE FUNCTION public.org_habilitada(_org uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organizaciones o
     WHERE o.id = _org
       AND ((o.estado = 'activa'
             AND (o.pago_hasta IS NULL OR o.pago_hasta + make_interval(days => public.cobro_dias_gracia()) > now()))
            OR (o.estado = 'prueba' AND (o.prueba_hasta IS NULL OR o.prueba_hasta > now())))
  )
$$;

-- Estado del cobro de una organización: sin_cobro (activada a mano), prueba, al_dia, en_gracia, vencido, o NULL
CREATE FUNCTION public.cobro_estado(_estado text, _pago_hasta timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN _estado = 'prueba' THEN 'prueba'
    WHEN _estado <> 'activa' THEN NULL
    WHEN _pago_hasta IS NULL THEN 'sin_cobro'
    WHEN _pago_hasta > now() THEN 'al_dia'
    WHEN _pago_hasta + make_interval(days => public.cobro_dias_gracia()) > now() THEN 'en_gracia'
    ELSE 'vencido'
  END
$$;

-- ── 8. El estado que ve la app suma el cobro ──
DROP FUNCTION public.mi_organizacion_estado();
CREATE FUNCTION public.mi_organizacion_estado()
RETURNS TABLE(id uuid, nombre text, estado text, prueba_hasta timestamptz, dias_restantes integer, habilitada boolean,
              soporte boolean, demo boolean, pago_hasta timestamptz, cobro text, dias_gracia integer)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT o.id, o.nombre, o.estado, o.prueba_hasta,
         CASE WHEN o.estado = 'prueba' AND o.prueba_hasta IS NOT NULL
              THEN greatest(0, ceil(extract(epoch FROM o.prueba_hasta - now()) / 86400))::int END,
         public.org_habilitada(o.id),
         public.is_superadmin(),
         o.origen = 'demo' AND o.estado = 'prueba',
         o.pago_hasta,
         public.cobro_estado(o.estado, o.pago_hasta),
         CASE WHEN public.cobro_estado(o.estado, o.pago_hasta) = 'en_gracia'
              THEN greatest(0, ceil(extract(epoch FROM o.pago_hasta + make_interval(days => public.cobro_dias_gracia()) - now()) / 86400))::int END
    FROM public.organizaciones o
   WHERE o.id = public.org_seleccionada()
$$;

-- ── 9. Tramo de una organización según sus empleados activos (el precio lo calcula siempre el servidor) ──
CREATE FUNCTION public.tramo_de_organizacion(_org uuid)
RETURNS TABLE(empleados integer, tramo_id uuid, desde integer, hasta integer, precio numeric)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH n AS (
    SELECT count(*)::int AS empleados FROM public.empleados e WHERE e.organizacion_id = _org AND e.estado <> 'Baja'
  )
  SELECT n.empleados, t.id, t.desde, t.hasta, t.precio
    FROM n LEFT JOIN public.cobro_tramos t ON n.empleados <@ int4range(t.desde, t.hasta, '[]')
$$;

-- ── 10. Lo que ve el admin de la empresa en "Suscripción" ──
CREATE FUNCTION public.mi_cobro()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _org uuid := public.org_seleccionada();
  o record;
  t record;
  s record;
BEGIN
  IF _org IS NULL THEN
    RETURN NULL;
  END IF;
  -- Sólo el admin de esa organización (aunque esté bloqueada) o soporte
  IF NOT public.is_superadmin() AND NOT EXISTS (
       SELECT 1 FROM public.user_roles r WHERE r.user_id = auth.uid() AND r.organizacion_id = _org AND r.role = 'admin') THEN
    RAISE EXCEPTION 'Sólo el administrador de la empresa ve la suscripción' USING ERRCODE = '42501';
  END IF;
  SELECT x.id, x.nombre, x.estado, x.origen, x.prueba_hasta, x.pago_hasta INTO o FROM public.organizaciones x WHERE x.id = _org;
  SELECT * INTO t FROM public.tramo_de_organizacion(_org);
  SELECT x.estado, x.monto, x.proximo_cobro, x.payer_email, x.actualizada INTO s FROM public.suscripciones x WHERE x.organizacion_id = _org;
  RETURN jsonb_build_object(
    'organizacion', o.nombre,
    'estado', o.estado,
    'demo', o.origen = 'demo',
    'prueba_hasta', o.prueba_hasta,
    'pago_hasta', o.pago_hasta,
    'cobro', public.cobro_estado(o.estado, o.pago_hasta),
    'dias_gracia', public.cobro_dias_gracia(),
    'empleados', t.empleados,
    'tramo', CASE WHEN t.tramo_id IS NULL THEN NULL
                  ELSE jsonb_build_object('desde', t.desde, 'hasta', t.hasta, 'precio', t.precio) END,
    'suscripcion', CASE WHEN s IS NULL THEN NULL
                        ELSE jsonb_build_object('estado', s.estado, 'monto', s.monto, 'proximo_cobro', s.proximo_cobro,
                                                'payer_email', s.payer_email, 'actualizada', s.actualizada) END,
    'pagos', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fecha', p.fecha, 'monto', p.monto, 'estado', p.estado,
                                          'periodo_desde', p.periodo_desde, 'periodo_hasta', p.periodo_hasta,
                                          'factura_numero', p.factura_numero) ORDER BY p.fecha DESC)
        FROM (SELECT * FROM public.cobro_pagos WHERE organizacion_ref = _org ORDER BY fecha DESC LIMIT 24) p), '[]'::jsonb)
  );
END;
$$;

-- ── 11. Servidor: el débito quedó autorizado ──
-- En prueba: pasa a activa, paga hasta el fin de la prueba (el primer cobro de Mercado Pago es ese día),
-- así no pierde días gratis y, si el primer cobro falla, tiene la gracia. Suspendida o de baja: no cambia.
CREATE FUNCTION public.cobro_activar_por_suscripcion(_org uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  o record;
BEGIN
  SELECT x.estado, x.origen, x.prueba_hasta, x.pago_hasta INTO o FROM public.organizaciones x WHERE x.id = _org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe la organización' USING ERRCODE = 'P0002';
  END IF;
  IF o.origen = 'demo' THEN
    RAISE EXCEPTION 'Una demo no se contrata' USING ERRCODE = '22023';
  END IF;
  IF o.estado = 'prueba' THEN
    UPDATE public.organizaciones
       SET estado = 'activa', pago_hasta = greatest(now(), coalesce(prueba_hasta, now())), prueba_hasta = NULL
     WHERE id = _org
     RETURNING pago_hasta INTO o.pago_hasta;
  END IF;
  RETURN o.pago_hasta;
END;
$$;

-- ── 12. Servidor: registrar (o actualizar) un cobro ──
-- Un cobro que pasa a aprobado por primera vez extiende el servicio un mes: desde pago_hasta si todavía está
-- dentro de la gracia (así el período sigue alineado con el día de cobro), si no desde ahora.
-- Un mismo pago repetido no extiende dos veces. Una devolución no descuenta sola: la ve soporte.
CREATE FUNCTION public.cobro_registrar_pago(_org uuid, _mp_pago_id text, _monto numeric, _estado text, _fecha timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  o record;
  _antes text;
  _pago uuid;
  _desde timestamptz;
  _hasta timestamptz;
  _extendio boolean := false;
BEGIN
  IF _estado NOT IN ('aprobado', 'pendiente', 'rechazado', 'devuelto') THEN
    RAISE EXCEPTION 'Estado de pago desconocido' USING ERRCODE = '22023';
  END IF;
  IF _mp_pago_id IS NULL OR btrim(_mp_pago_id) = '' OR _monto IS NULL OR _monto < 0 THEN
    RAISE EXCEPTION 'Pago incompleto' USING ERRCODE = '22023';
  END IF;
  SELECT x.id, x.nombre, x.cuit, x.estado, x.pago_hasta INTO o FROM public.organizaciones x WHERE x.id = _org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe la organización' USING ERRCODE = 'P0002';
  END IF;

  SELECT p.estado, p.id INTO _antes, _pago FROM public.cobro_pagos p WHERE p.mp_pago_id = _mp_pago_id FOR UPDATE;
  IF FOUND AND _pago IS NOT NULL THEN
    IF (SELECT organizacion_ref FROM public.cobro_pagos WHERE id = _pago) IS DISTINCT FROM _org THEN
      RAISE EXCEPTION 'El pago es de otra organización' USING ERRCODE = '22023';
    END IF;
    -- Un pago aprobado sólo puede pasar a devuelto
    IF _antes = 'aprobado' AND _estado <> 'devuelto' THEN
      RETURN jsonb_build_object('pago', _pago, 'extendio', false, 'pago_hasta', o.pago_hasta, 'sin_cambios', true);
    END IF;
    UPDATE public.cobro_pagos SET estado = _estado, monto = _monto, actualizado = now() WHERE id = _pago;
  ELSE
    _antes := NULL;
    INSERT INTO public.cobro_pagos (organizacion_ref, empresa, cuit, mp_pago_id, monto, estado, fecha)
    VALUES (_org, o.nombre, o.cuit, _mp_pago_id, _monto, _estado, coalesce(_fecha, now()))
    RETURNING id INTO _pago;
  END IF;

  IF _estado = 'aprobado' AND _antes IS DISTINCT FROM 'aprobado' THEN
    _desde := CASE WHEN o.pago_hasta IS NOT NULL
                        AND o.pago_hasta + make_interval(days => public.cobro_dias_gracia()) > now()
                   THEN o.pago_hasta ELSE now() END;
    _hasta := _desde + interval '1 month';
    UPDATE public.cobro_pagos SET periodo_desde = _desde, periodo_hasta = _hasta WHERE id = _pago;
    -- Suspendida o de baja por soporte: el pago queda registrado, pero no la reactiva
    IF o.estado IN ('prueba', 'activa') THEN
      UPDATE public.organizaciones
         SET estado = 'activa', pago_hasta = _hasta, prueba_hasta = NULL
       WHERE id = _org;
      o.pago_hasta := _hasta;
      _extendio := true;
    END IF;
  END IF;
  RETURN jsonb_build_object('pago', _pago, 'extendio', _extendio, 'pago_hasta', o.pago_hasta, 'estado_org', o.estado);
END;
$$;

-- ── 13. Soporte: pagos para facturar ──
CREATE FUNCTION public.soporte_pagos(_desde date, _hasta date)
RETURNS TABLE(id uuid, organizacion_id uuid, empresa text, cuit text, mp_pago_id text, monto numeric, estado text,
              fecha timestamptz, periodo_desde timestamptz, periodo_hasta timestamptz, factura_numero text, facturada_el timestamptz)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Sólo soporte' USING ERRCODE = '42501';
  END IF;
  IF _desde IS NULL OR _hasta IS NULL OR _hasta < _desde OR _hasta - _desde > 400 THEN
    RAISE EXCEPTION 'Elegí un período de hasta 400 días' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p.id, p.organizacion_ref, p.empresa, p.cuit, p.mp_pago_id, p.monto, p.estado, p.fecha,
         p.periodo_desde, p.periodo_hasta, p.factura_numero, p.facturada_el
    FROM public.cobro_pagos p
   WHERE p.fecha >= _desde::timestamptz AND p.fecha < (_hasta + 1)::timestamptz
   ORDER BY p.fecha DESC
   LIMIT 5000;
END;
$$;

-- Marca (o desmarca, con número vacío) la factura de un pago aprobado
CREATE FUNCTION public.soporte_marcar_factura(_pago uuid, _numero text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _n text := nullif(btrim(coalesce(_numero, '')), '');
BEGIN
  IF NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Sólo soporte' USING ERRCODE = '42501';
  END IF;
  IF _n IS NOT NULL AND char_length(_n) > 40 THEN
    RAISE EXCEPTION 'El número de factura es demasiado largo' USING ERRCODE = '22023';
  END IF;
  UPDATE public.cobro_pagos
     SET factura_numero = _n, facturada_el = CASE WHEN _n IS NULL THEN NULL ELSE now() END, actualizado = now()
   WHERE id = _pago AND (estado = 'aprobado' OR _n IS NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sólo se factura un pago aprobado' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- ── 14. La lista de soporte suma el cobro ──
DROP FUNCTION public.soporte_organizaciones();
CREATE FUNCTION public.soporte_organizaciones()
RETURNS TABLE(id uuid, nombre text, estado text, origen text, prueba_hasta timestamptz, creada timestamptz, cuit text,
              contacto_nombre text, contacto_email text, suspendida_motivo text, habilitada boolean,
              empleados integer, usuarios integer, ultimo_ingreso timestamptz,
              pago_hasta timestamptz, cobro text, suscripcion text, monto numeric)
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
         o.suspendida_motivo, public.org_habilitada(o.id), coalesce(p.n, 0), coalesce(c.n, 0), c.ultimo,
         o.pago_hasta, public.cobro_estado(o.estado, o.pago_hasta), s.estado, s.monto
    FROM public.organizaciones o
    LEFT JOIN cuentas c ON c.org = o.id
    LEFT JOIN personal p ON p.org = o.id
    LEFT JOIN public.suscripciones s ON s.organizacion_id = o.id
   ORDER BY o.created_at DESC;
END;
$$;

-- ── 15. Activar a mano = paga por fuera de Mercado Pago, sin vencimiento ──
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
    IF EXISTS (SELECT 1 FROM public.suscripciones s WHERE s.organizacion_id = _org AND s.estado IN ('autorizada', 'pausada')) THEN
      RAISE EXCEPTION 'Tiene débito automático en Mercado Pago: no hace falta activarla a mano' USING ERRCODE = '22023';
    END IF;
    UPDATE public.organizaciones SET estado = 'activa', prueba_hasta = NULL, pago_hasta = NULL, suspendida_motivo = NULL WHERE id = _org;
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

-- ── 16. Permisos de las funciones ──
REVOKE EXECUTE ON FUNCTION public.cobro_dias_gracia() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cobro_estado(text, timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cobro_tramos_actualizado() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.suscripciones_no_borrar_activa() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mi_organizacion_estado() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.tramo_de_organizacion(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mi_cobro() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cobro_activar_por_suscripcion(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cobro_registrar_pago(uuid, text, numeric, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.soporte_pagos(date, date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.soporte_marcar_factura(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.soporte_organizaciones() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cobro_dias_gracia() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cobro_estado(text, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mi_organizacion_estado() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tramo_de_organizacion(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mi_cobro() TO authenticated;
GRANT EXECUTE ON FUNCTION public.cobro_activar_por_suscripcion(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cobro_registrar_pago(uuid, text, numeric, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.soporte_pagos(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.soporte_marcar_factura(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.soporte_organizaciones() TO authenticated;

-- ── 17. La revisión del catálogo conoce las tablas del cobro (son del servicio, no de una empresa) ──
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
                           'feriados_nacionales', 'plantilla_conceptos', 'altas_empresa',
                           'cobro_tramos', 'suscripciones', 'cobro_pagos', 'cobro_eventos')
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

NOTIFY pgrst, 'reload schema';
