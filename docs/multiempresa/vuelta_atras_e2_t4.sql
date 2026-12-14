-- Deshace la etapa 2, tanda 4 (supabase/migrations/20261214180000_importar_empleados.sql).
-- Los legajos ya importados NO se borran. La importación de empleados deja de funcionar; el resto sigue igual.

BEGIN;

DROP FUNCTION IF EXISTS public.importar_empleados(jsonb);

COMMIT;
