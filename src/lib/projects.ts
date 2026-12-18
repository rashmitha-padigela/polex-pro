// Project CRUD + React Query hooks. Projects are owned by the signed-in user.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Division, ProjectStatus, HubDesign } from './project-hub';
import {
  FolderKanban, Zap, Map, Boxes, Ruler, Camera, FileText, Layers,
} from "lucide-react";

export interface Project {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  code: string | null;
  customer: string | null;
  division: Division | null;
  status: ProjectStatus;
}

export const PROJECT_ICONS = {
  folder: FolderKanban,
  bolt: Zap,
  map: Map,
  boxes: Boxes,
  ruler: Ruler,
  camera: Camera,
  file: FileText,
  layers: Layers,
} as const;

export type ProjectIconKey = keyof typeof PROJECT_ICONS;

export const PROJECT_COLORS = [
  "#2563eb", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#64748b",
];

export function projectIcon(key: string | null | undefined) {
  return PROJECT_ICONS[(key ?? "folder") as ProjectIconKey] ?? FolderKanban;
}

const SELECT = "id, name, description, color, icon, created_at, updated_at, created_by, code, customer, division, status";

export function useProjects() {
  return useQuery({
    queryKey: ["projects"],
    staleTime: 30_000,
    queryFn: async (): Promise<Project[]> => {
      const { data, error } = await supabase
        .from("projects")
        .select(SELECT)
        .order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Project[];
    },
  });
}

export function useProject(id: string | undefined) {
  return useQuery({
    queryKey: ["project", id],
    enabled: !!id,
    queryFn: async (): Promise<Project | null> => {
      if (!id) return null;
      const { data, error } = await supabase
        .from("projects")
        .select(SELECT)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as Project | null;
    },
  });
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  code?: string;
  customer?: string;
  division?: Division | null;
  status?: ProjectStatus;
  design?: HubDesign;
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateProjectInput): Promise<Project> => {
      const name = input.name.trim();
      if (!name) throw new Error("Project name is required.");
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) throw new Error("You must be signed in to create a project.");

      const { data, error } = await supabase
        .from("projects")
        .insert({
          name,
          description: input.description?.trim() || null,
          color: input.color ?? null,
          icon: input.icon ?? null,
          created_by: uid,
          code: input.code?.trim() || null,
          customer: input.customer?.trim() || null,
          division: input.division ?? null,
          status: input.status ?? 'planning',
        })
        .select(SELECT)
        .single();

      if (error) {
        if (error.code === "23505") throw new Error("You already have a project with that name.");
        throw new Error(error.message);
      }
      if (input.design) {
        const snapshot = { ...input.design, savedAt: Date.now() };
        const { error: saveError } = await supabase.from('project_designs').insert({ project_id: data.id, data: JSON.parse(JSON.stringify(snapshot)), saved_by: uid });
        if (saveError) {
          const { error: rollbackError } = await supabase.from('projects').delete().eq('id', data.id);
          throw new Error(`Design import failed: ${saveError.message}${rollbackError ? '. Empty project retained; retry from Projects.' : '. No project was created.'}`);
        }
        try { localStorage.setItem(`pd:design:${data.id}`, JSON.stringify(snapshot)); } catch { /* cloud copy saved */ }
      }
      return data as Project;
    },
    onSuccess: (project) => {
      qc.setQueryData<Project[]>(["projects"], (prev) =>
        [...(prev ?? []), project].sort((a, b) => a.name.localeCompare(b.name)),
      );
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, design: _design, ...patch }: Partial<CreateProjectInput> & { id: string }) => {
      const { data, error } = await supabase
        .from("projects")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select(SELECT)
        .single();
      if (error) {
        if (error.code === "23505") throw new Error("You already have a project with that name.");
        throw new Error(error.message);
      }
      return data as Project;
    },
    onSuccess: (project) => {
      qc.setQueryData(["project", project.id], project);
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

/** Permanently deletes a project (and its saved design) — confirm first. */
export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("projects").delete().eq("id", id);
      if (error) throw new Error(error.message);
      try { window.localStorage.removeItem(`pd:design:${id}`); } catch { /* ignore */ }
      return id;
    },
    onSuccess: (id) => {
      qc.setQueryData<Project[]>(["projects"], (prev) => (prev ?? []).filter((p) => p.id !== id));
      qc.removeQueries({ queryKey: ["project", id] });
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

