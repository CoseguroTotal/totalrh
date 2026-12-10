-- Vuelta atrás de 20261210120000_vacaciones_en_revision_preaprobada.sql (Demo, con organizacion_id).
-- Los valores 'en_revision' y 'preaprobada' del enum quedan (Postgres no permite quitarlos); primero
-- se pasan esas solicitudes a 'pendiente' para que la app vieja las muestre.
UPDATE public.solicitudes_vacaciones SET estado = 'pendiente' WHERE estado::text IN ('en_revision', 'preaprobada');

CREATE OR REPLACE FUNCTION public.solicitudes_vacaciones_avisar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _user uuid;
  _nombre text;
  _detalle text;
BEGIN
  SELECT e.user_id, e.apellido || ', ' || e.nombre INTO _user, _nombre
  FROM public.empleados e WHERE e.id = NEW.empleado_id AND e.organizacion_id = NEW.organizacion_id;

  _detalle := 'del ' || to_char(NEW.fecha_desde, 'DD/MM/YYYY') || ' al ' || to_char(NEW.fecha_hasta, 'DD/MM/YYYY')
              || coalesce(' (' || NEW.dias_solicitados || ' días)', '');

  IF TG_OP = 'INSERT' AND NEW.estado = 'pendiente' THEN
    INSERT INTO public.notificaciones (user_id, titulo, mensaje, link, organizacion_id)
    SELECT d, 'Nueva solicitud de vacaciones',
           coalesce(_nombre, 'Un empleado') || ' pidió vacaciones ' || _detalle,
           '/vacaciones', NEW.organizacion_id
    FROM public.solicitudes_destinatarios_gestion(ARRAY[_user, auth.uid()], NEW.organizacion_id) d;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado IN ('aprobada', 'rechazada')
     AND _user IS NOT NULL AND _user IS DISTINCT FROM auth.uid() THEN
    INSERT INTO public.notificaciones (user_id, titulo, mensaje, link, organizacion_id)
    VALUES (_user,
            CASE WHEN NEW.estado = 'aprobada' THEN 'Tus vacaciones fueron aprobadas' ELSE 'Tus vacaciones fueron rechazadas' END,
            'Vacaciones ' || _detalle
              || CASE WHEN coalesce(NEW.observaciones, '') <> '' THEN ' · ' || NEW.observaciones ELSE '' END,
            '/autogestion?tab=vacaciones', NEW.organizacion_id);
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS solicitudes_vacaciones_avisar ON public.solicitudes_vacaciones;
CREATE TRIGGER solicitudes_vacaciones_avisar AFTER INSERT OR UPDATE OF estado ON public.solicitudes_vacaciones
  FOR EACH ROW EXECUTE FUNCTION public.solicitudes_vacaciones_avisar();
