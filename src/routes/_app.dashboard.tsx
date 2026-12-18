import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, StatCard, EmptyState, StatusChip } from "@/components/ui-kit";
import { PanelShell } from "@/components/PanelShell";
import { PoleXLogo } from "@/components/brand/PoleXLogo";
import {
  Plus, FolderKanban, Camera, Ruler, ScanEye, Boxes, ArrowUpRight,
  ArrowRight, Zap, Map as MapIcon, Cable, RadioTower, Waypoints,
} from "lucide-react";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — POLE X PRO" },
      { name: "description", content: "Utility engineering operations dashboard for projects, poles, field captures, and engineering reviews." },
      { property: "og:title", content: "Dashboard — POLE X PRO" },
      { property: "og:description", content: "Utility engineering operations dashboard for projects, poles, field captures, and engineering reviews." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

const divisions = [
  { label: "Distribution", detail: "Network & pole design", icon: Cable, color: "text-division-distribution" },
  { label: "Transmission", detail: "Structure engineering", icon: RadioTower, color: "text-division-transmission" },
  { label: "Communication", detail: "Connected asset records", icon: Waypoints, color: "text-division-communication" },
];

function Dashboard() {
  const { data: stats } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => {
      const [projects, poles, photos, analyses] = await Promise.all([
        supabase.from("projects").select("id", { count: "exact", head: true }),
        supabase.from("poles").select("id", { count: "exact", head: true }),
        supabase.from("pole_photos").select("id", { count: "exact", head: true }),
        supabase.from("photo_analysis").select("id", { count: "exact", head: true }).eq("status", "pending"),
      ]);
      return {
        projects: projects.count ?? 0,
        poles: poles.count ?? 0,
        photos: photos.count ?? 0,
        pending: analyses.count ?? 0,
      };
    },
  });

  const { data: recentProjects } = useQuery({
    queryKey: ["recent-projects"],
    queryFn: async () => {
      const { data } = await supabase
        .from("projects")
        .select("id, name, customer, status, updated_at")
        .order("updated_at", { ascending: false })
        .limit(5);
      return data ?? [];
    },
  });

  return (
    <div>
      <PageHeader
        eyebrow="Operations / Overview"
        title="Network operations"
        description="A unified view of your utility projects, field assets, and engineering review pipeline."
        action={
          <Link
            to="/projects"
            className="inline-flex h-10 items-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-[background-color,box-shadow,transform] hover:bg-primary-hover hover:shadow-elevation-2 active:translate-y-px"
          >
            <Plus className="h-4 w-4" /> New project
          </Link>
        }
      />

      <section className="engineering-grid-inverse relative mb-6 overflow-hidden rounded-2xl border border-sidebar-border bg-sidebar text-sidebar-foreground shadow-elevation-2">
        <div className="relative grid gap-8 p-6 sm:p-8 lg:grid-cols-[1.25fr_1fr] lg:items-center lg:p-9">
          <div>
            <div className="mb-5 font-mono text-[9px] uppercase tracking-[0.18em] text-sidebar-foreground/45">Integrated utility engineering</div>
            <PoleXLogo inverse size="lg" />
            <h2 className="mt-7 max-w-xl font-display text-2xl font-semibold leading-tight tracking-[-0.035em] sm:text-3xl">
              Design with coordinates.<br />Deliver with confidence.
            </h2>
            <p className="mt-3 max-w-lg text-sm leading-6 text-sidebar-foreground/60">
              Move from field evidence and geospatial data to structure design, engineering checks, and professional deliverables in one workspace.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/pole-designer" className="inline-flex h-10 items-center gap-2 rounded-md bg-sidebar-primary px-4 text-xs font-semibold text-sidebar-primary-foreground transition-[background-color,transform] hover:bg-brand active:translate-y-px">
                <Zap className="h-4 w-4" /> Open Create Pole <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link to="/map" className="inline-flex h-10 items-center gap-2 rounded-md border border-sidebar-border bg-sidebar-accent/45 px-4 text-xs font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent">
                <MapIcon className="h-4 w-4" /> Explore GIS map
              </Link>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-1">
            {divisions.map((division, index) => {
              const Icon = division.icon;
              return (
                <div key={division.label} className="flex items-center gap-3 rounded-lg border border-sidebar-border bg-sidebar-accent/45 p-3.5 backdrop-blur-sm">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-sidebar-border bg-sidebar/40">
                    <Icon className={`h-4 w-4 ${division.color}`} />
                  </span>
                  <div className="min-w-0">
                    <div className="font-display text-xs font-semibold">{division.label}</div>
                    <div className="mt-0.5 text-[10px] text-sidebar-foreground/45">{division.detail}</div>
                  </div>
                  <span className="ml-auto font-mono text-[9px] text-sidebar-foreground/25">0{index + 1}</span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Active Projects" value={stats?.projects ?? 0} hint="Across your workspace" icon={FolderKanban} />
        <StatCard label="Poles Tracked" value={stats?.poles ?? 0} hint="Inspected and queued" icon={Boxes} />
        <StatCard label="Field Photos" value={stats?.photos ?? 0} hint="Uploaded to platform" icon={Camera} />
        <StatCard label="Pending Review" value={stats?.pending ?? 0} hint="Awaiting an engineer" tone="warning" icon={ScanEye} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <PanelShell className="lg:col-span-2" title={<span>Recent projects <span className="ml-2 font-mono text-[9px] font-normal uppercase tracking-wider text-muted-foreground">Last updated</span></span>} actions={
          <Link to="/projects" className="mr-1 inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-wide text-primary hover:underline">
            View all <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        }>
          {recentProjects && recentProjects.length > 0 ? (
            <div className="-mx-1 divide-y divide-border">
              {recentProjects.map((project) => (
                <Link key={project.id} to="/project/$projectId" params={{ projectId: project.id }} className="group flex items-center justify-between gap-4 rounded-md px-2 py-3.5 transition-colors hover:bg-accent/60">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border bg-muted/55 text-primary">
                      <FolderKanban className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium group-hover:text-primary">{project.name}</div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">{project.customer ?? "No customer assigned"}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <StatusChip tone={project.status === "active" ? "success" : "default"}>{project.status}</StatusChip>
                    <ArrowUpRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" />
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={FolderKanban}
              title="No projects yet"
              description="Create your first project to start tracking pole inspections and engineering analyses."
            />
          )}
        </PanelShell>

        <PanelShell title="Quick actions">
          <div className="space-y-2">
            {[
              { to: "/pole-designer", label: "Create pole design", icon: Zap },
              { to: "/capture", label: "Capture pole photo", icon: Camera },
              { to: "/analysis", label: "Review photo analyses", icon: ScanEye },
              { to: "/measurements", label: "Open measurements", icon: Ruler },
              { to: "/poles", label: "Browse pole inventory", icon: Boxes },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <Link
                  key={action.to}
                  to={action.to}
                  className="group flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2.5 text-sm font-medium transition-[background-color,border-color] hover:border-primary/25 hover:bg-accent/70"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-md bg-accent text-primary">
                    <Icon className="h-4 w-4" />
                  </span>
                  {action.label}
                  <ArrowRight className="ml-auto h-3.5 w-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </Link>
              );
            })}
          </div>
        </PanelShell>
      </div>
    </div>
  );
}
