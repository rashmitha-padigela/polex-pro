
-- =========================================================
-- AI Smart Pole Engineering — Foundation Schema
-- =========================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- =========================================================
-- Enums
-- =========================================================
CREATE TYPE public.app_role AS ENUM (
  'super_admin','company_admin','project_manager','engineer','field_inspector','reviewer','viewer'
);

CREATE TYPE public.project_status AS ENUM ('planning','active','on_hold','completed','archived');
CREATE TYPE public.pole_condition AS ENUM ('excellent','good','fair','poor','critical','unknown');
CREATE TYPE public.pole_material AS ENUM ('wood','steel','concrete','composite','fiberglass','other');
CREATE TYPE public.photo_category AS ENUM ('front','side','equipment','damage','overview','ground','top','other');
CREATE TYPE public.analysis_status AS ENUM ('pending','processing','completed','failed','reviewed','approved');
CREATE TYPE public.measurement_source AS ENUM ('ai','manual','hybrid');
CREATE TYPE public.notification_type AS ENUM ('info','warning','error','success','mention','assignment');

-- =========================================================
-- Utility: updated_at trigger
-- =========================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

-- =========================================================
-- Companies
-- =========================================================
CREATE TABLE public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE,
  logo_url TEXT,
  website TEXT,
  address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.companies TO authenticated;
GRANT ALL ON public.companies TO service_role;
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER trg_companies_updated BEFORE UPDATE ON public.companies FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Profiles (linked to auth.users)
-- =========================================================
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  title TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER trg_profiles_updated BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- User roles (separate table to prevent privilege escalation)
-- =========================================================
CREATE TABLE public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, role, company_id)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$$;

CREATE OR REPLACE FUNCTION public.get_user_company(_user_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM public.profiles WHERE id = _user_id;
$$;

CREATE OR REPLACE FUNCTION public.is_company_member(_user_id UUID, _company_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id AND company_id = _company_id);
$$;

-- =========================================================
-- Projects
-- =========================================================
CREATE TABLE public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT,
  customer TEXT,
  description TEXT,
  location TEXT,
  location_geog geography(Point, 4326),
  status public.project_status NOT NULL DEFAULT 'planning',
  start_date DATE,
  end_date DATE,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;
GRANT ALL ON public.projects TO service_role;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_projects_company ON public.projects(company_id);
CREATE INDEX idx_projects_status ON public.projects(status);
CREATE TRIGGER trg_projects_updated BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Project members
-- =========================================================
CREATE TABLE public.project_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'engineer',
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(project_id, user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_members TO authenticated;
GRANT ALL ON public.project_members TO service_role;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_project_members_project ON public.project_members(project_id);
CREATE INDEX idx_project_members_user ON public.project_members(user_id);

-- =========================================================
-- Poles
-- =========================================================
CREATE TABLE public.poles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  pole_number TEXT NOT NULL,
  external_id TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  location geography(Point, 4326),
  pole_type TEXT,
  material public.pole_material,
  height_ft NUMERIC(6,2),
  pole_class TEXT,
  condition public.pole_condition DEFAULT 'unknown',
  notes TEXT,
  inspected_at TIMESTAMPTZ,
  inspected_by UUID REFERENCES auth.users(id),
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(project_id, pole_number)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.poles TO authenticated;
GRANT ALL ON public.poles TO service_role;
ALTER TABLE public.poles ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_poles_project ON public.poles(project_id);
CREATE INDEX idx_poles_company ON public.poles(company_id);
CREATE INDEX idx_poles_location ON public.poles USING GIST (location);
CREATE TRIGGER trg_poles_updated BEFORE UPDATE ON public.poles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Pole photos
-- =========================================================
CREATE TABLE public.pole_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pole_id UUID NOT NULL REFERENCES public.poles(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  category public.photo_category NOT NULL DEFAULT 'other',
  caption TEXT,
  taken_at TIMESTAMPTZ,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  width INTEGER,
  height INTEGER,
  file_size BIGINT,
  captured_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pole_photos TO authenticated;
GRANT ALL ON public.pole_photos TO service_role;
ALTER TABLE public.pole_photos ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_pole_photos_pole ON public.pole_photos(pole_id);

-- =========================================================
-- Photo analysis + AI detections
-- =========================================================
CREATE TABLE public.photo_analysis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id UUID NOT NULL REFERENCES public.pole_photos(id) ON DELETE CASCADE,
  pole_id UUID NOT NULL REFERENCES public.poles(id) ON DELETE CASCADE,
  status public.analysis_status NOT NULL DEFAULT 'pending',
  model_name TEXT,
  model_version TEXT,
  processing_time_ms INTEGER,
  summary JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.photo_analysis TO authenticated;
GRANT ALL ON public.photo_analysis TO service_role;
ALTER TABLE public.photo_analysis ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_photo_analysis_photo ON public.photo_analysis(photo_id);
CREATE TRIGGER trg_photo_analysis_updated BEFORE UPDATE ON public.photo_analysis FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.ai_detections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID NOT NULL REFERENCES public.photo_analysis(id) ON DELETE CASCADE,
  photo_id UUID NOT NULL REFERENCES public.pole_photos(id) ON DELETE CASCADE,
  object_class TEXT NOT NULL,
  label TEXT,
  confidence NUMERIC(5,4),
  bbox_x NUMERIC,
  bbox_y NUMERIC,
  bbox_w NUMERIC,
  bbox_h NUMERIC,
  attributes JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_detections TO authenticated;
GRANT ALL ON public.ai_detections TO service_role;
ALTER TABLE public.ai_detections ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_ai_detections_analysis ON public.ai_detections(analysis_id);

CREATE TABLE public.manual_annotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id UUID NOT NULL REFERENCES public.pole_photos(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  geometry JSONB NOT NULL,
  label TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.manual_annotations TO authenticated;
GRANT ALL ON public.manual_annotations TO service_role;
ALTER TABLE public.manual_annotations ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_manual_annotations_photo ON public.manual_annotations(photo_id);
CREATE TRIGGER trg_manual_annotations_updated BEFORE UPDATE ON public.manual_annotations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Measurements + history
-- =========================================================
CREATE TABLE public.measurements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pole_id UUID NOT NULL REFERENCES public.poles(id) ON DELETE CASCADE,
  photo_id UUID REFERENCES public.pole_photos(id) ON DELETE SET NULL,
  measurement_type TEXT NOT NULL,
  value NUMERIC,
  unit TEXT DEFAULT 'ft',
  source public.measurement_source NOT NULL DEFAULT 'ai',
  ai_value NUMERIC,
  manual_value NUMERIC,
  approved BOOLEAN DEFAULT false,
  approved_by UUID REFERENCES auth.users(id),
  approved_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.measurements TO authenticated;
GRANT ALL ON public.measurements TO service_role;
ALTER TABLE public.measurements ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_measurements_pole ON public.measurements(pole_id);
CREATE TRIGGER trg_measurements_updated BEFORE UPDATE ON public.measurements FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.measurement_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  measurement_id UUID NOT NULL REFERENCES public.measurements(id) ON DELETE CASCADE,
  previous_value NUMERIC,
  new_value NUMERIC,
  changed_by UUID REFERENCES auth.users(id),
  change_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.measurement_history TO authenticated;
GRANT ALL ON public.measurement_history TO service_role;
ALTER TABLE public.measurement_history ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_measurement_history_measurement ON public.measurement_history(measurement_id);

-- =========================================================
-- Equipment tags
-- =========================================================
CREATE TABLE public.equipment_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pole_id UUID NOT NULL REFERENCES public.poles(id) ON DELETE CASCADE,
  photo_id UUID REFERENCES public.pole_photos(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT,
  manufacturer TEXT,
  model TEXT,
  height_ft NUMERIC(6,2),
  width_ft NUMERIC(6,2),
  condition public.pole_condition,
  notes TEXT,
  attributes JSONB,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.equipment_tags TO authenticated;
GRANT ALL ON public.equipment_tags TO service_role;
ALTER TABLE public.equipment_tags ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_equipment_tags_pole ON public.equipment_tags(pole_id);
CREATE TRIGGER trg_equipment_tags_updated BEFORE UPDATE ON public.equipment_tags FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Reports
-- =========================================================
CREATE TABLE public.reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  pole_id UUID REFERENCES public.poles(id) ON DELETE SET NULL,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL,
  title TEXT NOT NULL,
  storage_path TEXT,
  data JSONB,
  generated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reports TO authenticated;
GRANT ALL ON public.reports TO service_role;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_reports_project ON public.reports(project_id);
CREATE INDEX idx_reports_company ON public.reports(company_id);

-- =========================================================
-- Notifications
-- =========================================================
CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type public.notification_type NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_notifications_user ON public.notifications(user_id);

-- =========================================================
-- Audit logs
-- =========================================================
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  company_id UUID REFERENCES public.companies(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id UUID,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_audit_logs_company ON public.audit_logs(company_id);
CREATE INDEX idx_audit_logs_user ON public.audit_logs(user_id);

-- =========================================================
-- GPS records
-- =========================================================
CREATE TABLE public.gps_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pole_id UUID REFERENCES public.poles(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  altitude NUMERIC,
  accuracy NUMERIC,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gps_records TO authenticated;
GRANT ALL ON public.gps_records TO service_role;
ALTER TABLE public.gps_records ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_gps_records_pole ON public.gps_records(pole_id);

-- =========================================================
-- Auto-create profile on new user signup
-- =========================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '')
  )
  ON CONFLICT (id) DO NOTHING;

  -- Default role: engineer
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'engineer')
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END; $$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =========================================================
-- RLS Policies
-- =========================================================

-- Companies: members can read their company; super_admin all
CREATE POLICY "Members view own company" ON public.companies FOR SELECT TO authenticated
  USING (id = public.get_user_company(auth.uid()) OR public.has_role(auth.uid(), 'super_admin'));
CREATE POLICY "Super admins manage companies" ON public.companies FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'super_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'super_admin'));

-- Profiles: users see own + same company; users update own
CREATE POLICY "View own profile" ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR company_id = public.get_user_company(auth.uid()) OR public.has_role(auth.uid(), 'super_admin'));
CREATE POLICY "Update own profile" ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());
CREATE POLICY "Insert own profile" ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());

-- User roles: users can view their own roles; company admins view company roles
CREATE POLICY "View own roles" ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'super_admin') OR public.has_role(auth.uid(), 'company_admin'));

-- Projects: company members
CREATE POLICY "Company members view projects" ON public.projects FOR SELECT TO authenticated
  USING (public.is_company_member(auth.uid(), company_id) OR public.has_role(auth.uid(), 'super_admin'));
CREATE POLICY "Managers create projects" ON public.projects FOR INSERT TO authenticated
  WITH CHECK (
    public.is_company_member(auth.uid(), company_id)
    AND (public.has_role(auth.uid(), 'project_manager') OR public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'))
  );
CREATE POLICY "Managers update projects" ON public.projects FOR UPDATE TO authenticated
  USING (
    public.is_company_member(auth.uid(), company_id)
    AND (public.has_role(auth.uid(), 'project_manager') OR public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'))
  );
CREATE POLICY "Admins delete projects" ON public.projects FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'));

-- Project members
CREATE POLICY "View project members" ON public.project_members FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Managers manage members" ON public.project_members FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'project_manager') OR public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'project_manager') OR public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'));

-- Poles
CREATE POLICY "Company members view poles" ON public.poles FOR SELECT TO authenticated
  USING (public.is_company_member(auth.uid(), company_id));
CREATE POLICY "Engineers manage poles" ON public.poles FOR ALL TO authenticated
  USING (public.is_company_member(auth.uid(), company_id))
  WITH CHECK (public.is_company_member(auth.uid(), company_id));

-- Photos
CREATE POLICY "Company members view photos" ON public.pole_photos FOR SELECT TO authenticated
  USING (public.is_company_member(auth.uid(), company_id));
CREATE POLICY "Engineers manage photos" ON public.pole_photos FOR ALL TO authenticated
  USING (public.is_company_member(auth.uid(), company_id))
  WITH CHECK (public.is_company_member(auth.uid(), company_id));

-- Photo analysis
CREATE POLICY "Members view analysis" ON public.photo_analysis FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Members manage analysis" ON public.photo_analysis FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)));

-- AI detections
CREATE POLICY "Members view detections" ON public.ai_detections FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Members manage detections" ON public.ai_detections FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)));

-- Manual annotations
CREATE POLICY "Members view annotations" ON public.manual_annotations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pole_photos p WHERE p.id = photo_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Users manage own annotations" ON public.manual_annotations FOR ALL TO authenticated
  USING (created_by = auth.uid()) WITH CHECK (created_by = auth.uid());

-- Measurements
CREATE POLICY "Members view measurements" ON public.measurements FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Members manage measurements" ON public.measurements FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)));

-- Measurement history
CREATE POLICY "Members view history" ON public.measurement_history FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.measurements m JOIN public.poles p ON p.id = m.pole_id WHERE m.id = measurement_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Members insert history" ON public.measurement_history FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.measurements m JOIN public.poles p ON p.id = m.pole_id WHERE m.id = measurement_id AND public.is_company_member(auth.uid(), p.company_id)));

-- Equipment tags
CREATE POLICY "Members view equipment" ON public.equipment_tags FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Members manage equipment" ON public.equipment_tags FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)));

-- Reports
CREATE POLICY "Members view reports" ON public.reports FOR SELECT TO authenticated
  USING (public.is_company_member(auth.uid(), company_id));
CREATE POLICY "Members create reports" ON public.reports FOR INSERT TO authenticated
  WITH CHECK (public.is_company_member(auth.uid(), company_id));
CREATE POLICY "Managers delete reports" ON public.reports FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'project_manager') OR public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'));

-- Notifications
CREATE POLICY "Users view own notifications" ON public.notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Users update own notifications" ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Audit logs
CREATE POLICY "Admins view audit" ON public.audit_logs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'company_admin') OR public.has_role(auth.uid(), 'super_admin'));
CREATE POLICY "Any member inserts audit" ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- GPS records
CREATE POLICY "Members view gps" ON public.gps_records FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.poles p WHERE p.id = pole_id AND public.is_company_member(auth.uid(), p.company_id)));
CREATE POLICY "Members insert gps" ON public.gps_records FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
