-- Multiempresa, tanda 8: "Organización de Prueba B", sólo para probar el aislamiento.
-- 3 cuentas (admin, rrhh, empleado) SIN contraseña: no se puede entrar con ellas hasta que alguien
-- se la ponga desde el panel de usuarios. Datos mínimos en cada módulo.
-- Lo que crea un usuario se carga simulando su sesión, así pasa por las mismas reglas y triggers que la app.
-- Ids fijos con prefijo b0000000. Para borrarla: docs/multiempresa/borrar_org_prueba_b.sql

DO $crear$
DECLARE
  b       constant uuid := 'b0000000-0000-4000-8000-000000000001';
  u_admin constant uuid := 'b0000000-0000-4000-8000-0000000000a1';
  u_rrhh  constant uuid := 'b0000000-0000-4000-8000-0000000000a2';
  u_emp   constant uuid := 'b0000000-0000-4000-8000-0000000000a3';
  empresa constant uuid := 'b0000000-0000-4000-8000-0000000000e1';
  suc     constant uuid := 'b0000000-0000-4000-8000-0000000000c1';
  e_admin constant uuid := 'b0000000-0000-4000-8000-0000000000d1';
  e_rrhh  constant uuid := 'b0000000-0000-4000-8000-0000000000d2';
  e_emp   constant uuid := 'b0000000-0000-4000-8000-0000000000d3';
  pub uuid; conv uuid; u record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.organizaciones WHERE id = b) THEN
    RAISE EXCEPTION 'La Organización de Prueba B ya existe';
  END IF;

  INSERT INTO public.organizaciones (id, nombre, slug, estado, plan)
  VALUES (b, 'Organización de Prueba B', 'prueba-b', 'prueba', 'demo');

  -- Cuentas sin contraseña (encrypted_password NULL)
  FOR u IN SELECT * FROM (VALUES
      (u_admin, 'admin.b@prueba-b.invalid', 'Ana', 'Benítez', 'admin'),
      (u_rrhh,  'rrhh.b@prueba-b.invalid',  'Bruno', 'Bianchi', 'rrhh'),
      (u_emp,   'empleado.b@prueba-b.invalid', 'Belén', 'Bravo', 'empleado')) AS t(id, email, nombre, apellido, rol)
  LOOP
    INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, confirmation_token, recovery_token,
                            email_change_token_new, email_change, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, now(), '', '', '', '',
            '{"provider":"email","providers":["email"]}', json_build_object('nombre', u.nombre, 'apellido', u.apellido, 'prueba_b', true),
            now(), now());
    INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at)
    VALUES (gen_random_uuid(), u.id, u.id::text, 'email',
            json_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now());
    INSERT INTO public.user_roles (organizacion_id, user_id, role) VALUES (b, u.id, u.rol::public.app_role);
  END LOOP;

  INSERT INTO public.configuracion_grupo (organizacion_id, nombre_grupo, registro_abierto, registro_codigo)
  VALUES (b, 'Organización de Prueba B', false, public.nuevo_codigo_registro());

  INSERT INTO public.empresas (id, organizacion_id, nombre) VALUES (empresa, b, 'Empresa B S.A.');
  INSERT INTO public.sucursales (id, organizacion_id, empresa_id, nombre) VALUES (suc, b, empresa, 'Sucursal B Centro');

  -- Cumpleaños de la empleada en 3 días: si las celebraciones filtraran, se vería en la Demo
  INSERT INTO public.empleados (id, organizacion_id, legajo, nombre, apellido, dni, cuil, puesto, empresa_id, sucursal_id,
                                fecha_ingreso, fecha_nacimiento, email, user_id)
  VALUES
    (e_admin, b, 'B-001', 'Ana', 'Benítez', '90000001', '27-90000001-4', 'Directora', empresa, suc, '2022-03-01', '1985-05-10', 'admin.b@prueba-b.invalid', u_admin),
    (e_rrhh,  b, 'B-002', 'Bruno', 'Bianchi', '90000002', '20-90000002-3', 'Analista de RRHH', empresa, suc, '2023-07-15', '1990-09-20', 'rrhh.b@prueba-b.invalid', u_rrhh),
    (e_emp,   b, 'B-003', 'Belén', 'Bravo', '90000003', '27-90000003-2', 'Vendedora', empresa, suc, '2024-02-01',
     make_date(1995, extract(month FROM current_date + 3)::int, extract(day FROM current_date + 3)::int), 'empleado.b@prueba-b.invalid', u_emp);

  INSERT INTO public.feriados (organizacion_id, fecha, nombre) VALUES (b, make_date(extract(year FROM current_date)::int, 12, 31), 'Feriado propio de B');
  INSERT INTO public.fichadas (organizacion_id, empleado_id, fecha, hora_entrada, estado, metodo)
  VALUES (b, e_emp, current_date, now() - interval '2 hours', 'presente', 'qr');

  -- Lo que crea la admin de B, con su sesión
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.muro_publicaciones (tipo, contenido) VALUES ('comunicado', 'Comunicado de prueba de la Organización B') RETURNING id INTO pub;
  INSERT INTO public.eventos (titulo, inicio, tipo) VALUES ('Reunión de prueba B', now() + interval '2 days', 'reunion');
  INSERT INTO public.tareas (titulo) VALUES ('Tarea de prueba B');
  INSERT INTO public.memorandums (titulo, destinatario_empleado_id, empresa_id) VALUES ('Memorándum de prueba B', e_emp, empresa);
  INSERT INTO public.grupos (nombre, tipo, color) VALUES ('Equipo B', 'abierto', '#26A69A');
  INSERT INTO public.encuestas (titulo, estado) VALUES ('Encuesta de prueba B', 'borrador');
  conv := public.chat_crear_grupo('Chat B', ARRAY[u_rrhh, u_emp]);
  RESET ROLE;

  -- Lo que crea la empleada de B, con su sesión
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_emp, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.solicitudes_vacaciones (empleado_id, fecha_desde, fecha_hasta) VALUES (e_emp, current_date + 30, current_date + 37);
  INSERT INTO public.solicitudes_permiso (empleado_id, motivo, fecha_desde, fecha_hasta) VALUES (e_emp, 'Trámite personal (prueba B)', current_date + 10, current_date + 10);
  INSERT INTO public.muro_comentarios (publicacion_id, contenido) VALUES (pub, 'Comentario de prueba B');
  INSERT INTO public.chat_mensajes (conversacion_id, contenido) VALUES (conv, 'Mensaje de prueba B');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END $crear$;
