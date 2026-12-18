// "Download Point Cloud from Internet": searches USGS 3DEP lidar tiles that
// cover the project area and loads the chosen tile into the Point Cloud Manager.

import { useMemo, useState } from "react";
import { Globe, Loader2, X, Download } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { cn } from "@/lib/utils";
import type { PoleState } from "@/components/pole-designer/types";
import { searchUsgsLidar, getLidarMetadata, type LidarTile } from "@/lib/pointcloud/usgs.functions";
import { deleteStoredFile, loadStored, startDownload, useDownloads } from "@/lib/pointcloud/downloads";

type Aoi = { west: number; south: number; east: number; north: number };

function aoiFromPoles(poles: PoleState[], bufferM: number): Aoi | null {
  const g = poles.filter((p) => p.gpsLat != null && p.gpsLng != null && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng));
  if (!g.length) return null;
  const lat = g.map((p) => p.gpsLat!), lng = g.map((p) => p.gpsLng!);
  const midLat = (Math.min(...lat) + Math.max(...lat)) / 2;
  const dLat = bufferM / 111_132, dLng = bufferM / (111_320 * Math.cos((midLat * Math.PI) / 180));
  return { south: Math.min(...lat) - dLat, north: Math.max(...lat) + dLat, west: Math.min(...lng) - dLng, east: Math.max(...lng) + dLng };
}

const mb = (b: number | null) => (b == null ? "size unknown" : `${(b / 1e6).toFixed(1)} MB`);

export function InternetPointCloudDialog({ poles, onClose, onLoaded }: { poles: PoleState[]; onClose: () => void; onLoaded: () => void }) {
  const search = useServerFn(searchUsgsLidar);
  const readMeta = useServerFn(getLidarMetadata);
  const [meta, setMeta] = useState<Record<string, { fields: [string, string][]; error?: string } | "loading">>({});
  const showMeta = async (t: LidarTile) => {
    const url = t.vendorMetaUrl ?? t.metaUrl; if (!url) return;
    if (meta[t.id]) { setMeta((m) => { const n = { ...m }; delete n[t.id]; return n; }); return; }
    setMeta((m) => ({ ...m, [t.id]: "loading" }));
    try { const r = await readMeta({ data: { url } }); setMeta((m) => ({ ...m, [t.id]: r })); }
    catch (e) { setMeta((m) => ({ ...m, [t.id]: { fields: [], error: (e as Error).message } })); }
  };
  const [mode, setMode] = useState<"project" | "point">(aoiFromPoles(poles, 100) ? "project" : "point");
  const [buffer, setBuffer] = useState(100);
  const [lat, setLat] = useState(""); const [lng, setLng] = useState(""); const [radius, setRadius] = useState(200);
  const [tiles, setTiles] = useState<LidarTile[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const jobs = useDownloads();

  const aoi: Aoi | null = useMemo(() => {
    if (mode === "project") return aoiFromPoles(poles, buffer);
    const a = Number(lat), b = Number(lng);
    if (!Number.isFinite(a) || !Number.isFinite(b) || lat === "" || lng === "" || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
    const dLat = radius / 111_132, dLng = radius / (111_320 * Math.cos((a * Math.PI) / 180));
    return { south: a - dLat, north: a + dLat, west: b - dLng, east: b + dLng };
  }, [mode, poles, buffer, lat, lng, radius]);

  const run = async () => {
    if (!aoi) return;
    setBusy(true); setErr(null); setTiles(null); setSel(null);
    try {
      const r = await search({ data: aoi });
      if (r.error) setErr(r.error);
      setTiles(r.tiles); setTotal(r.total);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  const [existing, setExisting] = useState<Record<string, string>>({});
  const download = async (t: LidarTile, force = false) => {
    setErr(null);
    const r = await startDownload(t.downloadUrl, t.title, t.source, {
      source: t.source, title: t.title, license: "Public domain (USGS). Credit: U.S. Geological Survey 3D Elevation Program.",
      url: t.downloadUrl, acquired: t.publicationDate, metaUrl: t.metaUrl ?? t.vendorMetaUrl, sizeBytes: t.sizeBytes,
    }, t.sizeBytes, { force });
    if (r.kind === "existing") { setExisting((m) => ({ ...m, [t.id]: r.entry.id })); return; }
    setExisting((m) => { const n = { ...m }; delete n[t.id]; return n; });
    onLoaded();
  };

  // Coverage preview: AOI, tiles and poles on a lat/lng plot.
  const view = useMemo(() => {
    const boxes = [aoi, ...(tiles ?? []).map((t) => t.bbox && { west: t.bbox.minX, east: t.bbox.maxX, south: t.bbox.minY, north: t.bbox.maxY })].filter(Boolean) as Aoi[];
    if (!boxes.length) return null;
    const w = Math.min(...boxes.map((b) => b.west)), e = Math.max(...boxes.map((b) => b.east));
    const s = Math.min(...boxes.map((b) => b.south)), n = Math.max(...boxes.map((b) => b.north));
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const W = (e - w) * k || 1e-6, H = n - s || 1e-6, sc = 300 / Math.max(W, H);
    const px = (lng: number) => (lng - w) * k * sc + 10, py = (la: number) => (n - la) * sc + 10;
    return { px, py, width: W * sc + 20, height: H * sc + 20 };
  }, [aoi, tiles]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm" onClick={onClose}>
      <div className="w-[760px] max-w-[95vw] max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-surface p-4 shadow-elevation-2 text-xs space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold inline-flex items-center gap-1.5"><Globe className="w-4 h-4" /> Download Point Cloud from Internet</h2>
          <button onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-muted-foreground">Source: USGS 3D Elevation Program lidar tiles (United States only, free, public domain). Other providers such as OpenTopography need an account key and aren't connected yet.</p>

        <div className="flex gap-3 items-end flex-wrap">
          <label className="flex items-center gap-1"><input type="radio" checked={mode === "project"} onChange={() => setMode("project")} /> Project area (GPS poles)</label>
          {mode === "project" && <label className="flex items-center gap-1">Buffer m <input type="number" min={10} max={2000} value={buffer} onChange={(e) => setBuffer(Number(e.target.value) || 100)} className="h-7 w-20 rounded border border-border bg-background px-1" /></label>}
          <label className="flex items-center gap-1"><input type="radio" checked={mode === "point"} onChange={() => setMode("point")} /> Coordinates</label>
          {mode === "point" && (<>
            <input placeholder="Latitude" value={lat} onChange={(e) => setLat(e.target.value)} className="h-7 w-28 rounded border border-border bg-background px-1" />
            <input placeholder="Longitude" value={lng} onChange={(e) => setLng(e.target.value)} className="h-7 w-28 rounded border border-border bg-background px-1" />
            <label className="flex items-center gap-1">Radius m <input type="number" min={10} max={5000} value={radius} onChange={(e) => setRadius(Number(e.target.value) || 200)} className="h-7 w-20 rounded border border-border bg-background px-1" /></label>
          </>)}
          <button onClick={run} disabled={!aoi || busy} className="h-7 px-3 rounded bg-primary text-primary-foreground inline-flex items-center gap-1 disabled:opacity-50">{busy && <Loader2 className="w-3 h-3 animate-spin" />} Search</button>
        </div>
        {!aoi && <div className="text-warning-foreground">{mode === "project" ? "No pole has GPS coordinates — enter coordinates instead." : "Enter a valid latitude and longitude."}</div>}
        {aoi && <div className="text-muted-foreground font-mono">Area: {aoi.south.toFixed(5)}, {aoi.west.toFixed(5)} → {aoi.north.toFixed(5)}, {aoi.east.toFixed(5)}</div>}
        {err && <div className="rounded border border-destructive/40 bg-destructive/10 p-1.5 text-destructive">{err}</div>}

        {view && (
          <svg width={view.width} height={view.height} className="rounded border border-border bg-background">
            {(tiles ?? []).map((t) => t.bbox && (
              <rect key={t.id} x={view.px(t.bbox.minX)} y={view.py(t.bbox.maxY)} width={view.px(t.bbox.maxX) - view.px(t.bbox.minX)} height={view.py(t.bbox.minY) - view.py(t.bbox.maxY)}
                className={cn("cursor-pointer", sel === t.id ? "fill-primary/30 stroke-primary" : "fill-primary/5 stroke-muted-foreground")} strokeWidth={1} onClick={() => setSel(t.id)} />
            ))}
            {aoi && <rect x={view.px(aoi.west)} y={view.py(aoi.north)} width={view.px(aoi.east) - view.px(aoi.west)} height={view.py(aoi.south) - view.py(aoi.north)} className="fill-none stroke-warning" strokeDasharray="4 3" strokeWidth={1.5} />}
            {poles.filter((p) => p.gpsLat != null && p.gpsLng != null).map((p) => <circle key={p.id} cx={view.px(p.gpsLng!)} cy={view.py(p.gpsLat!)} r={3} className="fill-destructive" />)}
          </svg>
        )}

        {tiles && tiles.length === 0 && !err && <div className="rounded border border-border p-2">No USGS lidar point cloud was found for this area. USGS covers the United States only, and not every area has been flown.</div>}
        {tiles && tiles.length > 0 && (
          <ul className="space-y-1">
            <li className="text-muted-foreground">{tiles.length} tile(s){total > tiles.length ? ` of ${total}` : ""}. Click a tile on the preview or in the list, then press <b>Download &amp; add to project</b>. CRS, vertical datum, density and classes are read from the file after download.</li>
            {tiles.map((t) => (
              <li key={t.id} onClick={() => setSel(t.id)} className={cn("rounded border p-1.5 cursor-pointer", sel === t.id ? "border-primary bg-primary/5" : "border-border")}>
                <div className="font-medium">{t.title}</div>
                <div className="text-muted-foreground">{t.format} · {mb(t.sizeBytes)} · published {t.publicationDate ?? "unknown"} · {t.source}{(t.vendorMetaUrl || t.metaUrl) && <> · <button className="underline" onClick={(e) => { e.stopPropagation(); showMeta(t); }}>{meta[t.id] ? "hide details" : "details"}</button></>}</div>
                {meta[t.id] === "loading" && <div className="text-muted-foreground">Loading USGS metadata…</div>}
                {meta[t.id] && meta[t.id] !== "loading" && (() => { const m = meta[t.id] as { fields: [string, string][]; error?: string }; return (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-2 mt-1 text-muted-foreground">
                    {m.fields.flatMap(([k, v], i) => [<dt key={`k${i}`} className="font-medium">{k}</dt>, <dd key={`v${i}`}>{v}</dd>])}
                    {m.error && <dd className="col-span-2 text-warning-foreground">{m.error}</dd>}
                  </dl>); })()}
                {sel === t.id && (
                  <div className="flex items-center gap-2 mt-1">
                    {(() => { const j = [...jobs].reverse().find((x) => x.url === t.downloadUrl); const busy = j && !["completed", "cancelled", "failed"].includes(j.status);
                      return busy ? <span className="text-muted-foreground">{j.status === "downloading" && j.total ? `${Math.min(99.9, (j.got / j.total) * 100).toFixed(1)}%` : j.status} — see the download panel</span>
                        : j?.status === "completed" ? <span className="text-success">Added to project</span>
                        : existing[t.id] ? <span className="inline-flex items-center gap-1 flex-wrap"><b>Dataset already downloaded</b>
                            <button onClick={(e) => { e.stopPropagation(); void loadStored(existing[t.id]).then(onLoaded); }} className="h-6 px-2 rounded bg-primary text-primary-foreground">Load Existing File</button>
                            <button onClick={(e) => { e.stopPropagation(); if (window.confirm("Download this file again and replace the stored copy?")) void deleteStoredFile(existing[t.id]).then(() => download(t, true)); }} className="h-6 px-2 rounded border border-border">Re-download &amp; replace</button></span>
                        : <button onClick={(e) => { e.stopPropagation(); void download(t); }} className="h-6 px-2 rounded bg-primary text-primary-foreground inline-flex items-center gap-1"><Download className="w-3 h-3" /> Download &amp; add to project</button>; })()}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground">These datasets contain terrain and surface returns. They are not assumed to contain your poles or cables; your design's poles and wires stay as they are.</p>
      </div>
    </div>
  );
}
