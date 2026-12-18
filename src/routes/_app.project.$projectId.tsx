// Project workspace: title, description and project-scoped content area.
// Edits to the title/description autosave after a short debounce.

import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { projectIcon, useProject, useUpdateProject } from "@/lib/projects";
import { DeleteProjectDialog } from "@/components/projects/DeleteProjectDialog";
import { Card, EmptyState } from "@/components/ui-kit";
import { PanelShell } from "@/components/PanelShell";
import { Loader2, FolderKanban, Zap, Boxes, Map as MapIcon, FileText, Check, Trash2 } from "lucide-react";

export const Route = createFileRoute("/_app/project/$projectId")({
  head: () => ({
    meta: [
      { title: "Project workspace — POLE X PRO" },
      { name: "description", content: "Dedicated workspace for a utility engineering project with its own poles, files and reports." },
      { property: "og:title", content: "Project workspace — POLE X PRO" },
      { property: "og:description", content: "Dedicated workspace for a utility engineering project with its own poles, files and reports." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ProjectWorkspace,
  errorComponent: ({ error }) => <div role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : String(error)}</div>,
  notFoundComponent: () => <div className="text-sm text-muted-foreground">Project not found.</div>,
});

function ProjectWorkspace() {
  const { projectId } = Route.useParams();
  const { data: project, isLoading } = useProject(projectId);
  const update = useUpdateProject();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);


  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saved, setSaved] = useState(false);
  const hydrated = useRef<string | null>(null);

  // Remember which project the designer / sheets should load and save against.
  useEffect(() => {
    if (project) {
      try { window.localStorage.setItem("pd:activeProject", project.id); } catch { /* ignore */ }
    }
  }, [project]);

  useEffect(() => {
    if (project && hydrated.current !== project.id) {
      hydrated.current = project.id;
      setName(project.name);
      setDescription(project.description ?? "");
    }
  }, [project]);

  useEffect(() => {
    if (!project || hydrated.current !== project.id) return;
    if (name === project.name && description === (project.description ?? "")) return;
    const t = setTimeout(async () => {
      if (!name.trim()) return;
      try {
        await update.mutateAsync({ id: project.id, name, description });
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Autosave failed");
      }
    }, 700);
    return () => clearTimeout(t);
  }, [name, description, project, update]);

  if (isLoading) {
    return (
      <div className="grid place-items-center py-24 text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!project) {
    return (
      <EmptyState
        icon={FolderKanban}
        title="Project not found"
        description="This project may have been deleted or belongs to another account."
        action={<Link to="/projects" className="text-sm font-medium text-primary">Back to projects</Link>}
      />
    );
  }

  const Icon = projectIcon(project.icon);

  return (
    <div className="animate-in fade-in duration-200">
      <div className="flex items-start gap-4 mb-6">
        <div
          className="grid place-items-center w-12 h-12 rounded-xl shrink-0"
          style={{ backgroundColor: project.color ? `${project.color}1f` : "var(--accent)", color: project.color ?? "var(--primary)" }}
        >
          <Icon className="w-6 h-6" />
        </div>
        <div className="flex-1 min-w-0">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-transparent text-2xl lg:text-3xl font-semibold tracking-tight focus:outline-none"
            aria-label="Project name"
          />
          <textarea
            value={description}
            rows={2}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add a description…"
            className="mt-1 w-full resize-none bg-transparent text-sm text-muted-foreground focus:outline-none"
            aria-label="Project description"
          />
        </div>
        <div className="flex items-center gap-2 pt-2">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            {update.isPending ? (
              <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</>
            ) : saved ? (
              <><Check className="w-3.5 h-3.5 text-success" /> Saved</>
            ) : (
              <>Updated {new Date(project.updated_at).toLocaleDateString()}</>
            )}
          </div>
          <button
            onClick={() => setDeleting(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete
          </button>
        </div>
      </div>

      <DeleteProjectDialog
        project={deleting ? project : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => navigate({ to: "/projects" })}
      />


      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <PanelShell title="Workspace" className="lg:col-span-2 min-h-[320px]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <WorkspaceLink to="/pole-designer" icon={Zap} label="Pole Designer" hint="Design and analyse structures" />
            <WorkspaceLink to="/poles" icon={Boxes} label="Pole Inventory" hint="Structures in this project" />
            <WorkspaceLink to="/map" icon={MapIcon} label="GIS Map" hint="Spatial view and imports" />
            <WorkspaceLink to="/reports" icon={FileText} label="Reports" hint="NESC and profile sheets" />
          </div>
        </PanelShell>

        <PanelShell title="Details">
          <dl className="space-y-3 text-sm">
            <Detail label="Project ID" value={project.id} mono />
            <Detail label="Created" value={new Date(project.created_at).toLocaleString()} />
            <Detail label="Last updated" value={new Date(project.updated_at).toLocaleString()} />
          </dl>
        </PanelShell>
      </div>
    </div>
  );
}

function WorkspaceLink({
  to, icon: Icon, label, hint,
}: { to: string; icon: React.ComponentType<{ className?: string }>; label: string; hint: string }) {
  return (
    <Link to={to} className="block">
      <Card className="p-4 hover:shadow-elevation-2 transition-shadow">
        <div className="flex items-center gap-3">
          <Icon className="w-5 h-5 text-primary" />
          <div>
            <div className="text-sm font-medium">{label}</div>
            <div className="text-xs text-muted-foreground">{hint}</div>
          </div>
        </div>
      </Card>
    </Link>
  );
}

function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={mono ? "text-xs font-mono break-all" : "text-sm"}>{value}</dd>
    </div>
  );
}
