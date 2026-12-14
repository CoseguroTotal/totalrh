-- Importación de empleados desde Excel (multiempresa, etapa 2, tanda 4).
-- Plan: docs/PLAN_MULTIEMPRESA_ETAPA2.md. Vuelta atrás: docs/multiempresa/vuelta_atras_e2_t4.sql
--
-- Recibe las filas que la pantalla ya revisó y vuelve a validar todo. Si una sola falla no guarda nada y
-- devuelve qué está mal en cada una.
--
-- Es SECURITY DEFINER por velocidad: con las políticas evaluadas fila por fila, mil altas tardaban más que el
-- límite de 8 segundos por pedido. Por eso verifica el permiso y elige la organización una sola vez, y TODAS
-- las lecturas y escrituras filtran por esa organización (_org).
--
-- Cada fila: fila, legajo, apellido, nombre, dni, cuil, fecha_ingreso, puesto, empresa_id, sucursal_id y, opcionales,
-- categoria, email, telefono, fecha_nacimiento, sueldo_basico, codigo_asistencia. Un dato vacío en un empleado
-- que ya existe deja el que tiene. Se lo reconoce por el legajo o, si no, por el DNI.
CREATE OR REPLACE FUNCTION public.importar_empleados(_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  _org uuid := public.org_vigente();
  f record;
  e record;
  mismos int;
  motivo text;
  errores jsonb := '[]';
  ids uuid[] := '{}';
  creados int := 0;
  actualizados int := 0;
BEGIN
  IF _org IS NULL OR NOT public.is_manager() THEN
    RAISE EXCEPTION 'No tenés permiso para importar empleados' USING ERRCODE = '42501';
  END IF;
  IF _filas IS NULL OR jsonb_typeof(_filas) <> 'array' OR jsonb_array_length(_filas) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'La importación tiene que tener entre 1 y 2000 empleados' USING ERRCODE = '22023';
  END IF;

  DROP TABLE IF EXISTS pg_temp.filas_importar, pg_temp.legajos_actuales;
  CREATE TEMP TABLE filas_importar ON COMMIT DROP AS
  SELECT t.orden::int AS orden,
         coalesce((t.x ->> 'fila')::int, t.orden::int) AS fila,
         nullif(trim(t.x ->> 'legajo'), '') AS legajo,
         nullif(trim(t.x ->> 'apellido'), '') AS apellido,
         nullif(trim(t.x ->> 'nombre'), '') AS nombre,
         nullif(regexp_replace(coalesce(t.x ->> 'dni', ''), '\D', '', 'g'), '') AS dni,
         nullif(regexp_replace(coalesce(t.x ->> 'cuil', ''), '\D', '', 'g'), '') AS cuil,
         nullif(t.x ->> 'fecha_ingreso', '')::date AS fecha_ingreso,
         nullif(trim(t.x ->> 'puesto'), '') AS puesto,
         nullif(t.x ->> 'empresa_id', '')::uuid AS empresa_id,
         nullif(t.x ->> 'sucursal_id', '')::uuid AS sucursal_id,
         nullif(trim(t.x ->> 'categoria'), '') AS categoria,
         nullif(lower(trim(t.x ->> 'email')), '') AS email,
         nullif(trim(t.x ->> 'telefono'), '') AS telefono,
         nullif(t.x ->> 'fecha_nacimiento', '')::date AS fecha_nacimiento,
         nullif(t.x ->> 'sueldo_basico', '')::numeric AS sueldo_basico,
         nullif(trim(t.x ->> 'codigo_asistencia'), '') AS codigo_asistencia
    FROM jsonb_array_elements(_filas) WITH ORDINALITY AS t(x, orden);

  -- Los legajos se leen una sola vez: con miles de filas, buscarlos de a uno no termina nunca
  CREATE TEMP TABLE legajos_actuales ON COMMIT DROP AS
  SELECT x.id, x.legajo, x.apellido, x.nombre, x.estado, x.empresa_id, x.sucursal_id, x.codigo_asistencia,
         lower(x.legajo) AS k_legajo,
         regexp_replace(x.dni, '\D', '', 'g') AS k_dni,
         regexp_replace(x.cuil, '\D', '', 'g') AS k_cuil
    FROM public.empleados x
   WHERE x.organizacion_id = _org;
  CREATE INDEX ON pg_temp.legajos_actuales (k_legajo);
  CREATE INDEX ON pg_temp.legajos_actuales (k_dni);
  CREATE INDEX ON pg_temp.legajos_actuales (codigo_asistencia);
  ANALYZE pg_temp.legajos_actuales;

  -- ── 1. Revisar todas las filas antes de escribir ──
  FOR f IN
    SELECT i.*,
           row_number() OVER (PARTITION BY lower(i.legajo) ORDER BY i.orden) AS n_legajo,
           row_number() OVER (PARTITION BY i.dni ORDER BY i.orden) AS n_dni,
           row_number() OVER (PARTITION BY i.codigo_asistencia ORDER BY i.orden) AS n_codigo
      FROM pg_temp.filas_importar i ORDER BY i.orden
  LOOP
    motivo := NULL;
    SELECT * INTO e FROM pg_temp.legajos_actuales x WHERE x.k_legajo = lower(f.legajo) LIMIT 1;
    IF e.id IS NOT NULL THEN
      IF f.dni IS NOT NULL AND e.k_dni <> f.dni THEN
        motivo := 'El legajo ' || e.legajo || ' ya es de ' || e.apellido || ', ' || e.nombre || ', con otro DNI';
      END IF;
    ELSIF f.dni IS NOT NULL THEN
      SELECT count(*) INTO mismos FROM pg_temp.legajos_actuales x WHERE x.k_dni = f.dni;
      IF mismos > 1 THEN
        motivo := 'Hay más de un legajo con ese DNI: indicá el número de legajo';
      ELSIF mismos = 1 THEN
        SELECT * INTO e FROM pg_temp.legajos_actuales x WHERE x.k_dni = f.dni;
        IF e.estado = 'Baja' THEN
          motivo := 'Esa persona ya tiene el legajo ' || e.legajo || ', dado de baja';
        END IF;
      END IF;
    END IF;

    IF motivo IS NULL AND e.id IS NULL THEN
      motivo := CASE
        WHEN f.legajo IS NULL THEN 'Falta el legajo'
        WHEN f.apellido IS NULL THEN 'Falta el apellido'
        WHEN f.nombre IS NULL THEN 'Falta el nombre'
        WHEN f.dni IS NULL THEN 'Falta el DNI'
        WHEN f.cuil IS NULL THEN 'Falta el CUIL'
        WHEN f.fecha_ingreso IS NULL THEN 'Falta la fecha de ingreso'
        WHEN f.puesto IS NULL THEN 'Falta el puesto'
        WHEN f.empresa_id IS NULL THEN 'Falta la empresa'
        WHEN f.sucursal_id IS NULL THEN 'Falta la sucursal'
      END;
    END IF;

    IF motivo IS NULL THEN
      motivo := CASE
        WHEN char_length(f.legajo) > 20 THEN 'El legajo es demasiado largo'
        WHEN greatest(char_length(f.apellido), char_length(f.nombre), char_length(f.puesto), char_length(f.categoria)) > 100 THEN 'Hay un texto demasiado largo'
        WHEN char_length(f.dni) NOT BETWEEN 7 AND 8 THEN 'El DNI tiene que tener 7 u 8 números'
        -- El CUIL que ya estaba cargado no se discute: sólo se valida si es nuevo o cambia
        WHEN f.cuil IS NOT NULL AND f.cuil IS DISTINCT FROM e.k_cuil AND NOT public.cuit_valido(f.cuil) THEN 'El CUIL no es válido'
        WHEN f.fecha_ingreso NOT BETWEEN date '1940-01-01' AND current_date + 366 THEN 'La fecha de ingreso no es válida'
        WHEN f.fecha_nacimiento NOT BETWEEN date '1920-01-01' AND current_date - 14 * 365 THEN 'La fecha de nacimiento no es válida'
        WHEN f.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(f.email) > 255 THEN 'El email no es válido'
        WHEN char_length(f.telefono) > 40 THEN 'El teléfono es demasiado largo'
        WHEN f.sueldo_basico < 0 OR f.sueldo_basico > 1e12 THEN 'El sueldo básico no es válido'
        WHEN char_length(f.codigo_asistencia) > 20 THEN 'El código de asistencia es demasiado largo'
      END;
    END IF;

    IF motivo IS NULL AND (f.empresa_id IS NOT NULL OR f.sucursal_id IS NOT NULL) AND NOT EXISTS (
      SELECT 1 FROM public.sucursales s
       WHERE s.organizacion_id = _org AND s.id = coalesce(f.sucursal_id, e.sucursal_id) AND s.empresa_id = coalesce(f.empresa_id, e.empresa_id)) THEN
      motivo := 'La sucursal no corresponde a la empresa';
    END IF;

    IF motivo IS NULL AND f.codigo_asistencia IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_temp.legajos_actuales x WHERE x.codigo_asistencia = f.codigo_asistencia AND x.id IS DISTINCT FROM e.id) THEN
      motivo := 'El código de asistencia ya lo usa otro empleado';
    END IF;

    IF motivo IS NULL AND (
      e.id = ANY (ids)
      OR (f.legajo IS NOT NULL AND f.n_legajo > 1)
      OR (f.dni IS NOT NULL AND f.n_dni > 1)
      OR (f.codigo_asistencia IS NOT NULL AND f.n_codigo > 1)) THEN
      motivo := 'El legajo, el DNI o el código de asistencia está repetido en la planilla';
    END IF;

    IF motivo IS NOT NULL THEN
      errores := errores || jsonb_build_object('fila', f.fila, 'error', motivo);
    END IF;
    ids[f.orden] := e.id;
  END LOOP;

  IF jsonb_array_length(errores) > 0 THEN
    RETURN jsonb_build_object('creados', 0, 'actualizados', 0, 'errores', errores);
  END IF;

  -- ── 2. Guardar ──
  UPDATE public.empleados x SET
    legajo = coalesce(i.legajo, x.legajo),
    apellido = coalesce(i.apellido, x.apellido),
    nombre = coalesce(i.nombre, x.nombre),
    -- Si los números son los mismos se deja como estaba escrito
    cuil = CASE WHEN i.cuil IS NULL OR i.cuil = regexp_replace(x.cuil, '\D', '', 'g') THEN x.cuil
                ELSE substr(i.cuil, 1, 2) || '-' || substr(i.cuil, 3, 8) || '-' || substr(i.cuil, 11, 1) END,
    fecha_ingreso = coalesce(i.fecha_ingreso, x.fecha_ingreso),
    puesto = coalesce(i.puesto, x.puesto),
    empresa_id = coalesce(i.empresa_id, x.empresa_id),
    sucursal_id = coalesce(i.sucursal_id, x.sucursal_id),
    categoria = coalesce(i.categoria, x.categoria),
    email = coalesce(i.email, x.email),
    telefono = coalesce(i.telefono, x.telefono),
    fecha_nacimiento = coalesce(i.fecha_nacimiento, x.fecha_nacimiento),
    sueldo_basico = coalesce(i.sueldo_basico, x.sueldo_basico),
    codigo_asistencia = coalesce(i.codigo_asistencia, x.codigo_asistencia)
  FROM pg_temp.filas_importar i
  WHERE x.id = ids[i.orden] AND x.organizacion_id = _org;
  GET DIAGNOSTICS actualizados = ROW_COUNT;

  INSERT INTO public.empleados (organizacion_id, legajo, apellido, nombre, dni, cuil, fecha_ingreso, puesto, empresa_id, sucursal_id,
                                categoria, email, telefono, fecha_nacimiento, sueldo_basico, codigo_asistencia)
  SELECT _org, i.legajo, i.apellido, i.nombre, i.dni,
         substr(i.cuil, 1, 2) || '-' || substr(i.cuil, 3, 8) || '-' || substr(i.cuil, 11, 1),
         i.fecha_ingreso, i.puesto, i.empresa_id, i.sucursal_id,
         i.categoria, i.email, i.telefono, i.fecha_nacimiento, i.sueldo_basico, i.codigo_asistencia
    FROM pg_temp.filas_importar i
   WHERE ids[i.orden] IS NULL;
  GET DIAGNOSTICS creados = ROW_COUNT;

  -- Todo o nada: si alguna fila quedó afuera, se deshace
  IF creados + actualizados <> jsonb_array_length(_filas) THEN
    RAISE EXCEPTION 'No se pudieron guardar todas las filas' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object('creados', creados, 'actualizados', actualizados, 'errores', errores);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.importar_empleados(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.importar_empleados(jsonb) TO authenticated;
COMMENT ON FUNCTION public.importar_empleados(jsonb) IS
  'Alta y actualización de legajos desde Excel: valida todas las filas y guarda todo o nada. Sólo admin, rrhh y gerente, y sólo en su organización.';
