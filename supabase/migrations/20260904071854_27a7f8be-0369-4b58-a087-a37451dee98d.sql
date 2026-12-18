DROP INDEX IF EXISTS public.ocalc_catalog_items_version_guid_key;
ALTER TABLE public.ocalc_catalog_items
  ADD CONSTRAINT ocalc_catalog_items_version_guid_key UNIQUE (version_id, guid);