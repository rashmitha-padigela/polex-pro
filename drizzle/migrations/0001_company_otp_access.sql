CREATE OR REPLACE FUNCTION public.company_otp_access() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
 SELECT coalesce(
   auth.uid() IS NOT NULL
   AND lower(coalesce(auth.jwt()->>'email','')) ~ '^[^[:space:]@]+@spatialalphabet[.]com$'
   AND coalesce((auth.jwt()->>'is_anonymous')::boolean,false) = false
   AND jsonb_typeof(auth.jwt()->'amr') = 'array'
   AND jsonb_array_length(auth.jwt()->'amr') > 0
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(auth.jwt()->'amr') a WHERE a->>'method' IS DISTINCT FROM 'otp' OR coalesce((a->>'timestamp')::bigint,0) < 1793241900)
 ,false);
$$;
REVOKE ALL ON FUNCTION public.company_otp_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.company_otp_access() TO authenticated, service_role;
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity LOOP
 EXECUTE format('CREATE POLICY company_otp_required ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.company_otp_access())) WITH CHECK ((SELECT public.company_otp_access()))',t.relname);
 EXECUTE format('REVOKE ALL ON public.%I FROM anon',t.relname);
 END LOOP;
END $$;
CREATE POLICY company_otp_storage_required ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.company_otp_access())) WITH CHECK ((SELECT public.company_otp_access()));
CREATE OR REPLACE FUNCTION public.enforce_company_email_signup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF new.email IS NULL OR lower(new.email) !~ '^[^[:space:]@]+@spatialalphabet[.]com$' THEN RAISE EXCEPTION 'Only spatialalphabet.com company email addresses are permitted'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.enforce_company_email_signup() FROM PUBLIC;
CREATE TRIGGER enforce_company_email_signup BEFORE INSERT OR UPDATE OF email ON auth.users FOR EACH ROW EXECUTE FUNCTION public.enforce_company_email_signup();
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT public.company_otp_access() AND _user_id=auth.uid() AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role=_role); $$;
CREATE OR REPLACE FUNCTION public.is_company_member(_user_id uuid, _company_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT public.company_otp_access() AND _user_id=auth.uid() AND EXISTS (SELECT 1 FROM public.profiles WHERE id=_user_id AND company_id=_company_id); $$;
CREATE OR REPLACE FUNCTION public.get_user_company(_user_id uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT company_id FROM public.profiles WHERE id=_user_id AND _user_id=auth.uid() AND public.company_otp_access(); $$;
REVOKE ALL ON FUNCTION public.has_role(uuid,public.app_role), public.is_company_member(uuid,uuid),public.get_user_company(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid,public.app_role), public.is_company_member(uuid,uuid),public.get_user_company(uuid) TO authenticated,service_role;