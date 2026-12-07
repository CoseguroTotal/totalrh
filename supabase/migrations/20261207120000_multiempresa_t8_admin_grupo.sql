-- Multiempresa, tanda 8: es_admin_grupo exige que el grupo sea de la organización actual.
-- Hallado en la batería de aislamiento: un moderador (admin/rrhh) de la Demo resultaba "admin" de un grupo
-- de otra organización, y grupo_agregar_masivo le dejaba sumar gente a ese grupo.
-- Vuelta atrás: docs/multiempresa/vuelta_atras_t8.sql

CREATE OR REPLACE FUNCTION public.es_admin_grupo(_grupo_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (SELECT 1 FROM public.grupos g WHERE g.id = _grupo_id AND g.organizacion_id = public.org_actual())
     AND (public.muro_es_moderador()
          OR EXISTS (SELECT 1 FROM public.grupo_miembros WHERE grupo_id = _grupo_id AND user_id = auth.uid() AND rol = 'admin'))
$$;

COMMENT ON FUNCTION public.es_admin_grupo(uuid) IS
  'Moderador de la organización actual o admin del grupo, y siempre que el grupo sea de la organización actual.';
