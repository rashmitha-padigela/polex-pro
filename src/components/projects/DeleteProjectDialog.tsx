// Confirmation dialog for permanently deleting a project.
// Requires the user to acknowledge before the destructive action runs.

import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { useDeleteProject, type Project } from "@/lib/projects";

interface Props {
  project: Project | null;
  onClose: () => void;
  onDeleted?: (id: string) => void;
}

export function DeleteProjectDialog({ project, onClose, onDeleted }: Props) {
  const del = useDeleteProject();

  useEffect(() => {
    if (!project) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [project, onClose]);

  if (!project) return null;

  async function confirm() {
    if (!project) return;
    try {
      await del.mutateAsync(project.id);
      toast.success(`Project “${project.name}” deleted`);
      onDeleted?.(project.id);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete project.");
    }
  }

  return (
    <div className="fixed inset-0 z-[90] grid place-items-center p-4" role="alertdialog" aria-modal="true">
      <div className="absolute inset-0 bg-foreground/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-elevation-3 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start gap-3">
          <div className="grid place-items-center w-9 h-9 rounded-lg bg-destructive/10 text-destructive shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">Delete “{project.name}”?</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              This permanently removes the project and its saved design. Other projects are not affected.
              This cannot be undone.
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3.5 py-2 text-sm font-medium text-muted-foreground hover:bg-accent">
            Cancel
          </button>
          <button
            onClick={confirm}
            disabled={del.isPending}
            className="rounded-lg bg-destructive px-3.5 py-2 text-sm font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-60"
          >
            {del.isPending ? "Deleting…" : "Delete project"}
          </button>
        </div>
      </div>
    </div>
  );
}
