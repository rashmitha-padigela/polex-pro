import { createFileRoute, Outlet, redirect, Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  LayoutDashboard, FolderKanban, Camera, Map as MapIcon, User, Menu, X, LogOut,
  FileText, Bell, Settings, HelpCircle, Zap,
  PanelLeftClose, PanelLeftOpen, Puzzle, Library, ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { ProjectsNav } from "@/components/projects/ProjectsNav";
import { getCompanyUser } from "@/lib/company-session";
import { useQueryClient } from "@tanstack/react-query";
import { PoleXLogo } from "@/components/brand/PoleXLogo";
import { ThemeToggle } from "@/components/brand/ThemeToggle";

export const Route = createFileRoute("/_app")({
  ssr: false,
  beforeLoad: async () => {
    const user = await getCompanyUser();
    if (!user) throw redirect({ to: "/auth" });
    return { userId: user.id };
  },
  component: AppLayout,
});

type NavItem = { to: string; label: string; icon: React.ComponentType<{ className?: string }>; accent?: boolean; match?: string[] };
type NavSection = { label: string; items: NavItem[] };

const primaryNav: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/projects", label: "Projects", icon: FolderKanban },
  { to: "/capture", label: "Capture", icon: Camera, accent: true },
  { to: "/map", label: "Map", icon: MapIcon },
  { to: "/profile", label: "Profile", icon: User },
];

const navSections: NavSection[] = [
  {
    label: "Workspace",
    items: [
      { to: "/projects", label: "Projects", icon: FolderKanban, match: ["/projects", "/project/", "/dashboard", "/pole-designer"] },
    ],
  },
  {
    label: "Engineering",
    items: [
      { to: "/corridor", label: "Smart Corridor", icon: Zap },
      { to: "/reports", label: "Reports", icon: FileText },
      { to: "/library", label: "Engineering Library", icon: Library },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/profile", label: "Profile", icon: User },
      { to: "/settings", label: "Settings", icon: Settings },
      { to: "/notifications", label: "Notifications", icon: Bell },
      { to: "/help", label: "Help & Documentation", icon: HelpCircle },
    ],
  },
];

const allNavItems = navSections.flatMap((section) => section.items);
const SIDEBAR_KEY = "sidebar:collapsed";

function NavigationSections({ collapsed, pathname, onNavigate }: { collapsed: boolean; pathname: string; onNavigate?: () => void }) {
  return (
    <div className="space-y-5">
      {navSections.map((section) => (
        <div key={section.label}>
          {!collapsed && (
            <div className="mb-2 px-3 font-mono text-[9px] font-medium uppercase tracking-[0.16em] text-sidebar-foreground/40">
              {section.label}
            </div>
          )}
          {collapsed && <div className="mx-auto mb-2 h-px w-5 bg-sidebar-border" />}
          <div className="space-y-1">
            {section.items.map((item) => {
              const active = (item.match ?? [item.to]).some((m) => pathname.startsWith(m));
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex h-9 items-center gap-3 rounded-md px-3 text-[12px] font-medium transition-[background-color,color] duration-150",
                    collapsed && "justify-center px-0",
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/62 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                  )}
                >
                  {active && <span className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 bg-sidebar-primary" />}
                  <Icon className={cn("h-[17px] w-[17px] shrink-0", active && "text-sidebar-primary")} />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                  {!collapsed && active && <ChevronRight className="ml-auto h-3.5 w-3.5 text-sidebar-foreground/35" />}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function AppLayout() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isDesigner = pathname.startsWith("/pole-designer");
  const sidebarCollapsed = isDesigner || collapsed;

  useEffect(() => {
    setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1");
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  function toggleCollapsed() {
    setCollapsed((value) => {
      localStorage.setItem(SIDEBAR_KEY, value ? "0" : "1");
      return !value;
    });
  }

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    toast.success("Signed out");
    navigate({ to: "/auth", replace: true });
  }

  const current = allNavItems.find((item) => pathname.startsWith(item.to)) ?? allNavItems[0];
  const currentSection = navSections.find((section) => section.items.some((item) => item.to === current.to))?.label ?? "Workspace";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside
        className={cn(
          "app-sidebar fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-sidebar-border text-sidebar-foreground transition-[width] duration-200 ease-out lg:flex",
          sidebarCollapsed ? (isDesigner ? "w-12" : "w-[72px]") : "w-[264px]",
        )}
      >
        <div className={cn("flex shrink-0 items-center border-b border-sidebar-border", isDesigner ? "h-9 justify-center px-1" : "h-[88px]", sidebarCollapsed ? "justify-center px-3" : "px-5")}>
          {sidebarCollapsed ? (
            <PoleXLogo variant="mark" inverse emblemClassName={isDesigner ? "h-7" : "h-11"} />
          ) : (
            <PoleXLogo inverse />
          )}
        </div>
        <nav aria-label="Primary navigation" className={cn("flex-1 overflow-y-auto overflow-x-hidden", isDesigner ? "p-1" : "px-3 py-4")}>
          <NavigationSections collapsed={sidebarCollapsed} pathname={pathname} />
          <ProjectsNav collapsed={sidebarCollapsed} />
        </nav>
        <div className={cn("shrink-0 border-t border-sidebar-border", isDesigner ? "p-1" : "p-3")}>
          {!sidebarCollapsed && (
            <div className="mb-3 px-3 font-mono text-[8px] uppercase leading-4 tracking-[0.13em] text-sidebar-foreground/35">
              Spatial Alphabet<br />Company workspace
            </div>
          )}
          <button
            onClick={() => { if (isDesigner) setDrawerOpen(true); else toggleCollapsed(); }}
            title={isDesigner ? "Open navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={isDesigner ? "Open navigation" : collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(
              "flex h-9 w-full items-center gap-3 rounded-md px-3 text-xs font-medium text-sidebar-foreground/55 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              sidebarCollapsed && "justify-center px-0",
            )}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-[17px] w-[17px]" /> : <PanelLeftClose className="h-[17px] w-[17px]" />}
            {!sidebarCollapsed && "Collapse navigation"}
          </button>
          <button
            onClick={handleSignOut}
            title={sidebarCollapsed ? "Sign out" : undefined}
            className={cn(
              "mt-1 flex h-9 w-full items-center gap-3 rounded-md px-3 text-xs font-medium text-sidebar-foreground/55 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              sidebarCollapsed && "justify-center px-0",
            )}
          >
            <LogOut className="h-[17px] w-[17px]" />
            {!sidebarCollapsed && "Sign out"}
          </button>
        </div>
      </aside>

      {drawerOpen && (
        <div className={cn("fixed inset-0 z-50", !isDesigner && "lg:hidden")}>
          <button className="absolute inset-0 bg-sidebar/70 backdrop-blur-sm" aria-label="Close navigation" onClick={() => setDrawerOpen(false)} />
          <aside className="app-sidebar absolute inset-y-0 left-0 flex w-[300px] max-w-[88vw] flex-col border-r border-sidebar-border text-sidebar-foreground shadow-elevation-3">
            <div className="flex h-[88px] items-center justify-between border-b border-sidebar-border px-5">
              <PoleXLogo inverse />
              <button onClick={() => setDrawerOpen(false)} className="rounded-md p-2 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground" aria-label="Close navigation">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="flex-1 overflow-y-auto px-3 py-4">
              <NavigationSections collapsed={false} pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
              <ProjectsNav onNavigate={() => setDrawerOpen(false)} />
              <button
                onClick={handleSignOut}
                className="mt-5 flex h-10 w-full items-center gap-3 rounded-md px-3 text-xs font-medium text-sidebar-foreground/60 hover:bg-sidebar-accent"
              >
                <LogOut className="h-[17px] w-[17px]" />
                Sign out
              </button>
            </nav>
          </aside>
        </div>
      )}

      <div className={cn("flex flex-col transition-[padding] duration-200 ease-out", isDesigner ? "h-dvh overflow-clip lg:pl-12" : "min-h-screen", !isDesigner && (collapsed ? "lg:pl-[72px]" : "lg:pl-[264px]"))}>
        <header className={cn("sticky top-0 z-30 flex shrink-0 items-center gap-3 border-b border-border bg-surface/90 backdrop-blur-xl", isDesigner ? "h-8 px-2 lg:hidden" : "h-16 px-4 lg:px-7")}>
          <button className="-ml-2 rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
              <span>POLE X PRO</span><ChevronRight className="h-3 w-3" /><span>{currentSection}</span>
            </div>
            <div className="mt-0.5 truncate font-display text-sm font-semibold tracking-[-0.015em] text-foreground">{current.label}</div>
          </div>
          {!isDesigner && (
            <div className="hidden items-center gap-2 rounded-md border border-border bg-muted/45 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-muted-foreground md:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              Engineering workspace
            </div>
          )}
          <ThemeToggle className={isDesigner ? "h-7 w-7" : "h-9 w-9"} />
          <Link
            to="/notifications"
            aria-label="Notifications"
            className={cn("grid place-items-center rounded-md border border-border text-muted-foreground transition-colors hover:border-primary/25 hover:bg-accent hover:text-foreground", isDesigner ? "h-7 w-7" : "h-9 w-9")}
          >
            <Bell className="h-[18px] w-[18px]" />
          </Link>
        </header>

        <main className={cn("flex-1", isDesigner ? "flex min-h-0 flex-col overflow-clip" : "px-4 py-7 pb-24 sm:px-6 lg:px-8 lg:pb-9")}>
          {isDesigner ? <Outlet /> : <div className="mx-auto w-full max-w-[1600px]"><Outlet /></div>}
        </main>
      </div>

      <nav aria-label="Mobile primary navigation" className={cn("fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden", isDesigner && "hidden")}>
        <div className="grid grid-cols-5">
          {primaryNav.map((item) => {
            const active = (item.match ?? [item.to]).some((m) => pathname.startsWith(m));
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="relative flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-medium"
              >
                {active && !item.accent && <span className="absolute top-0 h-0.5 w-7 bg-brand" />}
                {item.accent ? (
                  <span className="-mt-5 grid h-11 w-11 place-items-center rounded-xl border-4 border-background bg-primary text-primary-foreground shadow-elevation-2">
                    <Icon className="h-5 w-5" />
                  </span>
                ) : (
                  <Icon className={cn("h-5 w-5", active ? "text-primary" : "text-muted-foreground")} />
                )}
                <span className={active ? "text-primary" : "text-muted-foreground"}>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
