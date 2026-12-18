// Modal dialog wrapping the import pipeline: shows progress, validation
// results, warnings, layer summary, and lets the user commit/retry/cancel.

import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { X, Upload, AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { importFile, type ImportResult, type ProgressReport } from "@/lib/importers";
import { supabase } from "@/integrations/supabase/client";
import { CRS_OPTIONS } from "@/lib/coordinate-systems";
import { CoordinateSystemDialog } from "@/components/crs/CoordinateSystemDialog";

interface Props {
  open: boolean;
  onClose: () => void;
  onImported: (result: ImportResult) => void;
}

const ACCEPT = ".json,.geojson,.kml,.kmz,.gpx,.dxf,.dwg,.shp,.zip,.pfng,.pplx,.pdf";

export function ImportDialog({ open, onClose, onImported }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<ProgressReport | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sourceCrs, setSourceCrs] = useState("");
  const [crsDialogOpen, setCrsDialogOpen] = useState(false);
  const abortRef = useRef<{ cancelled: boolean }>({ cancelled: false });

  const reset = () => {
    setFile(null); setProgress(null); setResult(null); setError(null); setBusy(false); setSaving(false); setSourceCrs("");
    abortRef.current = { cancelled: false };
  };

  const doParse = useCallback(async (f: File) => {
    setFile(f); setError(null); setResult(null); setBusy(true);
    abortRef.current = { cancelled: false };
    try {
      const res = await importFile(f, {
        dxf: sourceCrs ? { sourceCrs } : undefined,
        onProgress: (p) => {
          if (abortRef.current.cancelled) throw new Error("Cancelled");
          setProgress(p);
        },
      });
      if (abortRef.current.cancelled) return;
      setResult(res);
      setProgress({ stage: "done", message: `Parsed ${res.featureCollection.features.length} feature(s)` });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [sourceCrs]);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) doParse(f);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (f) doParse(f);
  };

  const commit = async () => {
    if (!result) return;
    setSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      if (userData?.user) {
        // Persist to the imported_datasets table.
        const raw = file ? await fileToBase64(file) : null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await supabase.from("imported_datasets").insert({
          user_id: userData.user.id,
          filename: result.filename,
          format: result.format,
          source_crs: result.sourceCrs ?? null,
          feature_count: result.featureCollection.features.length,
          layers: result.layers as any,
          warnings: result.warnings as any,
          metadata: result.metadata as any,
          bbox: (result.bbox ?? null) as any,
          geojson: result.featureCollection as any,
          raw_base64: raw,
          size_bytes: result.sizeBytes,
        });
        toast.success("Import saved");
      } else {
        toast.info("Rendering only — sign in to save imports");
      }
      onImported(result);
      reset();
      onClose();
    } catch (e) {
      toast.error(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-4" onClick={() => !busy && !saving && onClose()}>
      <div className="w-full max-w-2xl bg-surface border border-border rounded-xl shadow-elevation-3 max-h-[85vh] overflow-auto"
           onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold">Import engineering file</h2>
          <button onClick={() => !busy && !saving && (reset(), onClose())} className="p-1 rounded hover:bg-accent">
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-4 space-y-4">
          {!file && (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={onDrop}
              className="block cursor-pointer border-2 border-dashed border-border rounded-lg p-8 text-center hover:border-primary transition"
            >
              <Upload className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
              <div className="text-sm font-medium">Drop a file or click to browse</div>
              <div className="text-[11px] text-muted-foreground mt-1">
                PPLX, KMZ/KML, JSON, GeoJSON, GPX, DXF, DWG, SHP (or SHP zip), Pole Network Exchange (.pfng), PDF
              </div>
              <input type="file" className="hidden" accept={ACCEPT} onChange={onPick} />
            </label>
          )}

          {file && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium">{file.name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {(file.size / 1024).toFixed(1)} KB
                  </div>
                </div>
                {busy && (
                  <button
                    onClick={() => { abortRef.current.cancelled = true; setBusy(false); setError("Cancelled"); }}
                    className="text-xs px-2 py-1 rounded border border-border hover:bg-accent"
                  >Cancel</button>
                )}
                {!busy && (
                  <button onClick={reset} className="text-xs px-2 py-1 rounded border border-border hover:bg-accent">Choose another</button>
                )}
              </div>

              {progress && (
                <div className={cn("flex items-center gap-2 px-3 py-2 rounded-md border text-xs",
                  progress.stage === "done" && !error ? "border-emerald-500/40 bg-emerald-500/5"
                  : error ? "border-destructive/40 bg-destructive/5"
                  : "border-border bg-muted")}>
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {!busy && !error && progress.stage === "done" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                  {error && <AlertTriangle className="w-3.5 h-3.5 text-destructive" />}
                  <span className="font-medium">{progress.stage}</span>
                  <span className="text-muted-foreground">{error ?? progress.message}</span>
                </div>
              )}

              {result && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <Info k="Format" v={result.format.toUpperCase()} />
                    <Info k="Features" v={result.featureCollection.features.length} />
                    <Info k="Source CRS" v={result.sourceCrs ?? "unknown"} />
                    <Info k="BBox" v={result.bbox ? result.bbox.map((n) => n.toFixed(5)).join(", ") : "—"} />
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold text-muted-foreground uppercase mb-1">Layers</div>
                    <div className="rounded border border-border divide-y divide-border max-h-40 overflow-auto">
                      {result.layers.map((l) => (
                        <div key={l.name} className="flex items-center justify-between px-2 py-1 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full" style={{ background: l.color ?? "#64748b" }} />
                            <span className="font-medium">{l.name}</span>
                            <span className="text-muted-foreground">({l.geometryTypes.join(", ")})</span>
                          </div>
                          <span className="tabular-nums text-muted-foreground">{l.count}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {result.warnings.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold text-warning uppercase mb-1 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Warnings ({result.warnings.length})
                      </div>
                      <ul className="text-[11px] text-muted-foreground list-disc pl-4 max-h-32 overflow-auto space-y-0.5">
                        {result.warnings.slice(0, 30).map((w, i) => (
                          <li key={i}>{w.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {error && !busy && (
                <div className="space-y-2">
                  {/CRS|coordinate|drawing source/i.test(error) && (
                    <label className="block text-xs">
                      <span className="mb-1 block font-medium">Source coordinate system</span>
                      <div className="flex gap-2">
                        <select value={sourceCrs} onChange={(e) => setSourceCrs(e.target.value)} className="flex-1 rounded-md border border-input bg-background px-2 py-1.5">
                          <option value="">Select CRS…</option>
                          {sourceCrs && !CRS_OPTIONS.some((c) => c.code === sourceCrs) && <option value={sourceCrs}>{sourceCrs}</option>}
                          {CRS_OPTIONS.map((crs) => <option key={crs.code} value={crs.code}>{crs.code} — {crs.label}</option>)}
                        </select>
                        <button
                          type="button"
                          onClick={() => setCrsDialogOpen(true)}
                          className="shrink-0 rounded-md border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
                        >
                          World CRS…
                        </button>
                      </div>
                    </label>
                  )}
                  <button onClick={() => file && doParse(file)} disabled={!sourceCrs && /CRS|drawing source/i.test(error)}
                          className="w-full text-xs py-1.5 rounded border border-border hover:bg-accent disabled:opacity-50">
                    Retry import
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border">
          <button onClick={() => { reset(); onClose(); }} className="text-xs px-3 py-1.5 rounded border border-border hover:bg-accent">Close</button>
          <button
            onClick={commit}
            disabled={!result || saving}
            className="text-xs px-3 py-1.5 rounded bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {saving && <Loader2 className="w-3 h-3 animate-spin" />}
            Import
          </button>
        </footer>
      </div>
      <CoordinateSystemDialog
        open={crsDialogOpen}
        onClose={() => setCrsDialogOpen(false)}
        onConfirm={(cfg) => {
          if (cfg.id && cfg.id !== "UNKNOWN") setSourceCrs(cfg.id);
        }}
      />
    </div>
  );
}

function Info({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="rounded border border-border px-2 py-1">
      <div className="text-[10px] uppercase text-muted-foreground">{k}</div>
      <div className="font-medium tabular-nums truncate">{v}</div>
    </div>
  );
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      const comma = s.indexOf(",");
      resolve(comma >= 0 ? s.slice(comma + 1) : s);
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
