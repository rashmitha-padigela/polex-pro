-- The extension-owned catalog cannot have RLS changed by the migration role.
-- Remove all client privileges instead; privileged PostGIS operations retain access.
REVOKE ALL PRIVILEGES ON TABLE public.spatial_ref_sys FROM anon, authenticated;