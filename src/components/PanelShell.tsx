// Reusable engineering panel with collapse and maximize controls.

import { useState, type ReactNode } from "react";
import { Minus, Plus, Maximize2, Minimize2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  defaultCollapsed?: boolean;
  allowMaximize?: boolean;
  allowCollapse?: boolean;
}

export function PanelShell({
  title,
  actions,
  children,
  className,
  bodyClassName,
  defaultCollapsed = false,
  allowMaximize = true,
  allowCollapse = true,
}: Props) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [maximized, setMaximized] = useState(false);

  const shell = (
    <section
      className={cn(
        "relative flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-elevation-1",
        maximized ? "fixed inset-3 z-[60] shadow-elevation-3" : "relative",
        className,
      )}
    >
      {(title || allowCollapse || allowMaximize || actions) && (
        <div className="flex min-h-10 items-center gap-2 border-b border-border bg-muted/35 px-3 py-2">
          <div className="flex-1 truncate font-display text-xs font-semibold tracking-[-0.01em] text-foreground">{title}</div>
          {actions}
          {allowCollapse && (
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label={collapsed ? "Expand panel" : "Collapse panel"}
              title={collapsed ? "Expand" : "Minimize"}
            >
              {collapsed ? <Plus className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
            </button>
          )}
          {allowMaximize && (
            <button
              type="button"
              onClick={() => { setMaximized((value) => !value); setCollapsed(false); }}
              className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label={maximized ? "Restore panel" : "Maximize panel"}
              title={maximized ? "Restore" : "Maximize"}
            >
              {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      )}
      {!collapsed && (
        <div className={cn("flex-1 overflow-auto p-4", bodyClassName)}>{children}</div>
      )}
    </section>
  );

  if (!maximized) return shell;
  return (
    <>
      <button className="fixed inset-0 z-[55] bg-sidebar/60 backdrop-blur-sm" aria-label="Restore maximized panel" onClick={() => setMaximized(false)} />
      {shell}
    </>
  );
}
