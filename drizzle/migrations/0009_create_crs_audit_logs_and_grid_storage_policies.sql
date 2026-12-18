CREATE TABLE public.crs_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  source_crs text NOT NULL,
  target_crs text NOT NULL,
  operation text NOT NULL,
  accuracy_m double precision,
  grid_files text[] NOT NULL DEFAULT '{}'::text[],
  point_count integer NOT NULL DEFAULT 0 CHECK (point_count >= 0),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX crs_audit_logs_user_created_idx ON public.crs_audit_logs (user_id, created_at DESC);
CREATE INDEX crs_audit_logs_project_idx ON public.crs_audit_logs (project_id);

GRANT SELECT, INSERT ON public.crs_audit_logs TO authenticated;
GRANT ALL ON public.crs_audit_logs TO service_role;

ALTER TABLE public.crs_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "company_otp_required" ON public.crs_audit_logs
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.company_otp_access()))
  WITH CHECK ((SELECT public.company_otp_access()));

CREATE POLICY "Users view own CRS audit logs" ON public.crs_audit_logs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users insert own CRS audit logs" ON public.crs_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Company users upload own CRS grid files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'crs-grid-files'
    AND (SELECT public.company_otp_access())
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Company users read own CRS grid files" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'crs-grid-files'
    AND (SELECT public.company_otp_access())
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Company users delete own CRS grid files" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'crs-grid-files'
    AND (SELECT public.company_otp_access())
    AND (storage.foldername(name))[1] = auth.uid()::text
  );