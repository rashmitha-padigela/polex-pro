// Photo-based pole creation modal. Accepts one or many photos, runs each
// through AI equipment detection with live progress (percent, processed /
// remaining, ETA), then hands the results back to the designer.

import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2, Upload, X, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PoleType } from "./types";
import { analyzePolePhoto, type PhotoAnalysisResult } from "@/lib/photo-analyze.functions";
import { batchProgress, formatEta } from "@/lib/photo/progress";

export interface PhotoUploadResult {
  poleNumber: string;
  x: number;
  y: number;
  height_ft: number;
  material: PoleType;
  imageDataUrl: string;
  analysis?: PhotoAnalysisResult;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onCreate: (r: PhotoUploadResult) => void;
  suggestedNumber: string;
}

type Status = "pending" | "analyzing" | "done" | "error";
interface Item { id: string; name: string; dataUrl: string; status: Status; result?: PhotoAnalysisResult; error?: string; }

const HEIGHTS = [30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130, 135];
const STAGES = ["Preparing image…", "Locating pole top and ground line…", "Detecting crossarms and insulators…", "Detecting transformers, cutouts and arresters…", "Resolving attachment heights…"];
const lbl = "block text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1";
const inp = "w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs";

// Downscale to keep detail but avoid oversized uploads that fail analysis.
async function loadImage(f: File, maxSide = 2048): Promise<string> {
  const src = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (k === 1 && f.size < 4_000_000) return src;
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92);
}

export function PhotoUploadModal({ open, onClose, onCreate, suggestedNumber }: Props) {
  const [poleNumber, setPoleNumber] = useState(suggestedNumber);
  const [x, setX] = useState("");
  const [y, setY] = useState("");
  const [height, setHeight] = useState(40);
  const [material, setMaterial] = useState<PoleType>("wood");
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const [durations, setDurations] = useState<number[]>([]);
  const [activeStart, setActiveStart] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [running]);

  if (!open) return null;

  async function addFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    const loaded = await Promise.all(list.map(async (f) => ({ id: crypto.randomUUID(), name: f.name, dataUrl: await loadImage(f), status: "pending" as Status })));
    setItems((prev) => [...prev, ...loaded]);
  }

  function reset() { setItems([]); setDurations([]); setActiveStart(null); setX(""); setY(""); setPoleNumber(""); }

  async function run() {
    if (!items.length || running) return;
    setRunning(true);
    const base = poleNumber.trim() || suggestedNumber;
    const queue = items.filter((i) => i.status !== "done");
    for (let n = 0; n < queue.length; n++) {
      const it = queue[n];
      const t0 = Date.now();
      setActiveStart(t0);
      setItems((prev) => prev.map((p) => p.id === it.id ? { ...p, status: "analyzing" } : p));
      let result: PhotoAnalysisResult | undefined; let error: string | undefined;
      try {
        result = await analyzePolePhoto({ data: { imageDataUrl: it.dataUrl, heightHint_ft: height } });
        if (result.error) error = result.error;
      } catch { error = "Image analysis failed."; }
      setDurations((d) => [...d, Date.now() - t0]);
      setItems((prev) => prev.map((p) => p.id === it.id ? { ...p, status: error ? "error" : "done", result, error } : p));
      onCreate({
        poleNumber: items.length > 1 ? `${base}-${String(items.indexOf(it) + 1).padStart(2, "0")}` : base,
        x: Number(x) || 0, y: Number(y) || 0, height_ft: height, material,
        imageDataUrl: it.dataUrl, analysis: error ? undefined : result,
      });
    }
    setActiveStart(null);
    setRunning(false);
  }

  const total = items.length;
  const done = items.filter((i) => i.status === "done" || i.status === "error").length;
  const elapsed = activeStart ? now - activeStart : 0;
  const prog = batchProgress({ total, done, durationsMs: durations, activeElapsedMs: elapsed });
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 15000;
  const stage = STAGES[Math.min(STAGES.length - 1, Math.floor((elapsed / avg) * STAGES.length))];
  const finished = total > 0 && done === total && !running;
  const started = running || done > 0;

  return (
    <div className="fixed inset-0 z-50 bg-background/70 backdrop-blur-sm grid place-items-center p-4">
      <div className="w-full max-w-xl rounded-2xl border border-border bg-surface shadow-elevation-3 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold">New poles from photos</h2>
          </div>
          <button onClick={() => { if (!running) { reset(); onClose(); } }} disabled={running} className="p-1 rounded-md text-muted-foreground hover:bg-accent disabled:opacity-40" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto">
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className={lbl}>Pole Number</span>
              <input value={poleNumber} disabled={running} onChange={(e) => setPoleNumber(e.target.value)} placeholder={suggestedNumber} className={inp} /></label>
            <label className="block"><span className={lbl}>Height hint (ft)</span>
              <select value={height} disabled={running} onChange={(e) => setHeight(+e.target.value)} className={inp}>
                {HEIGHTS.map((h) => <option key={h} value={h}>{h}</option>)}
              </select></label>
            <label className="block"><span className={lbl}>Latitude / Northing</span>
              <input value={y} disabled={running} onChange={(e) => setY(e.target.value)} placeholder="Latitude or Northing" className={inp} /></label>
            <label className="block"><span className={lbl}>Longitude / Easting</span>
              <input value={x} disabled={running} onChange={(e) => setX(e.target.value)} placeholder="Longitude or Easting" className={inp} /></label>
            <label className="block col-span-2"><span className={lbl}>Material</span>
              <div className="grid grid-cols-3 gap-1">
                {(["wood", "concrete", "steel"] as PoleType[]).map((m) => (
                  <button key={m} type="button" disabled={running} onClick={() => setMaterial(m)}
                    className={cn("py-1.5 rounded-md border text-[11px] font-medium capitalize",
                      material === m ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent")}>{m}</button>
                ))}
              </div></label>
          </div>

          <div>
            <span className={lbl}>Pole Photos ({total})</span>
            <input ref={fileRef} type="file" accept="image/*" multiple onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} className="hidden" />
            {!running && (
              <button onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
                className="w-full py-6 rounded-md border-2 border-dashed border-border hover:border-primary hover:bg-accent/40 grid place-items-center gap-1">
                <Upload className="w-5 h-5 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">Click or drop one or more photos</span>
              </button>
            )}
            {total > 0 && (
              <div className="mt-2 grid grid-cols-4 gap-2">
                {items.map((it) => (
                  <div key={it.id} className="relative rounded-md border border-border overflow-hidden bg-background">
                    <img src={it.dataUrl} alt={it.name} className="w-full h-20 object-cover" />
                    <div className={cn("absolute bottom-0 inset-x-0 px-1 py-0.5 text-[9px] flex items-center gap-1 bg-background/90",
                      it.status === "error" && "text-destructive", it.status === "done" && "text-primary")}>
                      {it.status === "analyzing" && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                      {it.status === "done" && <CheckCircle2 className="w-2.5 h-2.5" />}
                      {it.status === "error" && <AlertTriangle className="w-2.5 h-2.5" />}
                      <span className="truncate">
                        {it.status === "pending" ? "Pending" : it.status === "analyzing" ? "Analyzing" :
                          it.status === "done" ? `${it.result?.attachments.length ?? 0} items · ${Math.round((it.result?.confidence ?? 0) * 100)}%` : (it.error ?? "Failed")}
                      </span>
                    </div>
                    {!running && it.status !== "analyzing" && (
                      <button onClick={() => setItems((p) => p.filter((q) => q.id !== it.id))} className="absolute top-1 right-1 p-0.5 rounded bg-background/90 border border-border" aria-label="Remove photo">
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {started && (
            <div className="rounded-md border border-border bg-background p-3 space-y-2" role="status" aria-live="polite">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium">{finished ? "Processing complete" : stage}</span>
                <span className="text-lg font-semibold tabular-nums text-primary">{prog.percent}%</span>
              </div>
              <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={prog.percent} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${prog.percent}%` }} />
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>Processed {done} of {total} · {prog.remaining} remaining</span>
                <span>{finished ? "Done" : formatEta(durations.length || elapsed > 0 ? prog.etaMs : null)}</span>
              </div>
            </div>
          )}
          <p className="text-[10px] text-muted-foreground">
            Each photo creates one pole. Detected equipment is placed at measured heights; photos that can't be analyzed
            use standard placement for you to correct in the properties panel.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border">
          <button onClick={() => { reset(); onClose(); }} disabled={running} className="px-3 py-1.5 rounded-md border border-border text-xs hover:bg-accent disabled:opacity-40">{finished ? "Close" : "Cancel"}</button>
          {!finished && (
            <button onClick={run} disabled={!total || running}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary-hover disabled:opacity-40 disabled:cursor-not-allowed">
              {running && <Loader2 className="w-3 h-3 animate-spin" />}
              {running ? "Analyzing…" : `Analyze & create ${total || ""} pole${total === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
