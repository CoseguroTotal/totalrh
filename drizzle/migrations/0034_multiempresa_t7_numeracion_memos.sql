CREATE TABLE public.organizacion_contadores (
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE CASCADE,
  clave text NOT NULL CHECK (clave IN ('memorandums')),
  ultimo integer NOT NULL DEFAULT 0 CHECK (ultimo >= 0),
  PRIMARY KEY (organizacion_id, clave)
);

COMMENT ON TABLE public.organizacion_contadores IS
  'Último número usado por organización (memorándums). Sólo lo escribe el trigger memorandums_numerar.';

ALTER TABLE public.organizacion_contadores ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Aislamiento por organización" ON public.organizacion_contadores
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (organizacion_id = (SELECT public.org_vigente()))
  WITH CHECK (organizacion_id = (SELECT public.org_vigente()));

CREATE TRIGGER forzar_organizacion
  BEFORE INSERT OR UPDATE ON public.organizacion_contadores
  FOR EACH ROW EXECUTE FUNCTION public.forzar_organizacion();

INSERT INTO public.organizacion_contadores (organizacion_id, clave, ultimo)
SELECT organizacion_id, 'memorandums', max(numero)
  FROM public.memorandums
 GROUP BY organizacion_id;

CREATE OR REPLACE FUNCTION public.memorandums_numerar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.numero := OLD.numero;
    RETURN NEW;
  END IF;
  INSERT INTO public.organizacion_contadores (organizacion_id, clave, ultimo)
  VALUES (NEW.organizacion_id, 'memorandums', 1)
  ON CONFLICT (organizacion_id, clave)
    DO UPDATE SET ultimo = public.organizacion_contadores.ultimo + 1
  RETURNING ultimo INTO NEW.numero;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.memorandums_numerar() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER memorandums_numerar
  BEFORE INSERT OR UPDATE ON public.memorandums
  FOR EACH ROW EXECUTE FUNCTION public.memorandums_numerar();

ALTER TABLE public.memorandums ALTER COLUMN numero SET DEFAULT 0;

CREATE UNIQUE INDEX memorandums_organizacion_numero_key ON public.memorandums (organizacion_id, numero);