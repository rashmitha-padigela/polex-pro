// Manual + automatic saving for the pole designer.
//
// Every design is stored twice: a debounced write to `project_designs` in the
// backend (when a project is active) and a local mirror so a refresh or crash
// never loses work — even offline. Failed autosaves keep the pending payload
// and surface the error instead of silently dropping edits.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

const AUTOSAVE_MS = 4000;
const localKey = (projectId: string | null) => `pd:design:${projectId ?? "scratch"}`;

export interface DesignPersistence {
  state: SaveState;
  lastSavedAt: number | null;
  error: string | null;
  saveNow: () => Promise<void>;
  /** Locally-cached / backend design loaded for the active project (once). */
  loaded: unknown | null;
  loading: boolean;
}

export function readLocalDesign(projectId: string | null): unknown | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(localKey(projectId));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

/** Write the local mirror (same key the loader reads). */
export function writeLocalDesign(projectId: string | null, payload: string) {
  try { window.localStorage.setItem(localKey(projectId), payload); } catch { /* quota — ignore */ }
}

export function useDesignPersistence(
  projectId: string | null,
  snapshot: unknown,
  opts?: { autoSave?: boolean },
): DesignPersistence {
  const autoSave = opts?.autoSave ?? true;
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<unknown | null>(null);
  const [loading, setLoading] = useState(!!projectId);
  const savedRef = useRef<string | null>(null);

  const serialized = useMemo(() => {
    try { return JSON.stringify(snapshot); } catch { return null; }
  }, [snapshot]);

  // ---- initial load -------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const local = readLocalDesign(projectId);
    if (!projectId) { setLoaded(local); setLoading(false); return; }
    setLoading(true);
    (async () => {
      const { data, error: e } = await supabase
        .from("project_designs")
        .select("data, updated_at")
        .eq("project_id", projectId)
        .maybeSingle();
      if (cancelled) return;
      if (e) { setLoaded(local); setLoading(false); return; }
      const remote = (data?.data ?? null) as unknown;
      // Prefer whichever copy is newest; the local mirror wins on a crash.
      const localTs = (local as { savedAt?: number } | null)?.savedAt ?? 0;
      const remoteTs = data?.updated_at ? Date.parse(data.updated_at) : 0;
      setLoaded(localTs > remoteTs ? local ?? remote : remote ?? local);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  const persist = useCallback(async (payload: string) => {
    setState("saving");
    setError(null);
    // Local mirror first — this must never fail the save.
    writeLocalDesign(projectId, payload);

    if (!projectId) {
      savedRef.current = payload;
      setState("saved");
      setLastSavedAt(Date.now());
      return;
    }

    const { data: auth } = await supabase.auth.getUser();
    const { error: e } = await supabase
      .from("project_designs")
      .upsert(
        {
          project_id: projectId,
          data: JSON.parse(payload),
          saved_by: auth.user?.id ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "project_id" },
      );

    if (e) {
      setState("error");
      setError(e.message);
      return;
    }
    savedRef.current = payload;
    setState("saved");
    setLastSavedAt(Date.now());
  }, [projectId]);

  const saveNow = useCallback(async () => {
    if (!serialized) return;
    await persist(serialized);
  }, [serialized, persist]);

  // ---- dirty tracking + debounced autosave --------------------------------
  useEffect(() => {
    if (!serialized || loading) return;
    if (savedRef.current === null) { savedRef.current = serialized; return; }
    if (savedRef.current === serialized) return;
    setState((s) => (s === "saving" ? s : "dirty"));
    if (!autoSave) return;
    const t = setTimeout(() => { void persist(serialized); }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [serialized, autoSave, persist, loading]);

  // Warn on unload while unsaved, and flush the local mirror.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (savedRef.current === serialized || !serialized) return;
      try { window.localStorage.setItem(localKey(projectId), serialized); } catch { /* ignore */ }
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [serialized, projectId]);

  return { state, lastSavedAt, error, saveNow, loaded, loading };
}
