// Project CRS configuration, grid shift file uploads, and CRS audit logging.

import { supabase } from "@/integrations/supabase/client";
import type { TransformWarning } from "./api";
import { ensureCrsRegistered } from "./built-in-catalog";

export interface ProjectCrsConfig {
  id: string;
  name: string;
  units: string;
  us_survey_foot: boolean;
  grid_file_id: string | null;
  wkt2: string | null;
  proj4?: string | null;
  category?: string | null;
}

const PROJECT_CRS_STORAGE_KEY = "polex.projectCrs";

export function loadProjectCrsConfig(): ProjectCrsConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PROJECT_CRS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProjectCrsConfig>;
    if (!parsed || typeof parsed.id !== "string" || !parsed.id) return null;
    const cfg: ProjectCrsConfig = {
      id: parsed.id,
      name: typeof parsed.name === "string" ? parsed.name : parsed.id,
      units: typeof parsed.units === "string" ? parsed.units : "metre",
      us_survey_foot: Boolean(parsed.us_survey_foot),
      grid_file_id: typeof parsed.grid_file_id === "string" ? parsed.grid_file_id : null,
      wkt2: typeof parsed.wkt2 === "string" ? parsed.wkt2 : null,
      proj4: typeof parsed.proj4 === "string" ? parsed.proj4 : null,
      category: typeof parsed.category === "string" ? parsed.category : null,
    };
    ensureCrsRegistered(cfg.id, cfg.proj4 || cfg.wkt2, cfg.us_survey_foot);
    return cfg;
  } catch {
    return null;
  }
}

export function saveProjectCrsConfig(config: ProjectCrsConfig | null) {
  if (typeof window === "undefined") return;
  if (!config) {
    window.localStorage.removeItem(PROJECT_CRS_STORAGE_KEY);
    return;
  }
  ensureCrsRegistered(config.id, config.proj4 || config.wkt2, config.us_survey_foot);
  window.localStorage.setItem(PROJECT_CRS_STORAGE_KEY, JSON.stringify(config));
}

export interface UploadedGridFile {
  id: string;
  path: string;
  filename: string;
}

/** Upload an optional grid shift file (e.g. .gsb, .tif, .gtx, .las/.los) to private storage. */
export async function uploadGridShiftFile(file: File): Promise<UploadedGridFile> {
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !userData?.user) {
    throw new Error("Sign in to upload a grid shift file.");
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${userData.user.id}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from("crs-grid-files").upload(path, file, {
    upsert: false,
    contentType: file.type || "application/octet-stream",
  });
  if (error) throw new Error(`Grid file upload failed: ${error.message}`);
  return { id: path, path, filename: file.name };
}

export interface CrsAuditLogInput {
  projectId?: string | null;
  sourceCrs: string;
  targetCrs: string;
  operation: string;
  accuracy_m: number | null;
  gridFiles: string[];
  pointCount: number;
  warnings: TransformWarning[];
}

/** Write a coordinate transformation record to public.crs_audit_logs (best-effort when signed in). */
export async function recordCrsAuditLog(input: CrsAuditLogInput): Promise<{ saved: boolean; error?: string }> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) {
    return { saved: false, error: "Not signed in" };
  }
  const { error } = await supabase.from("crs_audit_logs").insert({
    user_id: userData.user.id,
    project_id: input.projectId ?? null,
    source_crs: input.sourceCrs,
    target_crs: input.targetCrs,
    operation: input.operation,
    accuracy_m: input.accuracy_m,
    grid_files: input.gridFiles,
    point_count: input.pointCount,
    warnings: input.warnings as unknown as never,
  });
  if (error) return { saved: false, error: error.message };
  return { saved: true };
}