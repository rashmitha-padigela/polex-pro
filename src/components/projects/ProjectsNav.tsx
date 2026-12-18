// Sidebar saved-project section: create button, live list, active highlight.

import { useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Plus, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { projectIcon, useProjects } from "@/lib/projects";
import { CreateProjectDialog } from "./CreateProjectDialog";

export function ProjectsNav({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: projects, isLoading } = useProjects();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="mt-5 border-t border-sidebar-border pt-4">
      <div className={cn("mb-2 flex items-center gap-2 px-3", collapsed && "justify-center px-0")}>
        {!collapsed && (
          <span className="flex-1 font-mono text-[9px] font-medium uppercase tracking-[0.16em] text-sidebar-foreground/40">
            Saved projects
          </span>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Create project"
          aria-label="Create project"
          className="grid h-6 w-6 place-items-center rounded-md border border-sidebar-border text-sidebar-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-sidebar-primary"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {isLoading ? (
        <div className={cn("flex items-center gap-2 px-3 py-2 text-xs text-sidebar-foreground/45", collapsed && "justify-center px-0")}>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {!collapsed && "Loading…"}
        </div>
      ) : projects && projects.length > 0 ? (
        <div className="space-y-1">
          {projects.map((project) => {
            const Icon = projectIcon(project.icon);
            const to = `/project/${project.id}`;
            const active = pathname === to;
            return (
              <Link
                key={project.id}
                to={to}
                onClick={onNavigate}
                title={project.name}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center gap-3 rounded-md px-3 text-xs font-medium transition-colors",
                  collapsed && "justify-center px-0",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/55 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon className="h-[17px] w-[17px] shrink-0" style={{ color: project.color ?? undefined }} />
                {!collapsed && <span className="truncate">{project.name}</span>}
              </Link>
            );
          })}
        </div>
      ) : (
        !collapsed && (
          <p className="px-3 py-2 text-[11px] leading-5 text-sidebar-foreground/40">
            No saved projects yet.<br />Select + to create one.
          </p>
        )
      )}

      <CreateProjectDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
