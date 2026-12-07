-- Deshace la tanda 8: es_admin_grupo vuelve a no mirar la organización del grupo.

CREATE OR REPLACE FUNCTION public.es_admin_grupo(_grupo_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.muro_es_moderador()
      OR EXISTS (SELECT 1 FROM public.grupo_miembros WHERE grupo_id = _grupo_id AND user_id = auth.uid() AND rol = 'admin')
$$;
