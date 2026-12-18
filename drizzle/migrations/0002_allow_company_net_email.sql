CREATE OR REPLACE FUNCTION public.company_otp_access() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
 SELECT coalesce(
   auth.uid() IS NOT NULL
   AND lower(coalesce(auth.jwt()->>'email','')) ~ '^[^[:space:]@]+@spatialalphabet[.](com|net)$'
   AND coalesce((auth.jwt()->>'is_anonymous')::boolean,false) = false
   AND jsonb_typeof(auth.jwt()->'amr') = 'array'
   AND jsonb_array_length(auth.jwt()->'amr') > 0
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(auth.jwt()->'amr') a WHERE a->>'method' IS DISTINCT FROM 'otp' OR coalesce((a->>'timestamp')::bigint,0) < 1793241900)
 ,false);
$$;
REVOKE ALL ON FUNCTION public.company_otp_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.company_otp_access() TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.enforce_company_email_signup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF new.email IS NULL OR lower(new.email) !~ '^[^[:space:]@]+@spatialalphabet[.](com|net)$' THEN RAISE EXCEPTION 'Only spatialalphabet.com or spatialalphabet.net company email addresses are permitted'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.enforce_company_email_signup() FROM PUBLIC;