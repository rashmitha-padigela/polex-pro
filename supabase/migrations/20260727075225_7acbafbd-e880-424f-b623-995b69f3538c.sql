CREATE TABLE public.imported_datasets (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  format TEXT NOT NULL,
  source_crs TEXT,
  feature_count INTEGER NOT NULL DEFAULT 0,
  layers JSONB NOT NULL DEFAULT '[]'::jsonb,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  bbox JSONB,
  geojson JSONB NOT NULL,
  raw_base64 TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.imported_datasets TO authenticated;
GRANT ALL ON public.imported_datasets TO service_role;

ALTER TABLE public.imported_datasets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own imports"
  ON public.imported_datasets FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX imported_datasets_user_idx ON public.imported_datasets(user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE TRIGGER update_imported_datasets_updated_at
  BEFORE UPDATE ON public.imported_datasets
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();