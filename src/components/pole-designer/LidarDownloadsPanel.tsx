// Live LiDAR download panel: one row per dataset, real bytes/speed/ETA,
// separate processing stages, and working pause/resume/cancel/retry.
import { useEffect, useState } from "react";
import { usePointCloud } from "@/lib/pointcloud/store";
import { Pause, Play, X, RotateCcw, Minus, ChevronUp, CheckCircle2, AlertCircle, Loader2, Circle, MinusCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { restoreProjectLidar, setLidarProject, syncLoadedWithViewer, cancelDownload, dismissDownload, pauseDownload, resumeDownload, retryDownload, useDownloads, type DlJob, type Stage } from "@/lib/pointcloud/downloads";

const MB = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);
const time = (s: number) => (s < 60 ? `${Math.ceil(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.ceil(s % 60)} s` : `${(s / 3600).toFixed(1)} h`);
const LABEL: Record<DlJob["status"], string> = {
  waiting: "Waiting", preparing: "Preparing download…", connecting: "Connecting to source…", downloading: "Downloading…",
  stalled: "Stalled", retrying: "Retrying…", paused: "Paused", validating: "Verifying file…", saving: "Saving to storage…",
  processing: "Importing into project…", completed: "Completed", cancelled: "Cancelled", failed: "Failed",
};
const done = (j: DlJob) => ["completed", "cancelled", "failed"].includes(j.status);

function StageIcon({ s }: { s: Stage }) {
  if (s.state === "done") return <CheckCircle2 className="w-3 h-3 text-success" />;
  if (s.state === "failed") return <AlertCircle className="w-3 h-3 text-destructive" />;
  if (s.state === "active") return <Loader2 className="w-3 h-3 animate-spin text-primary" />;
  if (s.state === "skipped") return <MinusCircle className="w-3 h-3 text-muted-foreground" />;
  return <Circle className="w-3 h-3 text-muted-foreground/50" />;
}

function Bar({ value }: { value: number | null }) {
  return (
    <div className="h-1.5 rounded bg-muted overflow-hidden relative">
      {value != null
        ? <div className="h-full bg-primary transition-[width] duration-150" style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }} />
        : <div className="absolute inset-y-0 w-1/3 bg-primary/70 animate-[indet_1.2s_ease-in-out_infinite]" style={{ animationName: "indet" }} />}
    </div>
  );
}

function Row({ j }: { j: DlJob }) {
  const pct = j.total ? Math.min(1, j.got / j.total) : null;
  // 100 % only once the transfer is finished and verified.
  const shownPct = pct != null ? (j.stages[0].state === "done" ? 100 : Math.min(99.9, pct * 100)) : null;
  const pauseHelp = j.rangeOk === false ? "Pause needs the server to support resuming (HTTP Range); this file's server does not." : "Pause";
  return (
    <li className="rounded border border-border p-2 space-y-1">
      <div className="flex items-center gap-1">
        <span className="font-medium truncate flex-1" title={j.name}>{j.name}</span>
        <span className={cn("px-1.5 rounded font-semibold", j.status === "completed" ? "bg-success/15 text-success" : j.status === "failed" ? "bg-destructive/15 text-destructive" : j.status === "paused" || j.status === "cancelled" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{LABEL[j.status]}</span>
      </div>
      <div className="text-muted-foreground truncate">{j.source}{j.via ? ` · ${j.via}` : ""}</div>
      <div className="text-muted-foreground break-all" title="Download destination">Saving to: <span className="font-mono">{j.dest}</span></div>
      {j.note && <div className={cn(j.status === "stalled" || j.status === "retrying" ? "text-warning-foreground" : "text-muted-foreground")}>{j.note}</div>}
      {(["downloading", "paused", "preparing", "connecting", "stalled", "retrying"] as DlJob["status"][]).includes(j.status) && (
        <>
          <div className="flex items-center gap-2">
            <div className="flex-1"><Bar value={j.status === "preparing" || j.status === "connecting" ? null : pct} /></div>
            <span className="font-mono w-14 text-right">{shownPct != null ? `${shownPct.toFixed(1)}%` : "—"}</span>
          </div>
          <div className="font-mono text-muted-foreground flex flex-wrap gap-x-3">
            <span>{MB(j.got)}{j.total ? ` / ${MB(j.total)}` : " · Unknown total size"}</span>
            {j.total != null && <span>{MB(Math.max(0, j.total - j.got))} left</span>}
            {j.speedBps != null && j.status === "downloading" && <span>{(j.speedBps / 1e6).toFixed(2)} MB/s</span>}
            {j.etaS != null && j.status === "downloading" && <span>~{time(j.etaS)} remaining</span>}
            {j.lastProgressAt != null && <span>last data {Math.max(0, Math.round((Date.now() - j.lastProgressAt) / 1000))} s ago</span>}
          </div>
        </>
      )}
      <ul className="space-y-0.5">
        {j.stages.map((s) => (
          <li key={s.id} className="flex items-center gap-1.5">
            <StageIcon s={s} />
            <span className={cn(s.state === "pending" && "text-muted-foreground")}>{s.label}</span>
            <span className="text-muted-foreground ml-auto truncate max-w-[55%]" title={s.note}>
              {s.state === "active" && s.progress != null ? `${Math.round(s.progress * 100)}%` : s.state === "active" ? "in progress" : s.note ?? (s.state === "done" ? "complete" : s.state)}
            </span>
          </li>
        ))}
      </ul>
      {j.error && <div className="rounded border border-destructive/40 bg-destructive/10 p-1 text-destructive">{j.error}</div>}
      <div className="flex gap-1 pt-0.5">
        {(j.status === "downloading" || j.status === "stalled") && <button onClick={() => pauseDownload(j.id)} disabled={!j.rangeOk} title={pauseHelp} className="h-6 px-2 rounded border border-border inline-flex items-center gap-1 disabled:opacity-40"><Pause className="w-3 h-3" />Pause</button>}
        {j.status === "paused" && <button onClick={() => resumeDownload(j.id)} className="h-6 px-2 rounded bg-primary text-primary-foreground inline-flex items-center gap-1"><Play className="w-3 h-3" />Resume</button>}
        {(["downloading", "paused", "preparing", "connecting", "stalled", "retrying"] as DlJob["status"][]).includes(j.status) && <button onClick={() => cancelDownload(j.id)} className="h-6 px-2 rounded border border-border inline-flex items-center gap-1"><X className="w-3 h-3" />Cancel</button>}
        {(j.status === "failed" || j.status === "cancelled") && <button onClick={() => void retryDownload(j.id)} className="h-6 px-2 rounded bg-primary text-primary-foreground inline-flex items-center gap-1"><RotateCcw className="w-3 h-3" />Retry</button>}
        {done(j) && <button onClick={() => dismissDownload(j.id)} className="h-6 px-2 rounded border border-border ml-auto" title={j.status === "completed" ? "Close — the dataset stays in the Point Cloud Manager" : "Remove from list"}>Close</button>}
      </div>
      {j.status === "downloading" && j.rangeOk === false && <div className="text-muted-foreground">Pause unavailable: the server does not support resuming.</div>}
    </li>
  );
}

export function LidarDownloadsPanel({ projectId, docked = false }: { projectId?: string | null; docked?: boolean }) {
  const jobs = useDownloads();
  const pc = usePointCloud();
  // Restore this project's stored LiDAR files after a refresh or reopening the project.
  useEffect(() => { setLidarProject(projectId ?? null); void restoreProjectLidar(); }, [projectId]);
  useEffect(() => { syncLoadedWithViewer(); }, [pc.datasets]);
  // Re-render each second so "last data N s ago" stays live during stalls.
  const [, tick] = useState(0);
  useEffect(() => { const h = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(h); }, []);
  const [min, setMin] = useState(false);
  if (!jobs.length) return docked ? <div className="text-xs text-muted-foreground">No active LiDAR downloads.</div> : null;
  const active = jobs.filter((j) => !done(j));
  return (
    <div className={cn("border border-border bg-surface/95 text-[11px]", docked ? "w-full" : "fixed bottom-4 right-4 z-50 w-96 max-w-[95vw] rounded-lg backdrop-blur shadow-elevation-2")}>
      <style>{`@keyframes indet{0%{left:-33%}100%{left:100%}}`}</style>
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border">
        <span className="font-semibold flex-1">Downloading LiDAR Point Cloud{jobs.length > 1 ? `s (${active.length} active)` : ""}</span>
        <button onClick={() => setMin((v) => !v)} aria-label={min ? "Expand" : "Minimize"} title={min ? "Expand" : "Minimize"}>{min ? <ChevronUp className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}</button>
      </div>
      {min ? (
        <div className="px-2 py-1.5 space-y-1">
          {jobs.map((j) => (
            <div key={j.id} className="flex items-center gap-2">
              <span className="truncate flex-1">{j.name}</span>
              <span className="font-mono">{(j.status === "downloading" || j.status === "stalled") && j.total ? `${Math.min(99.9, (j.got / j.total) * 100).toFixed(0)}%` : LABEL[j.status]}</span>
            </div>
          ))}
        </div>
      ) : (
        <ul className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">{jobs.map((j) => <Row key={j.id} j={j} />)}</ul>
      )}
    </div>
  );
}
