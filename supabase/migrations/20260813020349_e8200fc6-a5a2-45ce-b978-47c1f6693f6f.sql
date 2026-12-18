CREATE TABLE public.project_designs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  saved_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_designs TO authenticated;
GRANT ALL ON public.project_designs TO service_role;

ALTER TABLE public.project_designs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read designs of visible projects"
ON public.project_designs FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id));

CREATE POLICY "Users can insert designs for visible projects"
ON public.project_designs FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id));

CREATE POLICY "Users can update designs of visible projects"
ON public.project_designs FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id))
WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id));

CREATE POLICY "Users can delete designs of visible projects"
ON public.project_designs FOR DELETE TO authenticated
USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id));

CREATE TRIGGER update_project_designs_updated_at
BEFORE UPDATE ON public.project_designs
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();