// Project modal: creates a new project, or edits/renames an existing one
// when a `project` is supplied.

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from '@/components/ui/button';
import { DIVISIONS, PROJECT_STATUSES, type Division, type ProjectStatus } from '@/lib/project-hub';
import {
  PROJECT_COLORS, PROJECT_ICONS, useCreateProject, useUpdateProject,
  type ProjectIconKey, type Project,
} from "@/lib/projects";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated?: (project: Project) => void;
  /** When provided the dialog edits/renames this project instead of creating. */
  project?: Project | null;
}

export function CreateProjectDialog({ open, onClose, onCreated, project }: Props) {
  const editing = !!project;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [code, setCode] = useState('');
  const [customer, setCustomer] = useState('');
  const [division, setDivision] = useState<Division | ''>('');
  const [status, setStatus] = useState<ProjectStatus>('planning');
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [icon, setIcon] = useState<ProjectIconKey>("folder");
  const [error, setError] = useState<string | null>(null);
  const create = useCreateProject();
  const update = useUpdateProject();
  const pending = create.isPending || update.isPending;

  useEffect(() => {
    if (!open) return;
    setName(project?.name ?? "");
    setDescription(project?.description ?? "");
    setCode(project?.code ?? ''); setCustomer(project?.customer ?? '');
    setDivision(project?.division ?? ''); setStatus(project?.status ?? 'planning');
    setColor(project?.color ?? PROJECT_COLORS[0]);
    setIcon((project?.icon as ProjectIconKey) ?? "folder");
    setError(null);
  }, [open, project]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Project name is required.");
      return;
    }
    try {
      if (editing && project) {
        const saved = await update.mutateAsync({ id: project.id, name, description, color, icon, code, customer, division: division || null, status });
        toast.success(`Project “${saved.name}” updated`);
      } else {
        const created = await create.mutateAsync({ name, description, color, icon, code, customer, division: division || null, status });
        toast.success(`Project “${created.name}” created`);
        onCreated?.(created);
      }
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save project.";
      setError(message);
      toast.error(message);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center p-4">
      <div className="absolute inset-0 bg-foreground/40 backdrop-blur-sm animate-in fade-in duration-150" onClick={onClose} />
      <form
        onSubmit={submit}
        role="dialog" aria-modal="true" aria-label={editing ? 'Edit project' : 'Create project'}
        className="relative w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-lg border border-border bg-surface shadow-elevation-3 animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="text-sm font-semibold">{editing ? "Edit project" : "Create project"}</h2>
          <Button type="button" onClick={onClose} className="p-1.5 -mr-1.5 rounded-md hover:bg-accent text-muted-foreground">
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="text-xs font-medium text-muted-foreground" htmlFor="project-name">
              Project name <span className="text-destructive">*</span>
            </label>
            <input
              id="project-name"
              autoFocus
              value={name}
              onChange={(e) => { setName(e.target.value); setError(null); }}
              placeholder="e.g. Riverside Feeder Rebuild"
              className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <label className="text-xs font-medium text-muted-foreground">Project code<input value={code} onChange={e => setCode(e.target.value)} className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" /></label>
            <label className="text-xs font-medium text-muted-foreground">Customer / Utility<input value={customer} onChange={e => setCustomer(e.target.value)} className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" /></label>
            <label className="text-xs font-medium text-muted-foreground">Engineering division<select value={division} onChange={e => setDivision(e.target.value as Division | '')} className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"><option value="">Not specified</option>{Object.entries(DIVISIONS).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
            <label className="text-xs font-medium text-muted-foreground">Status<select value={status} onChange={e => setStatus(e.target.value as ProjectStatus)} className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">{Object.entries(PROJECT_STATUSES).map(([k,v]) => <option key={k} value={k}>{v.label} — {v.phase}</option>)}</select></label>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground" htmlFor="project-desc">Description / Scope notes</label>
            <textarea
              id="project-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional summary of scope, customer, or region."
              className="mt-1.5 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>

          <div>
            <div className="text-xs font-medium text-muted-foreground">Colour</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {PROJECT_COLORS.map((c) => (
                <Button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: c }}
                  className={cn(
                    "w-7 h-7 rounded-full transition-transform",
                    color === c ? "ring-2 ring-offset-2 ring-offset-surface ring-primary scale-110" : "hover:scale-105",
                  )}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-muted-foreground">Icon</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {(Object.keys(PROJECT_ICONS) as ProjectIconKey[]).map((key) => {
                const Icon = PROJECT_ICONS[key];
                return (
                  <Button
                    key={key}
                    type="button"
                    aria-label={`Icon ${key}`}
                    onClick={() => setIcon(key)}
                    className={cn(
                      "grid place-items-center w-9 h-9 rounded-lg border transition-colors",
                      icon === key ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent",
                    )}
                  >
                    <Icon className="w-4 h-4" />
                  </Button>
                );
              })}
            </div>
          </div>

          {error && <div className="text-xs text-destructive">{error}</div>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-4 border-t border-border">
          <Button type="button" onClick={onClose} className="rounded-lg px-3.5 py-2 text-sm font-medium text-muted-foreground hover:bg-accent">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
          >
            {pending ? "Saving…" : editing ? "Save changes" : "Create"}
          </Button>
        </div>
      </form>
    </div>
  );
}
