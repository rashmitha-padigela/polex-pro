import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-5 border-b border-border/80 pb-6">
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-2 flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-primary">
            <span className="h-1.5 w-1.5 bg-brand" aria-hidden="true" />
            {eyebrow}
          </div>
        )}
        <h1 className="font-display text-[26px] font-bold leading-tight tracking-[-0.035em] text-foreground lg:text-[32px]">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
        )}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-surface p-5 text-card-foreground shadow-elevation-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  icon: Icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "default" | "success" | "warning" | "danger";
  icon?: React.ComponentType<{ className?: string }>;
}) {
  const toneMap = {
    default: "text-foreground",
    success: "text-success",
    warning: "text-warning",
    danger: "text-destructive",
  } as const;
  return (
    <Card className="group relative flex min-h-[142px] flex-col justify-between overflow-hidden p-5 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-elevation-2">
      <div className="flex items-start justify-between gap-3">
        <div className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
          {label}
        </div>
        {Icon && (
          <span className="grid h-8 w-8 place-items-center rounded-lg border border-border bg-muted/60 text-primary transition-colors group-hover:border-primary/20 group-hover:bg-accent">
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>
      <div className="mt-3">
        <div className={cn("font-display text-[32px] font-bold leading-none tracking-[-0.04em]", toneMap[tone])}>{value}</div>
        {hint && <div className="mt-2 text-xs text-muted-foreground">{hint}</div>}
      </div>
      <span className="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 bg-brand transition-transform duration-200 group-hover:scale-x-100" />
    </Card>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="engineering-grid rounded-xl border border-dashed border-border bg-surface/70 px-6 py-14 text-center shadow-elevation-1">
      <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-primary/15 bg-accent text-primary">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="mt-5 font-display text-base font-semibold text-foreground">{title}</h3>
      {description && (
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">{description}</p>
      )}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function StatusChip({
  tone = "default",
  children,
}: {
  tone?: "default" | "success" | "warning" | "danger" | "info";
  children: ReactNode;
}) {
  const toneMap = {
    default: "bg-muted text-muted-foreground",
    success: "bg-success/12 text-success",
    warning: "bg-warning/15 text-warning",
    danger: "bg-destructive/12 text-destructive",
    info: "bg-info/12 text-info",
  } as const;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.04em]",
        toneMap[tone],
      )}
    >
      {children}
    </span>
  );
}
