CREATE TABLE public.ocalc_catalog_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name text NOT NULL,
  filename text NOT NULL,
  item_count integer NOT NULL DEFAULT 0,
  notes text,
  uploaded_by uuid REFERENCES auth.users,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE public.ocalc_catalog_items (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  version_id uuid NOT NULL REFERENCES public.ocalc_catalog_versions(id) ON DELETE CASCADE,
  guid text,
  kind text NOT NULL,
  name text,
  description text,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ocalc_catalog_items_version_guid_key
  ON public.ocalc_catalog_items (version_id, guid) WHERE guid IS NOT NULL;
CREATE INDEX ocalc_catalog_items_kind_idx ON public.ocalc_catalog_items (version_id, kind);
CREATE INDEX ocalc_catalog_items_name_idx ON public.ocalc_catalog_items (version_id, lower(name));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ocalc_catalog_versions TO authenticated;
GRANT ALL ON public.ocalc_catalog_versions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ocalc_catalog_items TO authenticated;
GRANT ALL ON public.ocalc_catalog_items TO service_role;

ALTER TABLE public.ocalc_catalog_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ocalc_catalog_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Catalog versions readable by authenticated"
  ON public.ocalc_catalog_versions FOR SELECT TO authenticated USING (true);
CREATE POLICY "Authenticated can add catalog versions"
  ON public.ocalc_catalog_versions FOR INSERT TO authenticated WITH CHECK (auth.uid() = uploaded_by);
CREATE POLICY "Uploader can update catalog versions"
  ON public.ocalc_catalog_versions FOR UPDATE TO authenticated USING (auth.uid() = uploaded_by) WITH CHECK (auth.uid() = uploaded_by);
CREATE POLICY "Uploader can delete catalog versions"
  ON public.ocalc_catalog_versions FOR DELETE TO authenticated USING (auth.uid() = uploaded_by);

CREATE POLICY "Catalog items readable by authenticated"
  ON public.ocalc_catalog_items FOR SELECT TO authenticated USING (true);
CREATE POLICY "Authenticated can add catalog items"
  ON public.ocalc_catalog_items FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.ocalc_catalog_versions v WHERE v.id = version_id AND v.uploaded_by = auth.uid()));
CREATE POLICY "Uploader can update catalog items"
  ON public.ocalc_catalog_items FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.ocalc_catalog_versions v WHERE v.id = version_id AND v.uploaded_by = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.ocalc_catalog_versions v WHERE v.id = version_id AND v.uploaded_by = auth.uid()));
CREATE POLICY "Uploader can delete catalog items"
  ON public.ocalc_catalog_items FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.ocalc_catalog_versions v WHERE v.id = version_id AND v.uploaded_by = auth.uid()));

CREATE OR REPLACE FUNCTION public.update_updated_at_column() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE TRIGGER update_ocalc_catalog_versions_updated_at BEFORE UPDATE ON public.ocalc_catalog_versions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_ocalc_catalog_items_updated_at BEFORE UPDATE ON public.ocalc_catalog_items
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();