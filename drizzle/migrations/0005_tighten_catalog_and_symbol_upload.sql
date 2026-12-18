DROP POLICY IF EXISTS "Catalog versions readable by authenticated" ON public.ocalc_catalog_versions;
CREATE POLICY "Catalog versions readable by verified company users" ON public.ocalc_catalog_versions FOR SELECT TO authenticated USING ((SELECT public.company_otp_access()));
DROP POLICY IF EXISTS "Catalog items readable by authenticated" ON public.ocalc_catalog_items;
CREATE POLICY "Catalog items readable by verified company users" ON public.ocalc_catalog_items FOR SELECT TO authenticated USING ((SELECT public.company_otp_access()));
DROP POLICY IF EXISTS "Authenticated can upload symbols" ON storage.objects;
CREATE POLICY "Authenticated can upload symbols" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'symbol-thumbnails' AND owner_id = (SELECT auth.uid()::text));