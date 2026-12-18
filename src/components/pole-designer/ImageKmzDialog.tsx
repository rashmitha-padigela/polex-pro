// Image → KMZ Ground Overlay builder.
// Lets the user pick an image, set georeferenced N/S/E/W bounds, rotation and
// opacity, preview it, and export a self-contained KMZ that opens in Google
// Earth at the exact location, scale and orientation.

import { useEffect, useMemo, useRef, useState } from "react";
import { X, Upload, Download, Crosshair, RotateCw, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import {
  buildGroundOverlayKmz, projectBoundsFromPoles, validateGroundOverlay,
  type GroundOverlayBounds,
} from "@/lib/exporters/kmz";
import type { PoleState, Span } from "./types";

interface Props {
  open: boolean;
  onClose: () => void;
  poles: PoleState[];
  spans: Span[];
}

export function ImageKmzDialog({ open, onClose, poles, spans }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [name, setName] = useState("Image Overlay");
  const [bounds, setBounds] = useState<GroundOverlayBounds>({
    north: 37.7752, south: 37.7746, east: -122.4190, west: -122.4198, rotationDeg: 0,
  });
  const [opacity, setOpacity] = useState(0.85);
  const [includeUtilities, setIncludeUtilities] = useState(true);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!file) { setImgUrl(null); setImgSize(null); return; }
    const url = URL.createObjectURL(file);
    setImgUrl(url);
    const im = new Image();
    im.onload = () => setImgSize({ w: im.naturalWidth, h: im.naturalHeight });
    im.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const validation = useMemo(() => validateGroundOverlay(bounds, file?.size), [bounds, file]);
  const projectBounds = useMemo(() => projectBoundsFromPoles(poles), [poles]);

  function autoFitToProject() {
    if (!projectBounds) { toast.error("No poles with GPS to derive bounds from"); return; }
    setBounds({ ...projectBounds, rotationDeg: bounds.rotationDeg ?? 0 });
    toast.success("Bounds fitted to project extents");
  }

  function autoFitAspect() {
    if (!imgSize) { toast.error("Load an image first"); return; }
    // Preserve image aspect ratio around the bounds' center.
    const centerLat = (bounds.north + bounds.south) / 2;
    const centerLng = (bounds.east + bounds.west) / 2;
    const heightDeg = bounds.north - bounds.south;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    // width_deg / height_deg = (image_w / image_h) / cosLat
    const widthDeg = heightDeg * (imgSize.w / imgSize.h) / Math.max(0.01, cosLat);
    setBounds({
      ...bounds,
      east: centerLng + widthDeg / 2,
      west: centerLng - widthDeg / 2,
    });
    toast.success("Adjusted E/W to preserve image aspect ratio");
  }

  async function generate() {
    if (!file) { toast.error("Upload an image first"); return; }
    if (!validation.ok) {
      const err = validation.issues.find((i) => i.severity === "error");
      toast.error(err?.message ?? "Bounds are invalid");
      return;
    }
    try {
      const blob = await buildGroundOverlayKmz(file, file.name, bounds, {
        name, opacity,
        poles: includeUtilities ? poles : undefined,
        spans: includeUtilities ? spans : undefined,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name.replace(/[^\w.\-]+/g, "_")}-${Date.now()}.kmz`;
      a.click();
      URL.revokeObjectURL(url);
      const warnCount = validation.issues.filter((i) => i.severity === "warn").length;
      toast.success(`KMZ ready · opens in Google Earth${warnCount ? ` · ${warnCount} warning(s)` : ""}`);
    } catch (e) {
      toast.error(`KMZ build failed: ${(e as Error).message}`);
    }
  }

  if (!open) return null;

  const num = (v: number, decimals = 7) => (Number.isFinite(v) ? v.toFixed(decimals) : "");

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl rounded-xl border border-border bg-surface shadow-elevation-3 overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold">Image → KMZ Ground Overlay</h2>
            <p className="text-[11px] text-muted-foreground">Georeferenced image overlay for Google Earth (WGS84 · EPSG:4326)</p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-accent"><X className="w-4 h-4" /></button>
        </div>

        <div className="grid grid-cols-2 gap-4 p-4">
          {/* LEFT — image */}
          <div className="space-y-3">
            <label className="block">
              <span className="text-[11px] text-muted-foreground">Image (PNG / JPG)</span>
              <div
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); }}
                className="mt-1 grid place-items-center h-40 rounded-lg border-2 border-dashed border-border bg-background cursor-pointer hover:border-primary"
              >
                {imgUrl ? (
                  <img src={imgUrl} alt="Overlay preview" className="max-h-full max-w-full object-contain" />
                ) : (
                  <div className="text-center text-muted-foreground text-xs">
                    <Upload className="w-5 h-5 mx-auto mb-1" />
                    Click or drop an image
                  </div>
                )}
                <input
                  ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); }}
                />
              </div>
              {file && (
                <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{file.name}</span>
                  <span>{imgSize ? `${imgSize.w}×${imgSize.h}px` : ""} · {(file.size / 1024).toFixed(1)} KB</span>
                </div>
              )}
            </label>

            <label className="block">
              <span className="text-[11px] text-muted-foreground">Overlay name</span>
              <input
                value={name} onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded border border-border bg-background px-2 py-1.5 text-xs"
              />
            </label>

            <label className="block">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Opacity</span>
                <span className="text-[10px] font-mono">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range" min={0} max={100} step={5}
                value={Math.round(opacity * 100)}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                className="w-full accent-primary"
              />
            </label>

            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={includeUtilities} onChange={(e) => setIncludeUtilities(e.target.checked)} />
              <span>Include poles, cables & equipment in the same KMZ</span>
            </label>
          </div>

          {/* RIGHT — bounds */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <button
                onClick={autoFitToProject}
                disabled={!projectBounds}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-xs border border-border hover:bg-accent disabled:opacity-40"
                title={projectBounds ? "Fit bounds to project pole extents" : "No poles have GPS"}
              >
                <Crosshair className="w-3.5 h-3.5" /> Fit to project
              </button>
              <button
                onClick={autoFitAspect}
                disabled={!imgSize}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-xs border border-border hover:bg-accent disabled:opacity-40"
                title="Adjust E/W so overlay preserves image aspect ratio"
              >
                <RotateCw className="w-3.5 h-3.5" /> Keep aspect
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(["north", "south", "east", "west"] as const).map((k) => (
                <label key={k} className="block">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{k}</span>
                  <input
                    type="number" step="0.0000001"
                    value={num(bounds[k])}
                    onChange={(e) => setBounds({ ...bounds, [k]: Number(e.target.value) })}
                    className="mt-0.5 w-full rounded border border-border bg-background px-2 py-1 text-xs font-mono"
                  />
                </label>
              ))}
            </div>

            <label className="block">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">Rotation (° clockwise from North)</span>
                <span className="text-[10px] font-mono">{(bounds.rotationDeg ?? 0).toFixed(1)}°</span>
              </div>
              <input
                type="range" min={-180} max={180} step={0.5}
                value={bounds.rotationDeg ?? 0}
                onChange={(e) => setBounds({ ...bounds, rotationDeg: Number(e.target.value) })}
                className="w-full accent-primary"
              />
            </label>

            <div className="rounded-md border border-border bg-background/60 p-2 text-[10px] space-y-0.5">
              <div className="font-semibold text-[11px] mb-1">Preview footprint</div>
              <div className="flex justify-between"><span className="text-muted-foreground">Center</span>
                <span className="font-mono">
                  {((bounds.north + bounds.south) / 2).toFixed(6)}, {((bounds.east + bounds.west) / 2).toFixed(6)}
                </span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Size (deg)</span>
                <span className="font-mono">Δlat {(bounds.north - bounds.south).toFixed(6)} · Δlng {(bounds.east - bounds.west).toFixed(6)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">CRS</span>
                <span className="font-mono">EPSG:4326 (WGS84)</span></div>
            </div>

            {validation.issues.length > 0 && (
              <div className="space-y-1">
                {validation.issues.map((iss, i) => (
                  <div key={i} className={`flex items-start gap-1.5 text-[10px] rounded px-2 py-1 ${
                    iss.severity === "error" ? "bg-destructive/10 text-destructive" : "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400"
                  }`}>
                    <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                    <span>{iss.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2.5 bg-background/40">
          <button onClick={onClose} className="px-3 py-1.5 rounded-md text-xs border border-border hover:bg-accent">Cancel</button>
          <button
            onClick={generate}
            disabled={!file || !validation.ok}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> Generate KMZ
          </button>
        </div>
      </div>
    </div>
  );
}
