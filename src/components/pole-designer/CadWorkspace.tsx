import { Fragment } from "react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps, type IDockviewPanelHeaderProps, type IDockviewHeaderActionsProps, type SerializedDockview } from "dockview-react";
import { Maximize2, Minimize2, RotateCcw, Sun, Moon, PanelLeftClose, PanelLeftOpen, X, ExternalLink, ArrowLeftToLine, ArrowRightToLine, ArrowDownToLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PoleXLogo } from "@/components/brand/PoleXLogo";
import { cn } from "@/lib/utils";
import { readWorkspaceLayout, workspaceShortcut, WORKSPACE_LAYOUT_KEY, WORKSPACE_PANELS, type WorkspacePanelId } from "./workspace-layout";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";

const Content = createContext<Partial<Record<WorkspacePanelId, ReactNode>>>({});
function Panel({ api }: IDockviewPanelProps) {
  const content = useContext(Content);
  return <div className={cn("cad-panel", api.id === "viewport" ? "cad-viewport" : "cad-tool-panel")} data-workspace-panel={api.id}>{content[api.id as WorkspacePanelId]}</div>;
}
function Tab({ api }: IDockviewPanelHeaderProps) {
  return <div className="flex h-full items-center gap-2 px-2 text-[11px]"><span className="truncate">{WORKSPACE_PANELS.find((p) => p.id === api.id)?.title ?? api.title}</span>{api.id !== "viewport" && <Button variant="ghost" size="icon" className="h-5 w-5" title="Close panel" aria-label={`Close ${WORKSPACE_PANELS.find((p) => p.id === api.id)?.title ?? api.title}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); api.close(); }}><X /></Button>}</div>;
}
function HeaderActions({ activePanel, containerApi }: IDockviewHeaderActionsProps) {
  if (!activePanel || activePanel.id === "viewport") return null;
  const dock = (direction: "left" | "right" | "bottom") => {
    const viewport = containerApi.getPanel("viewport");
    if (viewport) activePanel.api.moveTo({ group: viewport.group, position: direction });
  };
  return <div className="flex items-center">
    <Button size="icon" variant="ghost" className="h-6 w-6" title="Dock left" aria-label="Dock left" onClick={() => dock("left")}><ArrowLeftToLine /></Button>
    <Button size="icon" variant="ghost" className="h-6 w-6" title="Dock right" aria-label="Dock right" onClick={() => dock("right")}><ArrowRightToLine /></Button>
    <Button size="icon" variant="ghost" className="h-6 w-6" title="Dock bottom" aria-label="Dock bottom" onClick={() => dock("bottom")}><ArrowDownToLine /></Button>
    <Button size="icon" variant="ghost" className="h-6 w-6" title="Float panel" aria-label="Float panel" onClick={() => containerApi.addFloatingGroup(activePanel, { x: 60, y: 40, width: 360, height: 440 })}><ExternalLink /></Button>
  </div>;
}
const components = { content: Panel };
const RIBBON = ["File", "GIS & LiDAR", "Analysis", "View"];
/** "File" combines the original Home, Structure and Output tool groups. */
const FILE_GROUPS = ["Home"];

export function CadWorkspace({ panels, ribbon, status }: { panels: Partial<Record<WorkspacePanelId, ReactNode>>; ribbon: Record<string, ReactNode>; status: ReactNode }) {
  const api = useRef<DockviewApi | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const focusRef = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  const [focus, setFocus] = useState(false);
  const [tab, setTab] = useState("File");
  const [dark, setDark] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<WorkspacePanelId | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const leftSnapshot = useRef<SerializedDockview | null>(null);

  const defaultLayout = (dock: DockviewApi) => {
    const viewport = dock.getPanel("viewport");
    dock.exitMaximizedGroup();
    dock.panels.filter((p) => p.id !== "viewport").forEach((p) => dock.removePanel(p));
    if (!viewport) dock.addPanel({ id: "viewport", title: "Design Space", component: "content", renderer: "always" });
    const width = host.current?.clientWidth ?? 1200;
    if (width >= 768) {
      dock.addPanel({ id: "poles", title: "Poles", component: "content", renderer: "always", position: { referencePanel: "viewport", direction: "left" }, initialWidth: width * .16 });
      for (const id of WORKSPACE_PANELS.filter((p) => !["viewport", "poles"].includes(p.id)).map((p) => p.id)) {
        dock.addPanel({ id, title: WORKSPACE_PANELS.find((p) => p.id === id)?.title, component: "content", renderer: "always", position: { referencePanel: "poles", direction: "within" }, inactive: true });
      }
      dock.getPanel("poles")?.api.setActive();
      dock.getPanel("poles")?.group.api.setSize({ width: width * .08 });
    } else {
      for (const panel of WORKSPACE_PANELS.filter((p) => p.id !== "viewport")) dock.addPanel({ id: panel.id, title: panel.title, component: "content", renderer: "always", position: { referencePanel: "viewport", direction: "within" }, inactive: true });
      dock.getPanel("viewport")?.api.setActive();
    }
    focusRef.current = false; setFocus(false); setLeftCollapsed(false); leftSnapshot.current = null;
  };
  const openPanel = (id: WorkspacePanelId) => {
    const dock = api.current;
    if (!dock) return;
    if (focusRef.current) { dock.exitMaximizedGroup(); focusRef.current = false; setFocus(false); }
    const existing = dock.getPanel(id);
    const info = WORKSPACE_PANELS.find((p) => p.id === id);
    if (!info) return;
    if (existing) {
      if (mobile) {
        dock.exitMaximizedGroup();
        dock.addFloatingGroup(existing, { x: 4, y: 4, width: Math.min(380, (host.current?.clientWidth ?? 390) - 8), height: Math.min(460, (host.current?.clientHeight ?? 600) - 8) });
        setMobilePanel(id);
      } else if (info.edge !== "left" && existing.group === dock.getPanel("poles")?.group) {
        const viewport = dock.getPanel("viewport");
        if (viewport) existing.api.moveTo({ group: viewport.group, position: info.edge === "bottom" ? "bottom" : "right" });
      }
      existing.api.setActive(); return;
    }
    // Mobile panels float over the same live viewport, never mounting a second scene.
    if (mobile) {
      const w = host.current?.clientWidth ?? 390;
      dock.addPanel({ id, title: info.title, component: "content", renderer: "always", floating: { x: 4, y: 4, width: Math.min(380, w - 8), height: Math.min(460, (host.current?.clientHeight ?? 600) - 8) } });
      setMobilePanel(id); return;
    }
    const edgePanel = WORKSPACE_PANELS.find((p) => p.id !== "viewport" && p.edge === info.edge && dock.getPanel(p.id));
    dock.addPanel({ id, title: info.title, component: "content", renderer: "always", initialWidth: 300, initialHeight: 160, position: { referencePanel: edgePanel?.id ?? "viewport", direction: edgePanel ? "within" : info.edge === "bottom" ? "below" : info.edge } });
  };
  const toggleFocus = () => {
    const dock = api.current; const viewport = dock?.getPanel("viewport");
    if (!dock || !viewport) return;
    if (focusRef.current) dock.exitMaximizedGroup(); else dock.maximizeGroup(viewport);
    focusRef.current = !focusRef.current; setFocus(focusRef.current);
  };
  useEscapeHandler(ESCAPE_PRIORITY.WORKSPACE, () => {
    if (!focusRef.current) return false;
    toggleFocus();
    return "Exited focus mode";
  });
  const reset = () => { const dock = api.current; if (!dock) return; try { localStorage.removeItem(WORKSPACE_LAYOUT_KEY); } catch { /* storage unavailable */ } defaultLayout(dock); };
  const ready = ({ api: dock }: DockviewReadyEvent) => {
    api.current = dock;
    let restored = false;
    if ((host.current?.clientWidth ?? 0) >= 768) {
      try { const layout = readWorkspaceLayout(localStorage.getItem(WORKSPACE_LAYOUT_KEY)); if (layout) { dock.fromJSON(layout as SerializedDockview); dock.exitMaximizedGroup(); for (const def of WORKSPACE_PANELS) dock.getPanel(def.id)?.api.setTitle(def.title); restored = true; } } catch { /* recover corrupt layouts */ }
    }
    if (!restored) defaultLayout(dock);
    dock.getPanel("viewport")?.api.setTitle("Design Space");
    const listener = dock.onDidLayoutChange(() => {
      if (focusRef.current || (host.current?.clientWidth ?? 0) < 768) return;
      try { localStorage.setItem(WORKSPACE_LAYOUT_KEY, JSON.stringify(dock.toJSON())); } catch { /* quota/private mode */ }
    });
    cleanup.current = () => listener.dispose();
  };
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => {
      setMobile(mq.matches);
      if (mq.matches && api.current) {
        const viewport = api.current.getPanel("viewport");
        if (viewport) {
          api.current.exitMaximizedGroup();
          for (const panel of api.current.panels) {
            if (panel.id !== "viewport") panel.api.moveTo({ group: viewport.group, position: "center" });
          }
          viewport.api.setActive();
        }
      } else if (api.current && !focusRef.current) api.current.exitMaximizedGroup();
    };
    update(); mq.addEventListener("change", update);
    try { const theme = localStorage.getItem("polex:theme"); if (theme) document.documentElement.classList.toggle("dark", theme === "dark"); } catch { /* preserve current theme */ }
    setDark(document.documentElement.classList.contains("dark"));
    return () => { mq.removeEventListener("change", update); cleanup.current?.(); };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const action = workspaceShortcut(e, !!t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]"));
      if (!action || e.repeat) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (action === "focus") toggleFocus(); else reset();
    };
    const show = (e: Event) => { const id = (e as CustomEvent<string>).detail; openPanel((id === "attachments-spans" ? "attachments" : id) as WorkspacePanelId); };
    const legacyKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input,textarea,select,[contenteditable=true]")) return;
      if ((e.ctrlKey || e.metaKey) && ["b", "g"].includes(e.key.toLowerCase())) { e.preventDefault(); openPanel(e.key.toLowerCase() === "b" ? "attachments" : "point-cloud"); }
    };
    window.addEventListener("keydown", key, true); window.addEventListener("keydown", legacyKey);
    window.addEventListener("floating-panel:show", show);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("keydown", legacyKey); window.removeEventListener("floating-panel:show", show); };
  });
  const toggleLeft = () => {
    const dock = api.current; if (!dock) return;
    if (leftCollapsed && leftSnapshot.current) { dock.fromJSON(leftSnapshot.current, { reuseExistingPanels: true }); setLeftCollapsed(false); return; }
    leftSnapshot.current = dock.toJSON();
    const viewport = dock.getPanel("viewport");
    if (viewport) dock.maximizeGroup(viewport);
    setLeftCollapsed(true);
  };
  return <Content.Provider value={panels}><div className={cn("cad-workspace flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-clip", focus && "cad-focus")}>
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-sidebar-border bg-sidebar px-2 text-sidebar-foreground">
      <PoleXLogo variant="compact" inverse className="mr-3 shrink-0" />
      <div className="flex min-w-0 flex-1 overflow-x-auto" role="tablist" aria-label="Ribbon">{RIBBON.map((name) => <Button key={name} role="tab" aria-selected={name === tab} size="sm" variant="ghost" className={cn("h-8 rounded-none border-b-2 border-transparent px-3 font-mono text-[10px] tracking-wide text-sidebar-foreground/55 hover:bg-sidebar-accent hover:text-sidebar-foreground", tab === name && "border-brand bg-sidebar-accent text-sidebar-foreground")} onClick={() => setTab(name)}>{name}</Button>)}</div>
      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground" title={leftCollapsed ? "Expand tools" : "Collapse tools"} aria-label="Toggle tools sidebar" onClick={toggleLeft}>{leftCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}</Button>
      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground" title="Reset Layout (Ctrl+Shift+R)" aria-label="Reset Layout" onClick={reset}><RotateCcw /></Button>
      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground" title={focus ? "Exit Focus Mode (Esc / F)" : "Focus Mode (F)"} aria-label="Focus Mode" aria-pressed={focus} onClick={toggleFocus}>{focus ? <Minimize2 /> : <Maximize2 />}</Button>
      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground" title={dark ? "Light theme" : "Dark theme"} aria-label="Toggle theme" onClick={() => { document.documentElement.classList.toggle("dark", !dark); try { localStorage.setItem("polex:theme", !dark ? "dark" : "light"); } catch { /* optional persistence */ } setDark(!dark); }}>{dark ? <Sun /> : <Moon />}</Button>
    </div>
    <div className="cad-ribbon flex min-h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-surface px-2 py-1">{tab === "File" ? FILE_GROUPS.map((g, i) => <Fragment key={g}>{i > 0 && <div className="mx-1 h-5 w-px shrink-0 bg-border" />}{ribbon[g]}</Fragment>) : ribbon[tab]}</div>
    <div className="flex min-h-0 flex-1 overflow-clip">
      {!focus && !mobile && <div className="cad-edge-rail border-r border-border">{WORKSPACE_PANELS.filter((p) => p.edge === "left" && p.id !== "viewport").map((p) => <Button key={p.id} variant="ghost" size="sm" className="cad-edge-tab" onClick={() => openPanel(p.id)}>{p.title}</Button>)}</div>}
      <div ref={host} className="relative min-h-0 min-w-0 flex-1"><DockviewReact className="cad-dock h-full w-full" components={components} defaultTabComponent={Tab} rightHeaderActionsComponent={HeaderActions} onReady={ready} defaultRenderer="always" floatingGroupBounds="boundedWithinViewport" /></div>
      {!focus && !mobile && <div className="cad-edge-rail border-l border-border">{WORKSPACE_PANELS.filter((p) => p.edge === "right").map((p) => <Button key={p.id} variant="ghost" size="sm" className="cad-edge-tab" onClick={() => openPanel(p.id)}>{p.title}</Button>)}</div>}
    </div>
    {!focus && <div className="cad-status flex h-7 shrink-0 items-center gap-1 overflow-x-auto border-t border-border bg-muted/40 px-2 text-[10px]">
      {mobile ? <select aria-label="Open tool panel" value={mobilePanel ?? ""} onChange={(e) => openPanel(e.target.value as WorkspacePanelId)} className="h-6 max-w-44 border border-border bg-surface text-xs"><option value="">Tools…</option>{WORKSPACE_PANELS.filter((p) => p.id !== "viewport").map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select> : WORKSPACE_PANELS.filter((p) => p.edge === "bottom").map((p) => <Button key={p.id} variant="ghost" size="sm" className="h-6 px-2" onClick={() => openPanel(p.id)}>{p.title}</Button>)}
      <div className="ml-auto flex shrink-0 items-center gap-3 text-muted-foreground">{status}</div>
    </div>}
  </div></Content.Provider>;
}