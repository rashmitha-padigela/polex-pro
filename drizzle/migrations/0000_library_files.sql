CREATE TABLE public.library_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_by uuid NOT NULL DEFAULT auth.uid(),
  file_name text NOT NULL,
  category text NOT NULL,
  description text,
  file_format text NOT NULL,
  mime_type text,
  size_bytes bigint NOT NULL,
  storage_path text NOT NULL,
  revision text,
  source_reference text,
  licence text,
  processing_status text NOT NULL DEFAULT 'stored',
  verification_status text NOT NULL DEFAULT 'unverified',
  archived boolean NOT NULL DEFAULT false,
  replaces_id uuid REFERENCES public.library_files(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.library_files TO authenticated;
GRANT ALL ON public.library_files TO service_role;
ALTER TABLE public.library_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own library files read" ON public.library_files FOR SELECT TO authenticated USING (uploaded_by = auth.uid());
CREATE POLICY "Own library files insert" ON public.library_files FOR INSERT TO authenticated WITH CHECK (uploaded_by = auth.uid());
CREATE POLICY "Own library files update" ON public.library_files FOR UPDATE TO authenticated USING (uploaded_by = auth.uid()) WITH CHECK (uploaded_by = auth.uid());

CREATE POLICY "Own library objects read" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'library-files' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "Own library objects insert" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'library-files' AND (storage.foldername(name))[1] = auth.uid()::text);