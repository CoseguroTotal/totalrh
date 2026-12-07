-- Borra la "Organización de Prueba B" (tanda 8) con todos sus datos y sus 3 cuentas.
-- Sólo toca filas de esa organización y las cuentas con ids b0000000-...-0000000000a*.
-- Conviene borrar antes sus archivos desde el panel de Storage (carpetas que empiezan con b0000000-0000-4000-8000-000000000001):
-- acá sólo se borra la fila y el archivo físico quedaría huérfano.

DO $borrar$
DECLARE
  b constant uuid := 'b0000000-0000-4000-8000-000000000001';
  t text; n int; progreso boolean; trabadas int; vueltas int := 0;
BEGIN
  -- Recorre todas las tablas con organizacion_id; las que fallan por clave foránea se reintentan en la vuelta siguiente
  LOOP
    vueltas := vueltas + 1; progreso := false; trabadas := 0;
    FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organizacion_id' AND NOT a.attisdropped
             WHERE ns.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE organizacion_id = $1', t) USING b;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN progreso := true; END IF;
      EXCEPTION WHEN foreign_key_violation THEN trabadas := trabadas + 1;
      END;
    END LOOP;
    EXIT WHEN trabadas = 0;
    IF NOT progreso OR vueltas > 20 THEN RAISE EXCEPTION 'No se pudo borrar todo: % tablas trabadas por claves foráneas', trabadas; END IF;
  END LOOP;

  PERFORM set_config('storage.allow_delete_query', 'true', true);  -- Supabase bloquea el borrado directo si no
  DELETE FROM storage.objects WHERE split_part(name, '/', 1) = b::text;
  DELETE FROM auth.users WHERE id IN ('b0000000-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-0000000000a2', 'b0000000-0000-4000-8000-0000000000a3');
  DELETE FROM public.organizaciones WHERE id = b;
END $borrar$;
