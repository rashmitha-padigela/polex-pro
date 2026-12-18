// Google Street View inspection + manual pole capture.
// Camera position ≠ pole position: a captured pole is placed at an *estimated*
// point (camera + heading × user-entered distance) and flagged as estimated until
// confirmed from LiDAR or survey. Imagery date is stored separately from pole dates.
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Search, Crosshair, Camera, Loader2, AlertTriangle, MapPin, Maximize2, Minimize2, X } from "lucide-react";
import { matchLatLngToLidar, type LidarPlacement } from "@/lib/pointcloud/lidar-place";
import { loadMaps } from "./GoogleMapPanel";
import { geocodeAddress } from "@/lib/geocode.functions";
import type { PoleState, Span } from "./types";
import { StreetView3DOverlay } from "./StreetView3DOverlay";
import { buildNetworkGeo, metresPerDegree, FT_TO_M, type GeoPoint } from "@/lib/exporters/network-geo";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";
import { streetViewLabelFontSize } from "@/lib/label-scale";

type LatLng = { lat: number; lng: number };
export interface StreetViewCaptureInput {
  lat: number; lng: number;
  locationStatus: "estimated" | "confirmed";
  poleTag: string; type: PoleState["type"]; inspectionStatus: string; inspectionNotes: string;
  capture: NonNullable<PoleState["streetViewCapture"]>;
}

export interface StreetViewPlaceInput {
  lat: number; lng: number;
  lidar: LidarPlacement | null;
  capture?: NonNullable<PoleState["streetViewCapture"]>;
}

interface Meta { panoId: string; lat: number; lng: number; imageDate?: string; description?: string; copyright?: string; links: number }

/** Point reached from `from` along `headingDeg` for `d` metres (spherical). */
function destination(from: LatLng, headingDeg: number, d: number): LatLng {
  const R = 6_371_008.8, br = (headingDeg * Math.PI) / 180, a = d / R;
  const φ1 = (from.lat * Math.PI) / 180, λ1 = (from.lng * Math.PI) / 180;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(a) + Math.cos(φ1) * Math.sin(a) * Math.cos(br));
  const λ2 = λ1 + Math.atan2(Math.sin(br) * Math.sin(a) * Math.cos(φ1), Math.cos(a) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: (φ2 * 180) / Math.PI, lng: (((λ2 * 180) / Math.PI + 540) % 360) - 180 };
}


const CONDUCTOR_COLOR: Record<string, string> = {
  primary: "#ff2a2a", secondary: "#0080ff", neutral: "#f5f5f5", communication: "#00e5ff", transmission: "#7f0000",
};
const POLE_COLOR: Record<string, string> = { wood: "#8b5a2b", steel: "#9ca3af", concrete: "#d4d4d4" };
const armColor = (m: string) => (/steel|metal|galv|alum/i.test(m) ? "#a1a1aa" : /fiber|fibre|glass|composite/i.test(m) ? "#d6c27a" : "#7a4a24");
const EQUIP_COLOR: Partial<Record<string, string>> = { transformer: "#6b7280", streetlight: "#facc15", fuse: "#fb923c", arrester: "#a78bfa", regulator: "#60a5fa", riser: "#9ca3af" };

/** Draws the KMZ network geometry (poles, cross-arms, insulators, equipment and
 *  sagged conductors — same vertices as the KMZ export) over the panorama with a
 *  pinhole projection from heading/pitch/zoom. Google cannot host 3D models in
 *  Street View, so this is a perspective-correct drawing on top of the image.
 *  Camera sits CAM_H above its ground; pole grounds use Google terrain offsets
 *  relative to the camera when available, otherwise flat ground (display only). */
function NetworkOverlay({ poles, spans, activePoleId, meta, pov, size, groundOffsets, onSelectPole }: {
  poles: PoleState[]; spans: Span[]; activePoleId: string; meta: Meta | null;
  pov: { heading: number; pitch: number; zoom: number }; size: { w: number; h: number };
  groundOffsets: Map<string, number> | null;
  onSelectPole?: (id: string) => void;
}) {
  const features = useMemo(
    () => buildNetworkGeo(poles, spans, { groundFt: (p) => (groundOffsets?.get(p.id) ?? 0) / FT_TO_M }),
    [poles, spans, groundOffsets],
  );
  if (!meta || size.w < 10) return null;
  const { w, h } = size, rad = Math.PI / 180, CAM_H = 2.5, NEAR = 0.3, MAX_D = 400;
  const fovH = 180 / Math.pow(2, pov.zoom ?? 1);
  const fpx = w / 2 / Math.tan((fovH * rad) / 2);
  const hd = pov.heading * rad, pt = pov.pitch * rad;
  const { perLat, perLng } = metresPerDegree(meta.lat);
  type C = { f: number; r: number; u: number; d: number };
  const cam = (g: GeoPoint): C => {
    const e = (g.lng - meta.lng) * perLng, n = (g.lat - meta.lat) * perLat, z = g.alt_m - CAM_H;
    const f = e * Math.sin(hd) + n * Math.cos(hd), r = e * Math.cos(hd) - n * Math.sin(hd);
    return { f: f * Math.cos(pt) + z * Math.sin(pt), r, u: -f * Math.sin(pt) + z * Math.cos(pt), d: Math.hypot(e, n) };
  };
  const scr = (c: C) => ({ x: w / 2 + (fpx * c.r) / c.f, y: h / 2 - (fpx * c.u) / c.f });
  const lerp = (a: C, b: C, t: number): C => ({ f: a.f + (b.f - a.f) * t, r: a.r + (b.r - a.r) * t, u: a.u + (b.u - a.u) * t, d: a.d + (b.d - a.d) * t });
  /** Near-plane clipped polyline → SVG path. */
  const path = (pts: GeoPoint[]) => {
    const cs = pts.map(cam); let dStr = "", pen = false;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i], prev = cs[i - 1];
      if (prev && (prev.f >= NEAR) !== (c.f >= NEAR)) {
        const q = lerp(prev, c, (NEAR - prev.f) / (c.f - prev.f)); const s2 = scr(q);
        dStr += `${pen ? "L" : "M"}${s2.x.toFixed(1)},${s2.y.toFixed(1)}`; pen = c.f >= NEAR;
      }
      if (c.f >= NEAR) { const s2 = scr(c); dStr += `${pen ? "L" : "M"}${s2.x.toFixed(1)},${s2.y.toFixed(1)}`; pen = true; }
      else pen = false;
    }
    return dStr;
  };
  const px = (m: number, d: number) => (fpx * m) / Math.max(d, NEAR);
  const poleFeat = new Map(features.filter((f) => f.kind === "pole").map((f) => [f.poleId, f] as const));
  const near = (id: string) => { const pf = poleFeat.get(id); return pf && pf.kind === "pole" ? cam(pf.base).d <= MAX_D : false; };

  const items: { d: number; key: string; el: React.ReactNode }[] = [];
  for (const f of features) {
    if (f.kind === "conductor") {
      const cs = f.points.map(cam); if (!cs.some((c) => c.f >= NEAR && c.d <= MAX_D)) continue;
      const dMin = Math.max(1, Math.min(...cs.map((c) => Math.hypot(c.f, c.r))));
      items.push({ d: cs.reduce((s2, c) => s2 + c.d, 0) / cs.length, key: f.id, el: (
        <path d={path(f.points)} fill="none" stroke={CONDUCTOR_COLOR[f.conductorType] ?? "#e5e7eb"} strokeWidth={Math.min(4, Math.max(1.2, px(0.02, dMin)))} strokeLinecap="round" />
      ) });
      continue;
    }
    if (!near(f.poleId)) continue;
    const act = f.poleId === activePoleId;
    if (f.kind === "pole") {
      const b = cam(f.base), t = cam(f.top); if (b.f < NEAR && t.f < NEAR) continue;
      const d = Math.max(1, Math.hypot(b.f, b.r));
      const wb = Math.max(2, px(0.32, d)), wt = Math.max(1.5, px(0.2, d));
      const sb = b.f >= NEAR ? scr(b) : null, st = t.f >= NEAR ? scr(t) : null;
      if (!sb || !st) continue;
      const col = POLE_COLOR[f.material] ?? POLE_COLOR.wood;
      const poly = `${sb.x - wb / 2},${sb.y} ${sb.x + wb / 2},${sb.y} ${st.x + wt / 2},${st.y} ${st.x - wt / 2},${st.y}`;
      items.push({ d: b.d + 0.01, key: f.poleId, el: (
        <g style={{ pointerEvents: "all", cursor: "pointer" }} onClick={() => onSelectPole?.(f.poleId)}>
          <polygon points={poly} fill={col} stroke={act ? "#fbbf24" : "#000"} strokeOpacity={act ? 1 : 0.5} strokeWidth={act ? 2 : 1} />
          <text x={st.x} y={st.y - 9} textAnchor="middle" fontSize={streetViewLabelFontSize(d)} fontWeight={600} fontFamily="var(--font-sans)" fill={act ? "#fbbf24" : "#fff"} stroke="#000" strokeWidth={2.5} paintOrder="stroke" style={{ pointerEvents: "none" }}>{f.label}</text>
        </g>
      ) });
    } else if (f.kind === "crossarm") {
      const cs = f.face.map(cam); if (cs.some((c) => c.f < NEAR)) continue;
      const pts = cs.map(scr).map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
      const c0 = cam(f.endA), c1 = cam(f.endB); const dd = Math.max(1, Math.min(Math.hypot(c0.f, c0.r), Math.hypot(c1.f, c1.r)));
      items.push({ d: (c0.d + c1.d) / 2, key: f.id, el: (
        <g style={{ pointerEvents: "none" }}>
          <path d={path([f.endA, f.endB])} stroke={armColor(f.material)} strokeWidth={Math.max(2, px(0.1, dd))} strokeLinecap="butt" />
          <polygon points={pts} fill={armColor(f.material)} stroke="#000" strokeOpacity={0.4} strokeWidth={0.5} />
        </g>
      ) });
    } else if (f.kind === "insulator") {
      const c = cam(f.tie); if (c.f < NEAR) continue;
      const dd = Math.max(1, Math.hypot(c.f, c.r));
      items.push({ d: c.d - 0.01, key: f.id, el: (
        <path d={path([f.mount, f.tie, f.terminal])} fill="none" stroke="#e8e4d8" strokeWidth={Math.max(2, px(0.11, dd))} strokeLinecap="round" style={{ pointerEvents: "none" }} />
      ) });
    } else if (f.kind === "equipment") {
      const col = EQUIP_COLOR[f.equip]; if (!col) continue;
      const c = cam(f.at); if (c.f < NEAR) continue;
      const q = scr(c), dd = Math.max(1, Math.hypot(c.f, c.r));
      const isTx = f.equip === "transformer";
      const ww = Math.max(4, px(isTx ? 0.55 : 0.18, dd)), hh = Math.max(5, px(isTx ? 0.85 : 0.25, dd));
      items.push({ d: c.d - 0.02, key: f.id, el: (
        <rect x={q.x - ww / 2} y={q.y - hh / 2} width={ww} height={hh} rx={isTx ? ww / 3 : 1} fill={col} stroke="#000" strokeOpacity={0.6} strokeWidth={0.75} style={{ pointerEvents: "none" }}><title>{f.name}</title></rect>
      ) });
    }
  }
  items.sort((a, b) => b.d - a.d);
  return (
    <svg className="absolute inset-0 pointer-events-none" width={w} height={h} style={{ overflow: "hidden" }}>
      {items.map((it) => <g key={it.key}>{it.el}</g>)}
    </svg>
  );
}

const inp = "w-full px-2 py-1 rounded-md border border-input bg-background text-xs";

export function StreetViewPanel({ poles, spans = [], activePoleId, onCapture, onPlaceHere, placedKey = 0, onSelectPole }: {
  poles: PoleState[]; spans?: Span[]; activePoleId: string; onCapture: (c: StreetViewCaptureInput) => void;
  onPlaceHere: (p: StreetViewPlaceInput) => void;
  /** Increments after a pole is created from the marked location. */
  placedKey?: number;
  onSelectPole?: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const markerRef = useRef<any>(null);
  const [fs, setFs] = useState<"off" | "native" | "workspace">("off");
  const [marking, setMarking] = useState(false);
  const markingRef = useRef(false);
  const [mark, setMark] = useState<LatLng | null>(null);
  const [markConfirmed, setMarkConfirmed] = useState(false);
  const [tol, setTol] = useState("1.5");
  const [lidarMatch, setLidarMatch] = useState<null | { placement: LidarPlacement; dist_m: number; accepted: boolean }>(null);
  const [lidarMsg, setLidarMsg] = useState<string | null>(null);
  useEffect(() => { markingRef.current = marking; }, [marking]);
  const ref = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const panoRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const svcRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [pvSize, setPvSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setPvSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const [pov, setPov] = useState({ heading: 0, pitch: 0, zoom: 1 });
  // Display-only terrain: pole ground minus camera ground, both from Google's
  // elevation service (same source, so the difference is datum-consistent).
  const [groundOffsets, setGroundOffsets] = useState<Map<string, number> | null>(null);
  const gpsKey = poles.filter((p) => p.gpsLat != null && p.gpsLng != null).map((p) => `${p.id}:${p.gpsLat!.toFixed(7)},${p.gpsLng!.toFixed(7)}`).join("|");
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    if (!meta || !g?.maps?.ElevationService) { setGroundOffsets(null); return; }
    const list = poles.filter((p) => p.gpsLat != null && p.gpsLng != null).slice(0, 400);
    if (!list.length) { setGroundOffsets(null); return; }
    let cancelled = false;
    new g.maps.ElevationService().getElevationForLocations(
      { locations: [{ lat: meta.lat, lng: meta.lng }, ...list.map((p) => ({ lat: p.gpsLat!, lng: p.gpsLng! }))] },
      (res: Array<{ elevation: number }> | null, st: string) => {
        if (cancelled) return;
        if (st !== "OK" || !res || res.length !== list.length + 1) { setGroundOffsets(null); return; }
        const cam0 = res[0].elevation; const m = new Map<string, number>();
        list.forEach((p, i) => m.set(p.id, res[i + 1].elevation - cam0));
        setGroundOffsets(m);
      },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.panoId, gpsKey, ready]);
  const [search, setSearch] = useState("");
  const [capture, setCapture] = useState<null | { dist: string; tag: string; type: PoleState["type"]; insp: string; notes: string; manualLat: string; manualLng: string }>(null);
  const geocode = useServerFn(geocodeAddress);
  const active = poles.find((p) => p.id === activePoleId);

  useEffect(() => {
    let cancelled = false;
    loadMaps().then(() => {
      if (cancelled || !ref.current) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = (window as any).google;
      svcRef.current = new g.maps.StreetViewService();
      const pano = new g.maps.StreetViewPanorama(ref.current, {
        visible: false, addressControl: true, linksControl: true, panControl: true,
        zoomControl: true, fullscreenControl: false, motionTracking: false, clickToGo: true,
      });
      pano.addListener("pano_changed", () => { void refreshMeta(); });
      pano.addListener("pov_changed", () => { const p = pano.getPov(); setPov({ heading: p.heading, pitch: p.pitch, zoom: pano.getZoom() ?? 1 }); });
      pano.addListener("zoom_changed", () => setPov((v) => ({ ...v, zoom: pano.getZoom() ?? 1 })));
      panoRef.current = pano;
      if (mapDivRef.current) {
        const map = new g.maps.Map(mapDivRef.current, {
          center: { lat: 39.5, lng: -98.35 }, zoom: 4, mapTypeId: "hybrid", streetViewControl: false,
          fullscreenControl: false, mapTypeControl: false, clickableIcons: false, tilt: 0,
        });
        map.addListener("click", (e: { latLng: { lat: () => number; lng: () => number } }) => {
          if (!markingRef.current) return;
          setMark({ lat: e.latLng.lat(), lng: e.latLng.lng() });
          setMarkConfirmed(false); setLidarMatch(null); setLidarMsg(null);
        });
        mapRef.current = map;
      }
      setReady(true);
    }).catch((e) => setErr((e as Error).message));
    return () => {
      cancelled = true;
      // Release the panorama when the panel is switched OFF.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = (window as any).google;
      if (markerRef.current) { markerRef.current.setMap(null); markerRef.current = null; }
      if (mapRef.current) { g?.maps?.event?.clearInstanceListeners(mapRef.current); mapRef.current = null; }
      if (panoRef.current) { panoRef.current.setVisible(false); g?.maps?.event?.clearInstanceListeners(panoRef.current); panoRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Show design poles (with GPS) inside the panorama as Street View markers.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const poleMarkers = useRef(new Map<string, any>());
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google; const pano = panoRef.current;
    if (!g || !pano || !ready) return;
    const seen = new Set<string>();
    for (const p of poles) {
      if (p.gpsLat == null || p.gpsLng == null || !Number.isFinite(p.gpsLat) || !Number.isFinite(p.gpsLng)) continue;
      seen.add(p.id);
      let m = poleMarkers.current.get(p.id);
      if (!m) {
        m = new g.maps.Marker({ map: pano });
        m.addListener("click", () => onSelectPole?.(p.id));
        poleMarkers.current.set(p.id, m);
      }
      m.setPosition({ lat: p.gpsLat, lng: p.gpsLng });
      const status = p.locationStatus === "estimated" || p.locationStatus === "map-selected" ? " (estimated location)" : "";
      m.setTitle(`${p.label}${p.poleTag ? ` · ${p.poleTag}` : ""}${status}`);
      m.setLabel({ text: p.label.replace(/^Pole\s*/i, "").slice(0, 3), color: "#ffffff", fontWeight: "700" });
      m.setOpacity(p.id === activePoleId ? 1 : 0.8);
    }
    for (const [id, m] of poleMarkers.current) if (!seen.has(id)) { m.setMap(null); poleMarkers.current.delete(id); }
  }, [poles, ready, activePoleId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { for (const m of poleMarkers.current.values()) m.setMap(null); poleMarkers.current.clear(); }, []);

  // Single reusable marker — never duplicates on repeated marking.
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google; const map = mapRef.current;
    if (!g || !map) return;
    if (!mark) { if (markerRef.current) { markerRef.current.setMap(null); markerRef.current = null; } return; }
    if (!markerRef.current) markerRef.current = new g.maps.Marker({ map, title: "Marked pole location" });
    markerRef.current.setPosition(mark);
    markerRef.current.setLabel({ text: markConfirmed ? "✓" : "?", color: "#ffffff", fontWeight: "700" });
    map.panTo(mark); if ((map.getZoom() ?? 0) < 18) map.setZoom(19);
  }, [mark, markConfirmed, ready]);

  // Keep the mini-map near the panorama camera while not marking.
  useEffect(() => {
    if (!meta || !mapRef.current || marking || mark) return;
    mapRef.current.panTo({ lat: meta.lat, lng: meta.lng });
    if ((mapRef.current.getZoom() ?? 0) < 17) mapRef.current.setZoom(18);
  }, [meta?.panoId, marking, mark]);

  // Full screen: browser Fullscreen API, else a full-workspace overlay. The
  // panorama DOM node is never re-created, so the view is preserved.
  useEffect(() => {
    function onChange() { if (!document.fullscreenElement) setFs((v) => (v === "native" ? "off" : v)); }
    document.addEventListener("fullscreenchange", onChange);
    return () => { document.removeEventListener("fullscreenchange", onChange); };
  }, []);
  useEscapeHandler(ESCAPE_PRIORITY.TOOL_STEP, () => {
    if (capture) { setCapture(null); return "Cancelled Street View capture"; }
    if (marking || mark) { setMarking(false); clearMark(); return "Cancelled pole marking"; }
    if (fs === "workspace") { setFs("off"); return "Exited Street View fullscreen"; }
    return false;
  });
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    const t = setTimeout(() => {
      if (panoRef.current) g?.maps?.event?.trigger(panoRef.current, "resize");
      if (mapRef.current) g?.maps?.event?.trigger(mapRef.current, "resize");
    }, 150);
    return () => clearTimeout(t);
  }, [fs]);
  async function toggleFs() {
    if (fs !== "off") {
      if (fs === "native" && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setFs("off"); return;
    }
    const el = wrapRef.current;
    if (el?.requestFullscreen && document.fullscreenEnabled) {
      try { await el.requestFullscreen(); setFs("native"); return; } catch { /* fall through */ }
    }
    setFs("workspace");
  }

  function findLidar() {
    if (!mark) return;
    const t = Number(tol);
    if (!Number.isFinite(t) || t <= 0 || t > 50) { setLidarMsg("Enter a search tolerance between 0 and 50 m."); return; }
    const r = matchLatLngToLidar(mark.lat, mark.lng, t);
    if (r.ok) { setLidarMatch({ placement: r.placement, dist_m: r.dist_m, accepted: false }); setLidarMsg(null); }
    else { setLidarMatch(null); setLidarMsg(r.reason); }
  }

  // The New Pole dialog lives outside this panel; leave full screen first so
  // it is visible (a fullscreen element hides everything outside it).
  async function placeHere() {
    if (!mark) return;
    if (fs === "native" && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    if (fs !== "off") setFs("off");
    onPlaceHere({ lat: mark.lat, lng: mark.lng, lidar: lidarMatch?.accepted ? lidarMatch.placement : null, capture: meta ? { panoId: meta.panoId, imageDate: meta.imageDate, cameraLat: meta.lat, cameraLng: meta.lng, heading: pov.heading, pitch: pov.pitch, zoom: pov.zoom, capturedAt: new Date().toISOString() } : undefined });
  }

  // A pole was created from the mark: clear the temporary placement.
  useEffect(() => { if (placedKey > 0) { setMark(null); setMarkConfirmed(false); setLidarMatch(null); setLidarMsg(null); setMarking(false); } }, [placedKey]);

  function clearMark() { setMark(null); setMarkConfirmed(false); setLidarMatch(null); setLidarMsg(null); }

  // Open at the selected pole when it has coordinates.
  useEffect(() => {
    if (ready && active?.gpsLat != null && active?.gpsLng != null) void openNearest({ lat: active.gpsLat, lng: active.gpsLng }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, activePoleId, active?.gpsLat, active?.gpsLng]);

  async function refreshMeta() {
    const pano = panoRef.current; const svc = svcRef.current;
    const id = pano?.getPano?.(); if (!id || !svc) return;
    try {
      const { data } = await svc.getPanorama({ pano: id });
      const loc = data.location;
      setMeta({ panoId: loc.pano, lat: loc.latLng.lat(), lng: loc.latLng.lng(), imageDate: data.imageDate || undefined, description: loc.description || loc.shortDescription || undefined, copyright: data.copyright || undefined, links: data.links?.length ?? 0 });
    } catch { /* metadata optional */ }
  }

  async function openNearest(at: LatLng, facePoint = false) {
    if (!svcRef.current || !panoRef.current) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    setBusy(true); setStatus(null);
    try {
      const { data } = await svcRef.current.getPanorama({ location: at, radius: 100, preference: g.maps.StreetViewPreference.NEAREST, sources: [g.maps.StreetViewSource.OUTDOOR] });
      const camLL = data.location.latLng;
      panoRef.current.setPano(data.location.pano);
      if (facePoint) {
        const φ1 = (camLL.lat() * Math.PI) / 180, φ2 = (at.lat * Math.PI) / 180, dλ = ((at.lng - camLL.lng()) * Math.PI) / 180;
        const h = (Math.atan2(Math.sin(dλ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ)) * 180) / Math.PI;
        if (Number.isFinite(h)) panoRef.current.setPov({ heading: (h + 360) % 360, pitch: 5 });
      }
      panoRef.current.setVisible(true);
    } catch {
      panoRef.current.setVisible(false); setMeta(null);
      setStatus("No Street View imagery within 100 m of this location.");
    } finally { setBusy(false); }
  }

  async function doSearch() {
    const q = search.trim(); if (!q) return;
    const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) { await openNearest({ lat: Number(m[1]), lng: Number(m[2]) }); return; }
    setBusy(true);
    try {
      const r = await geocode({ data: { address: q } });
      if (r.error || r.lat == null || r.lng == null) { setStatus(r.error ?? "Not found"); return; }
      await openNearest({ lat: r.lat, lng: r.lng });
    } catch (e) { setStatus((e as Error).message); } finally { setBusy(false); }
  }

  function startCapture() {
    setCapture({ dist: "", tag: "", type: "wood", insp: "Not inspected", notes: "", manualLat: "", manualLng: "" });
  }

  const dist = Number(capture?.dist);
  const est = meta && capture && Number.isFinite(dist) && dist > 0 && dist <= 200 ? destination(meta, pov.heading, dist) : null;
  const mLat = Number(capture?.manualLat), mLng = Number(capture?.manualLng);
  const manual = capture?.manualLat && capture?.manualLng && Math.abs(mLat) <= 90 && Math.abs(mLng) <= 180 ? { lat: mLat, lng: mLng } : null;

  function save() {
    if (!meta || !capture) return;
    const loc = manual ?? est; if (!loc) return;
    onCapture({
      lat: loc.lat, lng: loc.lng, locationStatus: manual ? "confirmed" : "estimated",
      poleTag: capture.tag.trim(), type: capture.type, inspectionStatus: capture.insp, inspectionNotes: capture.notes.trim(),
      capture: { panoId: meta.panoId, imageDate: meta.imageDate, cameraLat: meta.lat, cameraLng: meta.lng, heading: pov.heading, pitch: pov.pitch, zoom: pov.zoom, estDistance_m: est ? dist : undefined, capturedAt: new Date().toISOString() },
    });
    setCapture(null);
  }

  return (
    <div ref={wrapRef} className={fs === "off" ? "space-y-2 text-xs" : "fixed inset-0 z-[100] bg-background p-3 flex flex-col gap-2 text-xs overflow-auto"}>
      <div className="flex flex-wrap gap-1">
        <button onClick={toggleFs} className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border hover:bg-accent font-medium">
          {fs === "off" ? <><Maximize2 className="w-3.5 h-3.5" /> Full Screen</> : <><Minimize2 className="w-3.5 h-3.5" /> Exit Full Screen</>}
        </button>
        <button onClick={() => { setMarking((m) => !m); }} disabled={!ready} aria-pressed={marking}
          className={"inline-flex items-center gap-1 px-2 py-1 rounded-md border font-medium disabled:opacity-50 " + (marking ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent")}>
          <MapPin className="w-3.5 h-3.5" /> {marking ? "Marking — click the map" : "Mark Pole Location"}
        </button>
        {mark && markConfirmed && (
          <button onClick={() => void placeHere()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-primary text-primary-foreground font-medium">Place Pole Here</button>
        )}
      </div>
      <div className="flex gap-1">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSearch()}
            placeholder="Address, road, place or lat,lng" className={inp + " pl-7"} />
        </div>
        <button onClick={doSearch} disabled={!ready || busy} className="px-2 rounded-md border border-border hover:bg-accent disabled:opacity-50">Go</button>
        <button disabled={!ready || busy || active?.gpsLat == null} title="Nearest panorama to the selected pole"
          onClick={() => active?.gpsLat != null && active.gpsLng != null && openNearest({ lat: active.gpsLat, lng: active.gpsLng }, true)}
          className="px-2 rounded-md border border-border hover:bg-accent disabled:opacity-50"><Crosshair className="w-3.5 h-3.5" /></button>
      </div>

      <div className={fs === "off" ? "space-y-2" : "flex-1 min-h-0 grid grid-cols-[2fr_1fr] gap-2"}>
      <div className={"relative rounded-md overflow-hidden border border-border bg-muted " + (fs === "off" ? "aspect-[4/3]" : "h-full min-h-[300px]")}>
        <div ref={ref} className="absolute inset-0" />
        {meta && groundOffsets
          ? <StreetView3DOverlay poles={poles} spans={spans} activePoleId={activePoleId} meta={meta} pov={pov} size={pvSize} groundOffsets={groundOffsets} onSelectPole={onSelectPole} />
          : <NetworkOverlay poles={poles} spans={spans} activePoleId={activePoleId} meta={meta} pov={pov} size={pvSize} groundOffsets={groundOffsets} onSelectPole={onSelectPole} />}
        {meta && <div className="absolute bottom-1 left-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] text-muted-foreground pointer-events-none">Design overlay (KMZ geometry) · {groundOffsets ? "3D model · terrain from Google elevation" : "flat drawing · flat ground assumed"}</div>}
        {(!ready || busy) && !err && <div className="absolute inset-0 grid place-items-center text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /></div>}
        {err && <div className="absolute inset-0 grid place-items-center text-destructive p-3 text-center">{err}</div>}
        {ready && !busy && !meta && !err && <div className="absolute inset-0 grid place-items-center p-3 text-center text-muted-foreground">{status ?? "Search a place, or select a pole with GPS coordinates."}</div>}
      </div>
      <div className={"relative rounded-md overflow-hidden border " + (marking ? "border-primary ring-1 ring-primary" : "border-border") + " " + (fs === "off" ? "h-40" : "h-full min-h-[300px]")}>
        <div ref={mapDivRef} className="absolute inset-0" />
        {marking && <div className="absolute top-1 left-1 right-1 rounded bg-background/90 px-1.5 py-0.5 text-[10px]">Click the map at the pole's base. The Street View camera position is not used as the pole location.</div>}
      </div>
      </div>
      {status && meta && <div className="text-destructive">{status}</div>}

      {mark && (
        <div className="rounded-md border border-primary/40 p-2 space-y-1 text-[11px]">
          <div className="flex items-center justify-between font-medium"><span>Marked location</span>
            <button onClick={clearMark} title="Clear Marked Location" className="p-0.5 rounded hover:bg-accent"><X className="w-3 h-3" /></button></div>
          <div><span className="text-muted-foreground">Latitude / Longitude (WGS84):</span> {mark.lat.toFixed(7)}, {mark.lng.toFixed(7)}</div>
          <div><span className="text-muted-foreground">Source:</span> Manual Street View / Map Placement · <b>{lidarMatch?.accepted ? "LiDAR-matched" : "map-selected (unverified)"}</b></div>
          <div><span className="text-muted-foreground">Elevation:</span> {lidarMatch?.accepted ? `${lidarMatch.placement.groundElevation_ft.toFixed(2)} ft (${lidarMatch.placement.verticalDatum})` : "not available — no verified source"}</div>
          <div className="rounded bg-muted/50 p-1.5 space-y-1">
            <div className="flex items-end gap-1">
              <label className="flex-1">LiDAR search tolerance (m)<input className={inp} inputMode="decimal" value={tol} onChange={(e) => setTol(e.target.value)} /></label>
              <button onClick={findLidar} className="px-2 py-1 rounded-md border border-border hover:bg-accent">Find LiDAR point</button>
            </div>
            {lidarMsg && <div className="flex gap-1 text-amber-600"><AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />{lidarMsg}</div>}
            {lidarMatch && (
              <div className="space-y-0.5">
                <div>Nearest point {lidarMatch.dist_m.toFixed(2)} m away in {lidarMatch.placement.dataset}</div>
                <div>X {lidarMatch.placement.X.toFixed(3)} · Y {lidarMatch.placement.Y.toFixed(3)} · Z {lidarMatch.placement.Z.toFixed(3)} {lidarMatch.placement.unit}</div>
                <div className="text-muted-foreground truncate">CRS: {lidarMatch.placement.crsLabel}</div>
                <label className="flex items-center gap-1"><input type="checkbox" checked={lidarMatch.accepted} onChange={(e) => setLidarMatch({ ...lidarMatch, accepted: e.target.checked })} /> Use this LiDAR point for the pole (confirm it is the right spot)</label>
              </div>
            )}
          </div>
          <div className="flex gap-1">
            {!markConfirmed
              ? <button onClick={() => { setMarkConfirmed(true); setMarking(false); }} className="flex-1 py-1 rounded-md bg-primary text-primary-foreground font-medium">Confirm Marked Location</button>
              : <button onClick={() => void placeHere()} className="flex-1 py-1 rounded-md bg-primary text-primary-foreground font-medium">Place Pole Here</button>}
            <button onClick={() => void openNearest(mark, true)} className="px-2 py-1 rounded-md border border-border hover:bg-accent">View in Street View</button>
            <button onClick={() => { clearMark(); setMarking(false); }} className="px-2 py-1 rounded-md border border-border hover:bg-accent">Cancel Placement</button>
          </div>
        </div>
      )}

      {meta && (
        <div className="rounded-md border border-border p-2 space-y-0.5 text-[11px]">
          <div><span className="text-muted-foreground">Imagery date:</span> <b>{meta.imageDate ?? "not supplied by Google"}</b></div>
          <div className="text-muted-foreground">Historical dates: Google's supported Street View API only returns the current panorama for a location, not a list of older dates, so no historical selector is offered.</div>
          <div><span className="text-muted-foreground">Camera:</span> {meta.lat.toFixed(7)}, {meta.lng.toFixed(7)}</div>
          <div><span className="text-muted-foreground">Heading / pitch / zoom:</span> {pov.heading.toFixed(1)}° / {pov.pitch.toFixed(1)}° / {pov.zoom.toFixed(1)}</div>
          {meta.description && <div className="truncate"><span className="text-muted-foreground">Place:</span> {meta.description}</div>}
          <div className="truncate text-muted-foreground">Pano {meta.panoId} · {meta.links} linked · {meta.copyright}</div>
        </div>
      )}

      {!capture ? (
        <button onClick={startCapture} disabled={!meta} className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md bg-primary text-primary-foreground font-medium disabled:opacity-50">
          <Camera className="w-3.5 h-3.5" /> Capture Pole from Street View
        </button>
      ) : (
        <div className="rounded-md border border-primary/40 p-2 space-y-1.5">
          <div className="font-medium">Capture pole — turn the view so the pole is centred</div>
          <div className="grid grid-cols-2 gap-1.5">
            <label>Pole ID<input className={inp} value={capture.tag} onChange={(e) => setCapture({ ...capture, tag: e.target.value })} /></label>
            <label>Material<select className={inp} value={capture.type} onChange={(e) => setCapture({ ...capture, type: e.target.value as PoleState["type"] })}>
              <option value="wood">Wood</option><option value="concrete">Concrete</option><option value="steel">Steel</option>
            </select></label>
            <label className="col-span-2">Inspection status<select className={inp} value={capture.insp} onChange={(e) => setCapture({ ...capture, insp: e.target.value })}>
              {["Not inspected", "Inspected — OK", "Needs attention", "Needs field visit"].map((s) => <option key={s}>{s}</option>)}
            </select></label>
            <label className="col-span-2">Notes<textarea rows={2} className={inp} value={capture.notes} onChange={(e) => setCapture({ ...capture, notes: e.target.value })} /></label>
          </div>
          <div className="rounded bg-muted/50 p-1.5 space-y-1">
            <div className="flex items-center gap-1 font-medium"><MapPin className="w-3 h-3" /> Pole location</div>
            <label>Estimated distance from camera to pole (m)<input className={inp} inputMode="decimal" value={capture.dist} onChange={(e) => setCapture({ ...capture, dist: e.target.value })} placeholder="e.g. 12" /></label>
            {est && <div>Estimate along heading {pov.heading.toFixed(1)}°: {est.lat.toFixed(7)}, {est.lng.toFixed(7)}</div>}
            <div className="text-muted-foreground">Or enter surveyed / LiDAR coordinates (overrides the estimate):</div>
            <div className="grid grid-cols-2 gap-1">
              <input className={inp} placeholder="Latitude" value={capture.manualLat} onChange={(e) => setCapture({ ...capture, manualLat: e.target.value })} />
              <input className={inp} placeholder="Longitude" value={capture.manualLng} onChange={(e) => setCapture({ ...capture, manualLng: e.target.value })} />
            </div>
            {!manual && <div className="flex gap-1 text-amber-600"><AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> A Street View image can't give an exact pole coordinate. This pole will be saved as <b>estimated</b> until you confirm it.</div>}
          </div>
          <div className="flex gap-1.5">
            <button onClick={save} disabled={!manual && !est} className="flex-1 py-1 rounded-md bg-primary text-primary-foreground font-medium disabled:opacity-50">Confirm & save pole</button>
            <button onClick={() => setCapture(null)} className="px-3 py-1 rounded-md border border-border hover:bg-accent">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
