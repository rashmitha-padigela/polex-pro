-- Existing business-table RLS preserves company/project sharing while denying unrelated callers.
ALTER POLICY "Symbols bucket public read" ON storage.objects
TO authenticated
USING (
  bucket_id = 'symbol-thumbnails'
  AND (SELECT public.company_otp_access())
  AND (
    owner_id = (SELECT auth.uid()::text)
    OR EXISTS (
      SELECT 1 FROM public.custom_symbols AS symbol
      WHERE symbol.storage_path = storage.objects.name
    )
  )
);
ALTER POLICY "Auth users can read pole photos" ON storage.objects
TO authenticated
USING (
  bucket_id = 'pole-photos'
  AND (SELECT public.company_otp_access())
  AND (
    owner_id = (SELECT auth.uid()::text)
    OR EXISTS (
      SELECT 1 FROM public.pole_photos AS photo
      WHERE photo.storage_path = storage.objects.name
    )
  )
);