-- Vuelta atrás de la tanda 7 de multiempresa: numeración de memorándums vuelve a ser global.
-- La secuencia sigue desde el mayor número existente, así no se repite ninguno.

DROP INDEX IF EXISTS public.memorandums_organizacion_numero_key;
DROP TRIGGER IF EXISTS memorandums_numerar ON public.memorandums;
DROP FUNCTION IF EXISTS public.memorandums_numerar();

SELECT setval('public.memorandums_numero_seq', greatest(coalesce((SELECT max(numero) FROM public.memorandums), 0), 1));
ALTER TABLE public.memorandums ALTER COLUMN numero SET DEFAULT nextval('public.memorandums_numero_seq'::regclass);

DROP TABLE IF EXISTS public.organizacion_contadores;
