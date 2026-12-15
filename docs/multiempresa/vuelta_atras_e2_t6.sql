-- Deshace la etapa 2, tanda 6 (supabase/migrations/20261215120000_panel_soporte.sql).
-- El panel /soporte/organizaciones deja de cargar; los estados que se cambiaron con él quedan como están.

BEGIN;

DROP FUNCTION IF EXISTS public.soporte_altas_recientes(integer);
DROP FUNCTION IF EXISTS public.soporte_cambiar_organizacion(uuid, text, integer, text);
DROP FUNCTION IF EXISTS public.soporte_organizaciones();

NOTIFY pgrst, 'reload schema';

COMMIT;
