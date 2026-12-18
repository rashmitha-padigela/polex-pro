// Draggable, resizable, collapsible floating overlay panel.
// Used for on-canvas HUDs (e.g., Attachments & Spans) in the pole designer.
// Persists position/size/state to localStorage. Supports pin/unpin auto-hide
// and a keyboard shortcut to toggle visibility.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, ChevronDown, X, Pin, PinOff, GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";

type PanelState = {
  x: number;
  y: number;
  w: number;
  collapsed: boolean;
  hidden: boolean;
  pinned: boolean;
};

interface Props {
  id: string;                // storage key
  title: ReactNode;
  children: ReactNode;
  defaultX?: number;
  defaultY?: number;
  defaultW?: number;
  minW?: number;
  maxW?: number;
  shortcut?: string;         // e.g. "Tab", "b" (uses ctrl+b)
  className?: string;
}

const STORE_PREFIX = "floating-panel:";
const SHOW_EVENT = "floating-panel:show";

/** Ask a FloatingPanel (by id) to reappear: unhidden, expanded, pinned, at its default position. */
export function showFloatingPanel(id: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SHOW_EVENT, { detail: id }));
}

function loadState(id: string, fallback: PanelState): PanelState {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(STORE_PREFIX + id);
    if (!raw) return fallback;
    const s = { ...fallback, ...JSON.parse(raw) } as PanelState;
    // Clamp to the window so a panel saved off-screen (or after a smaller
    // window/monitor) is never lost beyond reach — the recovery button shares
    // these coordinates.
    s.x = Math.min(Math.max(0, s.x), Math.max(0, window.innerWidth - 60));
    s.y = Math.min(Math.max(0, s.y), Math.max(0, window.innerHeight - 40));
    return s;
  } catch {
    return fallback;
  }
}

function saveState(id: string, s: PanelState) {
  try { localStorage.setItem(STORE_PREFIX + id, JSON.stringify(s)); } catch { /* ignore */ }
}

export function FloatingPanel({
  id, title, children,
  defaultX = 12, defaultY = 12, defaultW = 260,
  minW = 200, maxW = 520,
  shortcut,
  className,
}: Props) {
  const [state, setState] = useState<PanelState>(() =>
    loadState(id, { x: defaultX, y: defaultY, w: defaultW, collapsed: false, hidden: false, pinned: true }),
  );
  const [hovering, setHovering] = useState(false);
  const [raised, setRaised] = useState(false);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const resize = useRef<{ startX: number; startW: number } | null>(null);

  useEffect(() => { saveState(id, state); }, [id, state]);

  // Keyboard shortcut
  useEffect(() => {
    if (!shortcut) return;
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const key = shortcut!.toLowerCase();
      if (key === "tab" && e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setState((s) => ({ ...s, hidden: !s.hidden }));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === key) {
        e.preventDefault();
        setState((s) => ({ ...s, hidden: !s.hidden }));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  // External "show" request (toolbar button): unhide, expand, pin and bring
  // back to its default spot so it can never stay lost.
  useEffect(() => {
    function onShow(e: Event) {
      if ((e as CustomEvent<string>).detail !== id) return;
      setState((s) => ({ ...s, hidden: false, collapsed: false, pinned: true, x: defaultX, y: defaultY, w: defaultW }));
      setRaised(true);
    }
    window.addEventListener(SHOW_EVENT, onShow);
    return () => window.removeEventListener(SHOW_EVENT, onShow);
  }, [id, defaultX, defaultY, defaultW]);

  // Drag
  useEffect(() => {
    function onMove(e: MouseEvent) {
      // Capture the ref values now: the state updater runs later (during
      // render), by which time mouseup may already have cleared the refs.
      const d = drag.current;
      if (d) {
        const nx = Math.min(Math.max(0, e.clientX - d.dx), Math.max(0, window.innerWidth - 60));
        const ny = Math.min(Math.max(0, e.clientY - d.dy), Math.max(0, window.innerHeight - 40));
        setState((s) => ({ ...s, x: nx, y: ny }));
      }
      const r = resize.current;
      if (r) {
        const nw = Math.min(maxW, Math.max(minW, r.startW + (e.clientX - r.startX)));
        setState((s) => ({ ...s, w: nw }));
      }
    }

    function onUp() { drag.current = null; resize.current = null; document.body.style.userSelect = ""; }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, [minW, maxW]);

  const showBody = !state.collapsed && (state.pinned || hovering);
  const effectivelyHidden = state.hidden;

  if (effectivelyHidden) {
    return (
      <button
        type="button"
        onClick={() => setState((s) => ({ ...s, hidden: false }))}
        style={{ left: state.x, top: state.y }}
        className="absolute z-20 rounded-md border border-border bg-surface/95 backdrop-blur px-2 py-1 text-[11px] shadow-elevation-1 hover:bg-accent flex items-center gap-1"
        title="Show panel (Tab)"
      >
        <ChevronRight className="w-3 h-3" /> {typeof title === "string" ? title : "Panel"}
      </button>
    );
  }

  return (
    <div
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onMouseDown={() => setRaised(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRaised(false); }}
      style={{ left: state.x, top: state.y, width: state.w }}
      className={cn(
        "absolute", raised ? "z-30" : "z-20", "rounded-lg border border-border bg-surface/95 backdrop-blur shadow-elevation-1 transition-[height,opacity] duration-200",
        className,
      )}
    >
      <div
        className="flex items-center gap-1 px-1.5 py-1 border-b border-border cursor-move select-none"
        onMouseDown={(e) => {
          drag.current = { dx: e.clientX - state.x, dy: e.clientY - state.y };
          document.body.style.userSelect = "none";
        }}
      >
        <GripVertical className="w-3 h-3 text-muted-foreground shrink-0" />
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setState((s) => ({ ...s, collapsed: !s.collapsed })); }}
          className="p-0.5 rounded hover:bg-accent text-muted-foreground"
          title={state.collapsed ? "Expand" : "Collapse"}
        >
          {state.collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
        <div className="flex-1 min-w-0 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">{title}</div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setState((s) => ({ ...s, pinned: !s.pinned })); }}
          className={cn("p-0.5 rounded hover:bg-accent", state.pinned ? "text-primary" : "text-muted-foreground")}
          title={state.pinned ? "Unpin (auto-hide)" : "Pin"}
        >
          {state.pinned ? <Pin className="w-3 h-3" /> : <PinOff className="w-3 h-3" />}
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setState((s) => ({ ...s, hidden: true })); }}
          className="p-0.5 rounded hover:bg-accent text-muted-foreground"
          title="Hide panel"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
      {showBody && (
        <div className="p-2 overflow-auto max-h-[70vh]">
          {children}
        </div>
      )}
      {/* resize handle */}
      {showBody && (
        <div
          onMouseDown={(e) => { resize.current = { startX: e.clientX, startW: state.w }; document.body.style.userSelect = "none"; }}
          className="absolute right-0 bottom-0 w-3 h-3 cursor-ew-resize opacity-50 hover:opacity-100"
          title="Drag to resize"
        >
          <div className="absolute right-0.5 bottom-0.5 w-2 h-2 border-r-2 border-b-2 border-muted-foreground" />
        </div>
      )}
    </div>
  );
}
