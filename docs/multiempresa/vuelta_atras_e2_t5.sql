-- Deshace la etapa 2, tanda 5 (supabase/migrations/20261214210000_demo_por_interesado.sql).
-- ORDEN: primero volver a desplegar demo-verify-code y demo-cleanup de la versión anterior; después correr esto.
-- Borra las demos por interesado que estén vigentes (con sus cuentas). Los contactos quedan y pueden pedir otro código.
-- No toca "Grupo Demo" ni las organizaciones que soporte ya pasó a cliente.

BEGIN;

SELECT public.borrar_organizacion(id) FROM public.organizaciones WHERE origen = 'demo' AND estado = 'prueba';

DROP FUNCTION IF EXISTS public.archivos_organizacion(uuid);
DROP FUNCTION IF EXISTS public.sembrar_datos_ejemplo(uuid);
DROP FUNCTION IF EXISTS public.preparar_demo(uuid, integer);

DROP FUNCTION public.mi_organizacion_estado();
CREATE FUNCTION public.mi_organizacion_estado()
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
REVOKE EXECUTE ON FUNCTION public.mi_organizacion_estado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_organizacion_estado() TO authenticated;

ALTER TABLE public.demo_leads DROP COLUMN org_demo;
ALTER TABLE public.demo_cuentas DROP COLUMN organizacion_id;

NOTIFY pgrst, 'reload schema';

COMMIT;
