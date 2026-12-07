ALTER POLICY "Eventos: todos los ven" ON public.eventos USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "auth_select_vac_config" ON public.vacaciones_config USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "Authenticated users can read empresas" ON public.empresas USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "Authenticated users can read sucursales" ON public.sucursales USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "auth_select_turnos" ON public.turnos USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "Feriados: todos los ven" ON public.feriados USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "auth_select_config" ON public.configuracion_grupo USING (organizacion_id = (SELECT public.org_actual()));
ALTER POLICY "Muro: ver imágenes con sesión iniciada" ON storage.objects USING (
  bucket_id = 'muro'
  AND public.storage_org(name) = (SELECT public.org_actual())
  AND EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = (SELECT auth.uid())
      AND r.organizacion_id = public.storage_org(name)
  )
);

-- Read-only regression assertions, executed inside the fixing migration.
-- Each of the seven table rules is checked separately for every existing user
-- and for a user without membership. Shared wall images remain readable by
-- coworkers, not just their uploader.
DO $test$
DECLARE
  usuario uuid;
  organizacion uuid;
  tabla text;
  esperado bigint;
  obtenido bigint;
  esperados jsonb;
  usuarios uuid[];
  claims_previos text := current_setting('request.jwt.claims', true);
  sub_previo text := current_setting('request.jwt.claim.sub', true);
BEGIN
  SELECT array_agg(DISTINCT user_id) INTO usuarios FROM public.user_roles;
  IF coalesce(array_length(usuarios, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Regression requires existing members';
  END IF;
  usuarios := array_append(usuarios, gen_random_uuid());
  FOREACH usuario IN ARRAY usuarios LOOP
    PERFORM set_config('request.jwt.claim.sub', usuario::text, true);
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', usuario, 'role', 'authenticated')::text, true);
    organizacion := public.org_actual();
    esperados := '{}'::jsonb;
    FOREACH tabla IN ARRAY ARRAY['eventos', 'vacaciones_config', 'empresas', 'sucursales', 'turnos', 'feriados', 'configuracion_grupo'] LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE organizacion_id = $1', tabla)
        INTO esperado USING organizacion;
      esperados := esperados || jsonb_build_object(tabla, esperado);
    END LOOP;
    SELECT count(*) INTO esperado FROM storage.objects
      WHERE bucket_id = 'muro' AND public.storage_org(name) = organizacion;
    esperados := esperados || jsonb_build_object('muro', esperado);

    SET LOCAL ROLE authenticated;
    FOREACH tabla IN ARRAY ARRAY['eventos', 'vacaciones_config', 'empresas', 'sucursales', 'turnos', 'feriados', 'configuracion_grupo'] LOOP
      EXECUTE format('SELECT count(*) FROM public.%I', tabla) INTO obtenido;
      IF obtenido <> (esperados ->> tabla)::bigint THEN
        RAISE EXCEPTION 'Organization read regression in %', tabla;
      END IF;
    END LOOP;
    SELECT count(*) INTO obtenido FROM storage.objects WHERE bucket_id = 'muro';
    IF obtenido <> (esperados ->> 'muro')::bigint THEN
      RAISE EXCEPTION 'Shared wall image read regression';
    END IF;
    RESET ROLE;
  END LOOP;
  PERFORM set_config('request.jwt.claims', coalesce(claims_previos, ''), true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(sub_previo, ''), true);
END
$test$;
