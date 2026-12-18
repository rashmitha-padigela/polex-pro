ALTER TABLE public.projects ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS color text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS icon text;

CREATE UNIQUE INDEX IF NOT EXISTS projects_owner_name_unique
  ON public.projects (created_by, lower(name));

CREATE POLICY "Owners view own projects" ON public.projects
  FOR SELECT TO authenticated USING (created_by = auth.uid());
CREATE POLICY "Owners create own projects" ON public.projects
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
CREATE POLICY "Owners update own projects" ON public.projects
  FOR UPDATE TO authenticated USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());
CREATE POLICY "Owners delete own projects" ON public.projects
  FOR DELETE TO authenticated USING (created_by = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;
GRANT ALL ON public.projects TO service_role;