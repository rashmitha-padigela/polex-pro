
CREATE POLICY "Auth users can read pole photos" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'pole-photos');
CREATE POLICY "Auth users can upload pole photos" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'pole-photos' AND owner = auth.uid());
CREATE POLICY "Owners update own pole photos" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'pole-photos' AND owner = auth.uid());
CREATE POLICY "Owners delete own pole photos" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'pole-photos' AND owner = auth.uid());
