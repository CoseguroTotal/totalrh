-- Vacaciones: estados "En revisión" y "Preaprobada" entre Pendiente y Aprobada, y aviso al empleado
-- cuando RRHH cambia el estado o las fechas. Sólo "aprobada" descuenta días del saldo (lo hace la app).
-- Vuelta atrás: docs/vacaciones/vuelta_atras_estados.sql (los valores del enum quedan; no molestan).

ALTER TYPE public.estado_vacacion ADD VALUE IF NOT EXISTS 'en_revision' BEFORE 'aprobada';
ALTER TYPE public.estado_vacacion ADD VALUE IF NOT EXISTS 'preaprobada' BEFORE 'aprobada';

CREATE OR REPLACE FUNCTION public.solicitudes_vacaciones_avisar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _user uuid;
  _nombre text;
  _detalle text;
  _titulo text;
BEGIN
  SELECT e.user_id, e.apellido || ', ' || e.nombre INTO _user, _nombre
  FROM public.empleados e WHERE e.id = NEW.empleado_id AND e.organizacion_id = NEW.organizacion_id;

  _detalle := 'del ' || to_char(NEW.fecha_desde, 'DD/MM/YYYY') || ' al ' || to_char(NEW.fecha_hasta, 'DD/MM/YYYY')
              || coalesce(' (' || NEW.dias_solicitados || ' días)', '');

  IF TG_OP = 'INSERT' AND NEW.estado::text = 'pendiente' THEN
    INSERT INTO public.notificaciones (user_id, titulo, mensaje, link, organizacion_id)
    SELECT d, 'Nueva solicitud de vacaciones',
           coalesce(_nombre, 'Un empleado') || ' pidió vacaciones ' || _detalle,
           '/vacaciones', NEW.organizacion_id
    FROM public.solicitudes_destinatarios_gestion(ARRAY[_user, auth.uid()], NEW.organizacion_id) d;
  END IF;

  IF TG_OP = 'UPDATE' AND _user IS NOT NULL AND _user IS DISTINCT FROM auth.uid() THEN
    IF NEW.estado IS DISTINCT FROM OLD.estado THEN
      _titulo := CASE NEW.estado::text
        WHEN 'en_revision' THEN 'Tus vacaciones están en revisión'
        WHEN 'preaprobada' THEN 'Tus vacaciones fueron preaprobadas'
        WHEN 'aprobada' THEN 'Tus vacaciones fueron aprobadas'
        WHEN 'rechazada' THEN 'Tus vacaciones fueron rechazadas'
      END;
    ELSIF NEW.fecha_desde IS DISTINCT FROM OLD.fecha_desde OR NEW.fecha_hasta IS DISTINCT FROM OLD.fecha_hasta THEN
      _titulo := 'Tus vacaciones cambiaron de fecha';
    END IF;
    IF _titulo IS NOT NULL THEN
      INSERT INTO public.notificaciones (user_id, titulo, mensaje, link, organizacion_id)
      VALUES (_user, _titulo,
              'Vacaciones ' || _detalle
                || CASE WHEN coalesce(NEW.observaciones, '') <> '' THEN ' · ' || NEW.observaciones ELSE '' END,
              '/autogestion?tab=vacaciones', NEW.organizacion_id);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS solicitudes_vacaciones_avisar ON public.solicitudes_vacaciones;
CREATE TRIGGER solicitudes_vacaciones_avisar
  AFTER INSERT OR UPDATE OF estado, fecha_desde, fecha_hasta ON public.solicitudes_vacaciones
  FOR EACH ROW EXECUTE FUNCTION public.solicitudes_vacaciones_avisar();
