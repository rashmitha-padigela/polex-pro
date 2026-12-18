// "Downloaded LiDAR Files": every LAS/LAZ file saved on this device, with
// load/unload, verify, copy path, save copy, remove from project and delete.
import { useEffect, useState } from "react";
import { HardDrive, Copy, Trash2, Eye, EyeOff, ShieldCheck, Unlink, Link2, Save, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { displayPath, isPersisted, loadRegistry, opfsSupported, saveCopyToComputer, storageEstimate, storageRootLabel, useStoredLidar, verifyStored, type StoredLidar } from "@/lib/pointcloud/lidar-storage";
import { attachStored, deleteStoredFile, detachStored, getLidarProject, loadStored, startDownload, unloadStored, useLoadedStored } from "@/lib/pointcloud/downloads";

const MB = (b: number | null) => (b == null ? "?" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);

export function StoredLidarFiles() {
  const reg = useStoredLidar();
  const loaded = useLoadedStored();
  const [busy, setBusy] = useState<string | null>(null);
  const [est, setEst] = useState<{ used: number | null; quota: number | null } | null>(null);
  const [showOther, setShowOther] = useState(false);
  useEffect(() => { void loadRegistry(); void storageEstimate().then(setEst); }, [reg.length]);
  if (!opfsSupported()) return <div className="rounded border border-border p-2 text-muted-foreground">This browser can't keep downloaded LiDAR files between sessions. Downloads stay in memory until the page is closed.</div>;
  const pk = getLidarProject();
  const mine = reg.filter((e) => e.projectKey === pk);
  const other = reg.filter((e) => e.projectKey !== pk);

  const act = async (id: string, f: () => Promise<unknown>) => { setBusy(id); try { await f(); } catch (e) { toast.error((e as Error).message); } setBusy(null); };

  const row = (e: StoredLidar, inProject: boolean) => {
    const isLoaded = loaded.has(e.id);
    const path = displayPath(e);
    return (
      <li key={e.id} className="rounded border border-border p-1.5 space-y-0.5">
        <div className="flex items-center gap-1">
          <span className="font-medium truncate flex-1" title={e.storedName}>{e.storedName}</span>
          <span className="uppercase text-muted-foreground">{e.ext}</span>
          <span className="font-mono">{MB(e.status === "partial" ? e.sizeBytes : e.sizeBytes || e.expectedBytes)}{e.status === "partial" && e.expectedBytes ? ` / ${MB(e.expectedBytes)}` : ""}</span>
        </div>
        <div className="font-mono text-muted-foreground break-all">{path}</div>
        <div className="flex flex-wrap gap-x-2 text-muted-foreground">
          <span className={cn(e.status === "missing" && "text-destructive", e.status === "partial" && "text-warning-foreground")}>
            {e.status === "stored" ? "Downloaded" : e.status === "partial" ? "Partial download" : "File missing"}
          </span>
          <span className={cn(e.integrity === "verified" ? "text-success" : e.integrity === "failed" ? "text-destructive" : "")} title={e.integrityNote}>
            {e.integrity === "verified" ? "Verified" : e.integrity === "failed" ? "Verification failed" : "Not verified"}
          </span>
          <span>{isLoaded ? "In viewer" : e.processing === "failed" ? "Processing failed" : "Not loaded"}</span>
          <span>{e.projectKey ? (e.projectKey === "unsaved" ? "Unsaved design" : `Project ${e.projectKey.slice(0, 8)}`) : "Not in a project"}</span>
          {e.crs && <span>CRS {e.crs}</span>}
          {e.verticalDatum && <span>{e.verticalDatum}</span>}
          {e.completedAt && <span>saved {new Date(e.completedAt).toLocaleString()}</span>}
        </div>
        {e.integrityNote && e.integrity === "failed" && <div className="text-destructive">{e.integrityNote}</div>}
        <div className="flex flex-wrap gap-1 pt-0.5">
          {e.status === "stored" && !isLoaded && inProject && <Btn icon={Eye} label="Load into Viewer" primary disabled={busy === e.id} onClick={() => act(e.id, () => loadStored(e.id))} />}
          {isLoaded && <Btn icon={EyeOff} label="Unload from Viewer" onClick={() => act(e.id, () => unloadStored(e.id))} />}
          {isLoaded && <Btn icon={RotateCcw} label="Reload" onClick={() => act(e.id, async () => { await unloadStored(e.id); await loadStored(e.id); })} />}
          {(e.status === "partial" || e.status === "missing" || e.integrity === "failed") && inProject && (
            <Btn icon={RotateCcw} label={e.status === "partial" ? "Resume Download" : "Retry Download"} primary onClick={() => act(e.id, async () => {
              if (e.status !== "partial") await deleteStoredFile(e.id);
              await startDownload(e.url, e.name, e.source, e.meta, e.expectedBytes, { force: true });
            })} />
          )}
          {e.status !== "partial" && <Btn icon={ShieldCheck} label="Verify File" onClick={() => act(e.id, async () => { const ok = await verifyStored(e); toast[ok ? "success" : "error"](ok ? "File verified" : "File failed verification"); })} />}
          <Btn icon={Copy} label="Copy File Path" onClick={() => { void navigator.clipboard.writeText(path); toast.success("Path copied"); }} />
          {e.status === "stored" && <Btn icon={Save} label="Save copy to computer…" onClick={() => act(e.id, () => saveCopyToComputer(e))} />}
          {inProject ? <Btn icon={Unlink} label="Remove from Project" onClick={() => act(e.id, () => detachStored(e.id))} />
            : <Btn icon={Link2} label="Add to this project" onClick={() => act(e.id, () => attachStored(e.id))} />}
          <Btn icon={Trash2} label="Delete Stored File" danger onClick={() => {
            if (window.confirm(`Permanently delete ${e.storedName} (${MB(e.sizeBytes)}) from this device? This cannot be undone.`)) void act(e.id, () => deleteStoredFile(e.id));
          }} />
        </div>
      </li>
    );
  };

  return (
    <div className="rounded border border-border p-2 space-y-1.5">
      <div className="flex items-center gap-1 font-semibold"><HardDrive className="w-3.5 h-3.5" /> Downloaded LiDAR Files</div>
      <div className="text-muted-foreground">
        Storage location: <span className="font-mono">{storageRootLabel}</span>, one folder per project. Files stay until you delete them
        {isPersisted() === false ? " — the browser may clear them if the device runs very low on space." : "."}
        {est?.quota != null && <> Used {MB(est.used)} of {MB(est.quota)} available.</>}
        {" "}Web pages can't save straight into a folder like D:\LiDAR\ — use “Save copy to computer” for that.
      </div>
      {mine.length === 0 ? <div className="text-muted-foreground">No LiDAR files saved for this project yet.</div> : <ul className="space-y-1">{mine.map((e) => row(e, true))}</ul>}
      {other.length > 0 && (
        <>
          <button className="underline text-muted-foreground" onClick={() => setShowOther((v) => !v)}>{showOther ? "Hide" : "Show"} {other.length} file(s) from other projects</button>
          {showOther && <ul className="space-y-1">{other.map((e) => row(e, false))}</ul>}
        </>
      )}
    </div>
  );
}

function Btn({ icon: I, label, onClick, primary, danger, disabled }: { icon: typeof Copy; label: string; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className={cn("h-6 px-1.5 rounded inline-flex items-center gap-1 disabled:opacity-50",
      primary ? "bg-primary text-primary-foreground" : danger ? "border border-destructive/50 text-destructive" : "border border-border")}>
      <I className="w-3 h-3" />{label}
    </button>
  );
}
