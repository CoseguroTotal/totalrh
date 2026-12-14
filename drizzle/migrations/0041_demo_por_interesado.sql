-- Multiempresa, etapa 2, tanda 5: cada interesado de la demo tiene su propia organización,
-- con datos de ejemplo, y al vencer se borra entera.
-- Vuelta atrás: docs/multiempresa/vuelta_atras_e2_t5.sql

-- ── 1. De qué organización es cada cuenta de demo ──
-- El valor por defecto cubre las cuentas viejas, que viven en "Grupo Demo".
ALTER TABLE public.demo_cuentas
  ADD COLUMN organizacion_id uuid NOT NULL DEFAULT 'de000000-0000-4000-8000-000000000001'
    REFERENCES public.organizaciones(id) ON DELETE CASCADE;
CREATE INDEX demo_cuentas_organizacion_idx ON public.demo_cuentas (organizacion_id);

-- No se llama organizacion_id a propósito: borrar_organizacion vacía toda tabla que tenga esa columna,
-- y el contacto del interesado tiene que quedar aunque su demo se borre.
ALTER TABLE public.demo_leads
  ADD COLUMN org_demo uuid REFERENCES public.organizaciones(id) ON DELETE SET NULL;
CREATE INDEX demo_leads_org_demo_idx ON public.demo_leads (org_demo);

-- ── 2. El estado de la organización dice si es una demo ──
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

-- ── 3. Organización de un interesado: la crea, o le renueva el plazo si ya la tiene ──
CREATE FUNCTION public.preparar_demo(_lead uuid, _dias integer)
RETURNS TABLE(organizacion_id uuid, expira timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  l record;
  o record;
  _org uuid;
  _empresa text;
  _hasta timestamptz := now() + make_interval(days => _dias);
BEGIN
  IF _dias IS NULL OR _dias NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Días de demo fuera de rango' USING ERRCODE = '22023';
  END IF;
  -- El bloqueo evita dos organizaciones si el código se confirma dos veces a la vez
  SELECT d.id, d.nombre, d.email, d.empresa, d.org_demo INTO l FROM public.demo_leads d WHERE d.id = _lead FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe el interesado' USING ERRCODE = 'P0002';
  END IF;

  IF l.org_demo IS NOT NULL THEN
    SELECT x.id, x.estado INTO o FROM public.organizaciones x WHERE x.id = l.org_demo;
    IF FOUND THEN
      -- Soporte ya la pasó a cliente: no se le cambia la contraseña ni se le pone vencimiento
      IF o.estado <> 'prueba' THEN
        RAISE EXCEPTION 'La organización del interesado ya no es una demo' USING ERRCODE = 'DE001';
      END IF;
      UPDATE public.organizaciones SET prueba_hasta = _hasta WHERE id = o.id;
      RETURN QUERY SELECT o.id, _hasta;
      RETURN;
    END IF;
  END IF;

  _empresa := coalesce(nullif(trim(l.empresa), ''), 'Comercial del Plata');
  IF char_length(_empresa) < 2 THEN _empresa := 'Comercial del Plata'; END IF;
  _empresa := left(_empresa, 100);
  _org := public.crear_organizacion(_empresa || ' (demo)', NULL, 'demo', _dias, NULL, l.nombre, l.email);
  UPDATE public.organizaciones SET prueba_hasta = _hasta WHERE id = _org;
  UPDATE public.configuracion_grupo c SET nombre_grupo = _empresa WHERE c.organizacion_id = _org;
  UPDATE public.empresas e SET nombre = _empresa, razon_social = _empresa WHERE e.organizacion_id = _org;
  UPDATE public.demo_leads SET org_demo = _org WHERE id = _lead;
  RETURN QUERY SELECT _org, _hasta;
END;
$$;

-- ── 4. Datos de ejemplo ──
-- Todo es ficticio: los DNI arrancan en 99.900.001 y el CUIT de la empresa es 30-00000000-7.
-- Las fechas salen del día en que se cargan, para que la demo siempre se vea al día.
-- Devuelve false si la organización ya tiene legajos (no se carga dos veces).
CREATE FUNCTION public.sembrar_datos_ejemplo(_org uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _tz constant text := 'America/Argentina/Buenos_Aires';
  _hoy date := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  _lun date := date_trunc('week', (now() AT TIME ZONE 'America/Argentina/Buenos_Aires'))::date;
  _claims text := current_setting('request.jwt.claims', true);
  _o record;
  _empresa uuid; _central uuid; _norte uuid;
  _admin uuid; _rrhh uuid; _gerente uuid; _contador uuid; _empleado uuid; _terminal uuid;
  _nom text; _ape text;
  _pub uuid; _ev uuid; _enc uuid; _preg uuid; _grupo uuid; _conv uuid; _vac uuid;
  _ev_dia date; _cap_dia date;
  _periodo date := (date_trunc('month', (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')) - interval '1 month')::date;
  e record; _liq uuid; _rem numeric; _base numeric; _ant numeric; _hs numeric; _ext numeric; _pres numeric; _ded numeric; _anios int;
BEGIN
  SELECT id, nombre, contacto_nombre INTO _o FROM public.organizaciones WHERE id = _org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe la organización' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.empleados WHERE organizacion_id = _org) THEN
    RETURN false;
  END IF;

  SELECT min(user_id::text) FILTER (WHERE role = 'admin')::uuid, min(user_id::text) FILTER (WHERE role = 'rrhh')::uuid,
         min(user_id::text) FILTER (WHERE role = 'gerente')::uuid, min(user_id::text) FILTER (WHERE role = 'contador')::uuid,
         min(user_id::text) FILTER (WHERE role = 'empleado')::uuid, min(user_id::text) FILTER (WHERE role = 'registro_asistencia')::uuid
    INTO _admin, _rrhh, _gerente, _contador, _empleado, _terminal
    FROM public.user_roles WHERE organizacion_id = _org;
  IF _admin IS NULL OR _rrhh IS NULL OR _gerente IS NULL OR _empleado IS NULL THEN
    RAISE EXCEPTION 'Faltan las cuentas de la organización: se crean antes que los datos de ejemplo' USING ERRCODE = '22023';
  END IF;

  -- Sin sesión: los disparadores respetan el método de fichado y los estados que van acá
  PERFORM set_config('request.jwt.claims', '', true);

  -- Empresa y sucursales
  SELECT id INTO _empresa FROM public.empresas WHERE organizacion_id = _org ORDER BY created_at LIMIT 1;
  UPDATE public.empresas SET cuit = coalesce(cuit, '30-00000000-7'), domicilio_fiscal = 'Av. Corrientes 1234', localidad = 'CABA',
         provincia = 'Buenos Aires', cp = 'C1043', telefono = '011 5555-0100', actividad_principal = 'Comercio minorista',
         convenio_colectivo = '130/75', fecha_inicio_actividades = '2012-03-01'
   WHERE id = _empresa AND organizacion_id = _org;
  SELECT id INTO _central FROM public.sucursales WHERE organizacion_id = _org AND empresa_id = _empresa ORDER BY created_at LIMIT 1;
  UPDATE public.sucursales SET nombre = 'Casa Central', direccion = 'Av. Corrientes 1234, CABA', latitud = -34.60398, longitud = -58.38492
   WHERE id = _central AND organizacion_id = _org;
  INSERT INTO public.sucursales (organizacion_id, empresa_id, nombre, direccion, latitud, longitud)
  VALUES (_org, _empresa, 'Sucursal Norte', 'Av. Maipú 500, Vicente López', -34.52655, -58.47358) RETURNING id INTO _norte;

  INSERT INTO public.turnos (organizacion_id, nombre, hora_entrada, hora_salida, tolerancia_minutos) VALUES
    (_org, 'Mañana', '08:00', '16:00', 10), (_org, 'Tarde', '14:00', '22:00', 10), (_org, 'Jornada completa', '09:00', '18:00', 15);

  -- Doce legajos. Cinco están unidos a las cuentas, para que Autogestión y el Muro no estén vacíos.
  _nom := coalesce(nullif(split_part(trim(_o.contacto_nombre), ' ', 1), ''), 'Andrea');
  _ape := coalesce(nullif(trim(substr(trim(_o.contacto_nombre), char_length(split_part(trim(_o.contacto_nombre), ' ', 1)) + 1)), ''), 'Demo');
  INSERT INTO public.empleados (organizacion_id, legajo, nombre, apellido, dni, cuil, puesto, categoria, cct, empresa_id, sucursal_id,
                                fecha_ingreso, fecha_nacimiento, sueldo_basico, estado, email, telefono, domicilio_localidad, domicilio_provincia, user_id)
  SELECT _org, d.legajo, d.nombre, d.apellido, d.dni, d.cuil, d.puesto, d.categoria, d.cct, _empresa,
         CASE WHEN d.norte THEN _norte ELSE _central END, d.ingreso, d.nacimiento, d.basico, d.estado::public.estado_empleado,
         coalesce((SELECT u.email FROM auth.users u WHERE u.id = d.cuenta), 'legajo' || d.legajo || '@example.com'),
         '011 5555-0' || (100 + d.legajo::int), CASE WHEN d.norte THEN 'Vicente López' ELSE 'CABA' END, 'Buenos Aires', d.cuenta
    FROM (VALUES
      ('0001', _nom, _ape, '99900001', '20-99900001-1', 'Administración general', 'Fuera de convenio', 'fuera de convenio', false, (_hoy - interval '12 years 40 days')::date, (_hoy - interval '44 years 100 days')::date, 1850000, 'Activo', _admin),
      ('0002', 'Valeria', 'Ortiz', '99900002', '27-99900002-4', 'Gerente de RRHH', 'Fuera de convenio', 'fuera de convenio', false, (_hoy - interval '11 years 20 days')::date, (_hoy - interval '42 years 60 days')::date, 1650000, 'Activo', _rrhh),
      ('0003', 'Sofía', 'Medina', '99900004', '27-99900004-0', 'Encargada de sucursal', 'Administrativo C', '130/75', true, (_hoy - interval '9 years 70 days')::date, (_hoy - interval '34 years 1 day')::date, 1040000, 'Activo', _gerente),
      ('0004', 'Carla', 'Suárez', '99900005', '27-99900005-9', 'Analista contable', 'Administrativo B', '130/75', false, (_hoy - interval '4 years 15 days')::date, (_hoy - interval '35 years 200 days')::date, 870000, 'Activo', _contador),
      ('0005', 'Tomás', 'Herrera', '99900003', '20-99900003-8', 'Vendedor', 'Vendedor B', '130/75', false, (_hoy - interval '5 years 90 days')::date, (_hoy - interval '28 years 150 days')::date, 815000, 'Activo', _empleado),
      ('0006', 'Martín', 'Gómez', '99900006', '20-99900006-2', 'Vendedor', 'Vendedor B', '130/75', true, (_hoy - interval '5 years 130 days')::date, (_hoy - interval '42 years 30 days')::date, 780000, 'Activo', NULL::uuid),
      ('0007', 'Diego', 'Ramírez', '99900007', '20-99900007-0', 'Supervisor de depósito', 'Maestranza A', '130/75', false, (_hoy - interval '10 years' + interval '5 days')::date, (_hoy - interval '46 years 80 days')::date, 980000, 'Activo', NULL),
      ('0008', 'Julieta', 'Romero', '99900008', '27-99900008-3', 'Administrativa', 'Administrativo B', '130/75', false, (_hoy - interval '7 years 50 days')::date, (_hoy - interval '35 years 300 days')::date, 830000, 'Activo', NULL),
      ('0009', 'Federico', 'Castro', '99900009', '20-99900009-7', 'Encargado de depósito', 'Maestranza C', '130/75', true, (_hoy - interval '10 years 60 days')::date, (_hoy - interval '38 years' + interval '3 days')::date, 905000, 'Activo', NULL),
      ('0010', 'Agustina', 'Molina', '99900010', '27-99900010-5', 'Cajera', 'Cajero A', '130/75', false, _lun - 21, (_hoy - interval '26 years 20 days')::date, 745000, 'Activo', NULL),
      ('0011', 'Pablo', 'Domínguez', '99900011', '20-99900011-9', 'Vendedor', 'Vendedor B', '130/75', true, (_hoy - interval '8 years 10 days')::date, (_hoy - interval '33 years 75 days')::date, 815000, 'Licencia', NULL),
      ('0012', 'Camila', 'Sosa', '99900012', '27-99900012-1', 'Atención al cliente', 'Administrativo A', '130/75', true, (_hoy - interval '6 years 90 days')::date, (_hoy - interval '30 years 240 days')::date, 790000, 'Activo', NULL)
    ) AS d(legajo, nombre, apellido, dni, cuil, puesto, categoria, cct, norte, ingreso, nacimiento, basico, estado, cuenta);

  INSERT INTO public.eventos_legajo (organizacion_id, empleado_id, fecha, tipo, titulo, descripcion)
  SELECT _org, id, fecha_ingreso, 'ingreso', 'Ingreso a la empresa', 'Alta registrada en el sistema.' FROM public.empleados WHERE organizacion_id = _org;
  INSERT INTO public.eventos_legajo (organizacion_id, empleado_id, fecha, tipo, titulo, descripcion)
  SELECT _org, id, _hoy - 400, 'promocion', 'Pasa a encargada de sucursal', 'Toma a cargo Sucursal Norte.' FROM public.empleados WHERE organizacion_id = _org AND legajo = '0003';

  -- Horarios: de lunes a viernes, y los sábados a la mañana el equipo de ventas
  INSERT INTO public.asignaciones_turno (organizacion_id, empleado_id, dia_semana, hora_entrada, hora_salida, vigente_desde)
  SELECT _org, x.id, d.dia,
         (CASE WHEN d.dia = 6 THEN '09:00' WHEN x.legajo IN ('0007', '0009') THEN '08:00' WHEN x.legajo IN ('0010', '0012') THEN '13:00' ELSE '09:00' END)::time,
         (CASE WHEN d.dia = 6 THEN '13:00' WHEN x.legajo IN ('0007', '0009') THEN '16:00' WHEN x.legajo IN ('0010', '0012') THEN '21:00' ELSE '18:00' END)::time,
         least(x.fecha_ingreso, _hoy - 90)
    FROM public.empleados x CROSS JOIN generate_series(1, 6) AS d(dia)
   WHERE x.organizacion_id = _org AND (d.dia < 6 OR x.legajo IN ('0005', '0006', '0011'));

  -- Vacaciones en todos los estados, para ver el calendario completo
  INSERT INTO public.solicitudes_vacaciones (organizacion_id, empleado_id, fecha_desde, fecha_hasta, dias_solicitados, dias_correspondientes,
                                             periodo_anual, estado, aprobado_por, observaciones, created_at)
  SELECT _org, x.id, _lun + v.desde, _lun + v.desde + v.dias - 1, v.dias, v.corresponden, to_char(_hoy, 'YYYY'), v.estado::public.estado_vacacion,
         CASE WHEN v.estado = 'aprobada' THEN _rrhh END, v.obs, now() - make_interval(days => v.pedida)
    FROM (VALUES ('0008', -28, 14, 21, 'aprobada', NULL, 60), ('0006', 14, 14, 21, 'aprobada', NULL, 20),
                 ('0012', 21, 14, 21, 'preaprobada', 'Falta confirmar quién cubre la tarde.', 9), ('0007', 42, 21, 28, 'en_revision', NULL, 5),
                 ('0005', 35, 14, 21, 'pendiente', NULL, 2), ('0009', 49, 14, 28, 'pendiente', NULL, 1))
         AS v(legajo, desde, dias, corresponden, estado, obs, pedida)
    JOIN public.empleados x ON x.organizacion_id = _org AND x.legajo = v.legajo;

  INSERT INTO public.solicitudes_permiso (organizacion_id, empleado_id, fecha_solicitud, motivo, motivo_detalle, fecha_desde, fecha_hasta, estado,
                                          aprobado_por, aprobado_at, aprobado_nombre, aprobado_cargo, created_at)
  SELECT _org, x.id, now() - interval '6 days', 'Trámites Personales', 'Renovación del DNI', _hoy - 3, _hoy - 3, 'aprobada'::public.estado_solicitud, _rrhh, now() - interval '5 days',
         'Valeria Ortiz', 'Gerente de RRHH', now() - interval '6 days' FROM public.empleados x WHERE x.organizacion_id = _org AND x.legajo = '0005'
  UNION ALL
  SELECT _org, x.id, now() - interval '1 day', 'Mudanza', NULL, _lun + 9, _lun + 9, 'pendiente', NULL, NULL, NULL, NULL, now() - interval '1 day'
    FROM public.empleados x WHERE x.organizacion_id = _org AND x.legajo = '0012';

  -- Fichadas de los últimos 35 días según el horario de cada uno: casi siempre puntuales, con
  -- tardanzas, ausencias y alguna hora extra. El sorteo sale de legajo y fecha (no del azar).
  WITH dias AS (
    SELECT x.id, x.legajo, x.sucursal_id, f.fecha, a.hora_entrada, a.hora_salida, f.fecha = _hoy AS hoy,
           (hashtextextended(x.legajo || f.fecha::text, 7) & 1023)::int % 100 AS s,
           (hashtextextended(x.legajo || f.fecha::text, 11) & 1023)::int AS m
      FROM public.empleados x
      CROSS JOIN LATERAL (SELECT g::date AS fecha FROM generate_series(greatest(_hoy - 35, x.fecha_ingreso), _hoy, interval '1 day') g) f
      JOIN public.asignaciones_turno a ON a.organizacion_id = _org AND a.empleado_id = x.id AND a.dia_semana = extract(dow FROM f.fecha)
     WHERE x.organizacion_id = _org
       AND NOT EXISTS (SELECT 1 FROM public.feriados h WHERE h.organizacion_id = _org AND h.fecha = f.fecha)
       AND NOT EXISTS (SELECT 1 FROM public.solicitudes_vacaciones v WHERE v.organizacion_id = _org AND v.empleado_id = x.id AND v.estado = 'aprobada' AND f.fecha BETWEEN v.fecha_desde AND v.fecha_hasta)
       AND NOT EXISTS (SELECT 1 FROM public.solicitudes_permiso p WHERE p.organizacion_id = _org AND p.empleado_id = x.id AND p.estado = 'aprobada' AND f.fecha BETWEEN p.fecha_desde AND p.fecha_hasta)
       AND NOT (x.estado = 'Licencia' AND f.fecha >= _hoy - 8)
       -- La cuenta de empleado no ficha hoy: así se puede probar el fichado
       AND NOT (x.user_id IS NOT DISTINCT FROM _empleado AND f.fecha = _hoy)
  ), ausentes AS (
    INSERT INTO public.novedades_asistencia (organizacion_id, empleado_id, fecha, tipo, descripcion)
    SELECT _org, id, fecha, CASE WHEN s < 2 THEN 'ausencia' ELSE 'justificado' END, CASE WHEN s < 2 THEN 'No avisó.' ELSE 'Presentó certificado médico.' END
      FROM dias WHERE s < 4 AND NOT hoy
  ), marcas AS (
    SELECT d.*,
           (d.fecha + d.hora_entrada) AT TIME ZONE _tz + make_interval(mins => CASE WHEN d.s BETWEEN 4 AND 12 THEN 20 + d.m % 30 ELSE d.m % 14 - 7 END) AS entra,
           (d.fecha + d.hora_salida) AT TIME ZONE _tz + make_interval(mins => CASE WHEN d.s >= 92 THEN 60 + d.m % 60 ELSE d.m % 12 END) AS sale,
           (ARRAY['qr', 'qr', 'facial', 'geo'])[1 + d.m % 4] AS forma
      FROM dias d WHERE d.s >= 4 OR d.hoy
  )
  INSERT INTO public.fichadas (organizacion_id, empleado_id, fecha, hora_entrada, hora_salida, estado, metodo, metodo_salida, terminal_user_id,
                               latitud, longitud, precision_m, distancia_m, created_at)
  SELECT _org, m.id, m.fecha, m.entra, CASE WHEN m.sale <= now() THEN m.sale END, 'presente', m.forma, CASE WHEN m.sale <= now() THEN m.forma END,
         CASE WHEN m.forma = 'qr' THEN _terminal END,
         CASE WHEN m.forma = 'geo' THEN c.latitud + 0.0003 END, CASE WHEN m.forma = 'geo' THEN c.longitud END,
         CASE WHEN m.forma = 'geo' THEN 12 END, CASE WHEN m.forma = 'geo' THEN 33 END, m.entra
    FROM marcas m JOIN public.sucursales c ON c.organizacion_id = _org AND c.id = m.sucursal_id
   WHERE m.entra <= now();

  INSERT INTO public.novedades_asistencia (organizacion_id, empleado_id, fecha, tipo, descripcion)
  SELECT _org, id, _hoy - 8, 'licencia', 'Licencia médica por 15 días, con certificado.' FROM public.empleados WHERE organizacion_id = _org AND legajo = '0011';

  -- Liquidación confirmada del mes anterior, con las mismas cuentas que hace la pantalla de Liquidación
  FOR e IN SELECT * FROM public.empleados x WHERE x.organizacion_id = _org AND x.fecha_ingreso <= _periodo ORDER BY x.legajo LOOP
    _base := e.sueldo_basico;
    _anios := extract(year FROM age(_periodo + interval '1 month' - interval '1 day', e.fecha_ingreso))::int;
    _hs := CASE WHEN e.legajo IN ('0005', '0007', '0009') THEN 6 WHEN e.legajo = '0003' THEN 4 ELSE 0 END;
    _ant := round(_base * 0.01 * _anios, 2);
    _ext := round(_base / 200 * 1.5 * _hs, 2);
    _pres := round((_base + _ant + _ext) * 0.0833, 2);
    _rem := _base + _ant + _ext + _pres;
    INSERT INTO public.liquidaciones (organizacion_id, empleado_id, periodo, sueldo_basico, total_remunerativo, total_no_remunerativo, total_deducciones, neto, estado)
    VALUES (_org, e.id, to_char(_periodo, 'YYYY-MM'), _base, _rem, 0, 0, _rem, 'confirmada') RETURNING id INTO _liq;
    INSERT INTO public.liquidacion_lineas (organizacion_id, liquidacion_id, concepto_id, descripcion, cantidad, base, monto, tipo, es_haber)
    SELECT _org, _liq, c.id, c.nombre, v.cantidad, round(v.base, 2), v.monto, c.tipo, c.tipo <> 'deduccion'
      FROM (VALUES ('110', _anios::numeric, _base, _ant), ('130', _hs, _base / 200, _ext), ('120', 1, _base + _ant + _ext, _pres),
                   ('200', 1, _rem, round(_rem * 0.11, 2)), ('210', 1, _rem, round(_rem * 0.03, 2)),
                   ('220', 1, _rem, round(_rem * 0.03, 2)), ('230', 1, _rem, round(_rem * 0.02, 2))) AS v(codigo, cantidad, base, monto)
      JOIN public.conceptos_liquidacion c ON c.organizacion_id = _org AND c.codigo = v.codigo
     WHERE v.monto > 0;
    SELECT coalesce(sum(l.monto), 0) INTO _ded FROM public.liquidacion_lineas l WHERE l.organizacion_id = _org AND l.liquidacion_id = _liq AND NOT l.es_haber;
    UPDATE public.liquidaciones SET total_deducciones = _ded, neto = _rem - _ded WHERE id = _liq AND organizacion_id = _org;
  END LOOP;

  -- Búsqueda de personal
  INSERT INTO public.vacantes (organizacion_id, empresa_id, titulo, descripcion, requisitos, fecha_publicacion, created_by)
  VALUES (_org, _empresa, 'Vendedor/a para Sucursal Norte', 'Atención al cliente y ventas en el salón.', 'Secundario completo. Experiencia mínima de 1 año.', _hoy - 10, _rrhh)
  RETURNING id INTO _vac;
  INSERT INTO public.candidatos (organizacion_id, vacante_id, nombre, email, telefono, estado, notas) VALUES
    (_org, _vac, 'Lucía Paz', 'lucia.paz@example.com', '011 5555-0201', 'postulado', NULL),
    (_org, _vac, 'Nicolás Ruiz', 'nicolas.ruiz@example.com', '011 5555-0202', 'entrevista', 'Entrevista con Sofía el jueves.'),
    (_org, _vac, 'Elena Vidal', 'elena.vidal@example.com', '011 5555-0203', 'oferta', 'Muy buenas referencias.');

  INSERT INTO public.memorandums (organizacion_id, empresa_id, titulo, contenido, destinatario_empleado_id, destinatario_nombre, fecha, estado,
                                  created_by, emitido_por, emisor_nombre, emisor_cargo, emisor_sector)
  SELECT _org, _empresa, 'Cambio de uniforme', 'A partir del próximo mes se usa el uniforme nuevo en el salón. Podés retirarlo en el depósito de lunes a viernes, de 9 a 16 h.',
         x.id, 'Herrera, Tomás', _hoy - 1, 'enviado', _rrhh, _rrhh, 'Valeria Ortiz', 'Gerente de RRHH', 'Recursos Humanos'
    FROM public.empleados x WHERE x.organizacion_id = _org AND x.legajo = '0005';

  INSERT INTO public.tareas (organizacion_id, titulo, descripcion, estado, prioridad, vence, asignada_a, creada_por, completada_at) VALUES
    (_org, 'Revisar las solicitudes de vacaciones', 'Hay pedidos que se superponen en Sucursal Norte.', 'pendiente', 'alta', _hoy + 2, _rrhh, _admin, NULL),
    (_org, 'Armar la vidriera de temporada', 'Mandá una foto cuando esté lista.', 'en_curso', 'media', _hoy + 4, _empleado, _gerente, NULL),
    (_org, 'Cargar el pedido de mercadería', 'Pedido semanal de Sucursal Norte.', 'pendiente', 'media', _hoy + 1, _gerente, _gerente, NULL),
    (_org, 'Controlar las horas extra del mes', '', 'hecha', 'alta', _hoy - 2, _rrhh, _rrhh, now() - interval '2 days');

  -- Desde acá publica RRHH: el Muro sólo deja fijar y mandar comunicados a quien modera
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _rrhh, 'role', 'authenticated')::text, true);

  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, fijada, requiere_confirmacion, created_at)
  VALUES (_org, _rrhh, 'comunicado', E'📢 Nuevo horario de atención\nDesde el ' || to_char(_lun + 7, 'DD/MM') || ' las dos sucursales abren de 9 a 21 h. Revisá tu horario en Autogestión y confirmá que leíste este comunicado. ¡Gracias!', true, true, now() - interval '2 days')
  RETURNING id INTO _pub;
  INSERT INTO public.muro_lecturas (organizacion_id, publicacion_id, user_id, visto_at, confirmado_at)
  VALUES (_org, _pub, _gerente, now() - interval '1 day', now() - interval '1 day');
  INSERT INTO public.muro_reacciones (organizacion_id, publicacion_id, user_id, tipo) VALUES (_org, _pub, _gerente, 'me_gusta');

  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, created_at)
  VALUES (_org, _rrhh, 'bienvenida', 'Demos la bienvenida a Agustina Molina, que se suma como cajera en Casa Central 👋 ¡Bienvenida al equipo!', now() - interval '20 days')
  RETURNING id INTO _pub;
  INSERT INTO public.muro_comentarios (organizacion_id, publicacion_id, autor_id, contenido, created_at) VALUES (_org, _pub, _empleado, '¡Bienvenida, Agus!', now() - interval '19 days');
  INSERT INTO public.muro_reacciones (organizacion_id, publicacion_id, user_id, tipo) VALUES (_org, _pub, _empleado, 'me_encanta'), (_org, _pub, _gerente, 'aplauso');

  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, mencion_user_id, created_at)
  VALUES (_org, _rrhh, 'cumpleanios', '¡Feliz cumpleaños, Sofía! 🎂 Que tengas un día hermoso. Un abrazo de todo el equipo.', _gerente, now() - interval '1 day')
  RETURNING id INTO _pub;
  INSERT INTO public.muro_comentarios (organizacion_id, publicacion_id, autor_id, contenido, created_at) VALUES (_org, _pub, _empleado, '¡Feliz cumple, Sofi! 🎉', now() - interval '20 hours');
  INSERT INTO public.muro_reacciones (organizacion_id, publicacion_id, user_id, tipo) VALUES (_org, _pub, _empleado, 'celebro'), (_org, _pub, _admin, 'me_encanta');

  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, created_at)
  VALUES (_org, _gerente, 'post', '¡Terminamos el inventario de Sucursal Norte! 📦 Gracias a todos los que se quedaron a dar una mano 💪', now() - interval '5 days')
  RETURNING id INTO _pub;
  INSERT INTO public.muro_comentarios (organizacion_id, publicacion_id, autor_id, contenido, created_at) VALUES (_org, _pub, _rrhh, '¡Excelente trabajo, equipo! 👏', now() - interval '4 days');
  INSERT INTO public.muro_reacciones (organizacion_id, publicacion_id, user_id, tipo) VALUES (_org, _pub, _rrhh, 'aplauso'), (_org, _pub, _empleado, 'me_gusta');

  -- Eventos, en días hábiles
  SELECT min(g::date) FILTER (WHERE g::date >= _hoy + 3), min(g::date) FILTER (WHERE g::date >= _hoy + 14 AND extract(dow FROM g) >= 4)
    INTO _cap_dia, _ev_dia
    FROM generate_series(_hoy, _hoy + 45, interval '1 day') g
   WHERE extract(dow FROM g) BETWEEN 1 AND 5 AND to_char(g, 'MM-DD') NOT IN ('12-24', '12-31')
     AND NOT EXISTS (SELECT 1 FROM public.feriados h WHERE h.organizacion_id = _org AND h.fecha = g::date);
  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, created_at)
  VALUES (_org, _rrhh, 'evento', E'Brindis del equipo 🥂\n' || to_char(_ev_dia, 'DD/MM') || ' · 19:30 h · Terraza de Casa Central', now() - interval '3 days') RETURNING id INTO _pub;
  INSERT INTO public.eventos (organizacion_id, titulo, descripcion, tipo, inicio, fin, lugar, pide_asistencia, creado_por, publicacion_id)
  VALUES (_org, 'Brindis del equipo 🥂', 'Nos juntamos las dos sucursales. Confirmá si venís así calculamos la comida.', 'celebracion',
          (_ev_dia + time '19:30') AT TIME ZONE _tz, (_ev_dia + time '22:30') AT TIME ZONE _tz, 'Terraza de Casa Central', true, _rrhh, _pub) RETURNING id INTO _ev;
  INSERT INTO public.evento_asistencias (organizacion_id, evento_id, user_id, respuesta) VALUES (_org, _ev, _rrhh, 'voy'), (_org, _ev, _gerente, 'voy'), (_org, _ev, _contador, 'quizas');
  INSERT INTO public.eventos (organizacion_id, titulo, descripcion, tipo, inicio, fin, lugar, pide_asistencia, creado_por)
  VALUES (_org, 'Capacitación: atención al cliente', 'Taller práctico de 2 horas sobre atención en el salón y manejo de reclamos.', 'capacitacion',
          (_cap_dia + time '10:00') AT TIME ZONE _tz, (_cap_dia + time '12:00') AT TIME ZONE _tz, 'Casa Central · Sala de reuniones', true, _rrhh);

  -- Encuesta abierta, con dos respuestas (la cuenta de empleado todavía no votó)
  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, created_at)
  VALUES (_org, _rrhh, 'encuesta', E'¿Qué comida preferís para el brindis?\nVotá así encargamos la comida. ¡Gracias!', now() - interval '3 hours') RETURNING id INTO _pub;
  INSERT INTO public.encuestas (organizacion_id, titulo, descripcion, anonima, mostrar_resultados, estado, cierra_at, creada_por, publicada_at, publicacion_id)
  VALUES (_org, '¿Qué comida preferís para el brindis?', 'Votá así encargamos la comida. ¡Gracias!', true, 'al_responder', 'publicada',
          (_ev_dia - 3 + time '18:00') AT TIME ZONE _tz, _rrhh, now() - interval '3 hours', _pub) RETURNING id INTO _enc;
  INSERT INTO public.encuesta_preguntas (organizacion_id, encuesta_id, orden, texto, tipo, opciones)
  VALUES (_org, _enc, 0, 'Elegí una opción', 'unica', '["Pizza 🍕", "Asado 🍖", "Picada y ensaladas 🥗"]') RETURNING id INTO _preg;
  INSERT INTO public.encuesta_participaciones (organizacion_id, encuesta_id, user_id) VALUES (_org, _enc, _rrhh), (_org, _enc, _gerente);
  INSERT INTO public.encuesta_respuestas (organizacion_id, encuesta_id, pregunta_id, envio_id, opciones)
  VALUES (_org, _enc, _preg, gen_random_uuid(), ARRAY[0]), (_org, _enc, _preg, gen_random_uuid(), ARRAY[1]);

  -- Grupo y chat
  INSERT INTO public.grupos (organizacion_id, nombre, descripcion, tipo, color, creado_por)
  VALUES (_org, 'Sucursal Norte', 'Novedades y organización del equipo de Vicente López.', 'abierto', '#26A69A', _gerente) RETURNING id INTO _grupo;
  INSERT INTO public.grupo_miembros (organizacion_id, grupo_id, user_id) VALUES (_org, _grupo, _rrhh), (_org, _grupo, _empleado) ON CONFLICT DO NOTHING;
  INSERT INTO public.muro_publicaciones (organizacion_id, autor_id, tipo, contenido, grupo_id, created_at)
  VALUES (_org, _gerente, 'post', 'El sábado llega mercadería a primera hora. ¿Quién puede venir a las 8:30?', _grupo, now() - interval '1 day');

  INSERT INTO public.chat_conversaciones (organizacion_id, tipo, nombre, creada_por) VALUES (_org, 'grupo', 'Equipo de ventas', _gerente) RETURNING id INTO _conv;
  INSERT INTO public.chat_participantes (organizacion_id, conversacion_id, user_id, ultimo_leido_at)
  VALUES (_org, _conv, _gerente, now() - interval '2 days'), (_org, _conv, _empleado, now() - interval '2 days'), (_org, _conv, _rrhh, now() - interval '2 days');
  INSERT INTO public.chat_mensajes (organizacion_id, conversacion_id, autor_id, contenido, created_at) VALUES
    (_org, _conv, _gerente, 'Buen día, equipo. Hoy a las 15 h llega el camión con la mercadería.', now() - interval '3 hours'),
    (_org, _conv, _empleado, '¡Perfecto! Lo recibo yo.', now() - interval '170 minutes'),
    (_org, _conv, _gerente, 'Gracias 🙌 Dejé la planilla de control en la caja.', now() - interval '160 minutes');

  PERFORM set_config('request.jwt.claims', coalesce(_claims, ''), true);
  RETURN true;
END;
$$;

-- ── 5. Archivos de una organización: la función programada los borra con la API de Storage ──
CREATE FUNCTION public.archivos_organizacion(_org uuid)
RETURNS TABLE(bucket text, archivo text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT o.bucket_id, o.name FROM storage.objects o WHERE split_part(o.name, '/', 1) = _org::text ORDER BY o.bucket_id, o.name LIMIT 500
$$;

-- Sólo las usan las funciones de la demo, con la clave de servicio
REVOKE EXECUTE ON FUNCTION public.preparar_demo(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sembrar_datos_ejemplo(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.archivos_organizacion(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preparar_demo(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.sembrar_datos_ejemplo(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.archivos_organizacion(uuid) TO service_role;

-- Las edge functions ven las columnas y funciones nuevas sin esperar
NOTIFY pgrst, 'reload schema';
