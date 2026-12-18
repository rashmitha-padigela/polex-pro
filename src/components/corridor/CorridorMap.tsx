import { useEffect, useRef, useState } from "react";
import { loadMaps } from "@/components/pole-designer/GoogleMapPanel";
import type { CorridorPole, SpanResult, Status } from "@/lib/corridor/engine";
import type { CorridorProjection } from "@/lib/corridor/coords";
import { findSnapTarget } from "@/lib/corridor/spans";

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Props {
  poles: CorridorPole[];
  spans: SpanResult[];
  poleStatus: Record<string, Status>;
  selected: Set<string>;
  placing: boolean;
  snapping: boolean;
  proj: CorridorProjection;
  onAdd: (lat: number, lng: number, splitSpanId?: string) => void;
  onFinishRoute: () => void;
  onMove: (id: string, lat: number, lng: number) => void;
  onSelect: (id: string, additive: boolean) => void;
  onElevations: (updates: { id: string; elev: number; lat: number; lng: number }[]) => void;
  onCursorMove?: (lat: number, lng: number, snapLabel: string | null) => void;
}

/** Resolve a CSS theme token to a colour string the map API accepts. */
function token(name: string): string {
  if (typeof window === "undefined") return "";
  const probe = document.createElement("span");
  probe.style.color = `var(${name})`;
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c || "";
}
const STATUS_TOKEN: Record<Status, string> = { pass: "--success", warn: "--warning", fail: "--destructive", review: "--muted-foreground" };

export function CorridorMap(p: Props) {
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<any>(null);
  const markers = useRef(new Map<string, any>());
  const lines = useRef<any[]>([]);
  const spanLabels = useRef<any[]>([]);
  const previewLine = useRef<any>(null);
  const previewLabel = useRef<any>(null);
  const snapMarker = useRef<any>(null);
  const elevSvc = useRef<any>(null);
  const pending = useRef(new Set<string>());
  const cb = useRef(p); cb.current = p;
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [snapHint, setSnapHint] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    loadMaps().then(() => {
      if (off || !el.current) return;
      const g = (window as any).google;
      const first = cb.current.poles[0];
      const m = new g.maps.Map(el.current, {
        center: first ? { lat: first.lat, lng: first.lng } : { lat: 39.7684, lng: -86.1581 },
        zoom: first ? 18 : 16, mapTypeId: "hybrid", tilt: 45, heading: 0,
        rotateControl: true, streetViewControl: false, fullscreenControl: true, mapTypeControl: true,
        draggableCursor: "crosshair",
        disableDoubleClickZoom: true,
      });
      m.addListener("click", (e: any) => {
        if (!cb.current.placing) return;
        let lat = e.latLng.lat();
        let lng = e.latLng.lng();
        let splitSpanId: string | undefined;
        if (cb.current.snapping && cb.current.poles.length > 0) {
          const snap = findSnapTarget({ lat, lng }, cb.current.poles, cb.current.proj, 25);
          if (snap) {
            lat = snap.lat;
            lng = snap.lng;
            if (snap.kind === "span") splitSpanId = snap.spanId;
          }
        }
        cb.current.onAdd(lat, lng, splitSpanId);
      });
      m.addListener("dblclick", () => {
        if (cb.current.placing) cb.current.onFinishRoute();
      });
      m.addListener("mousemove", (e: any) => {
        const rawLat = e.latLng.lat(), rawLng = e.latLng.lng();
        let lat = rawLat, lng = rawLng;
        let label: string | null = null;
        if (cb.current.placing && cb.current.snapping && cb.current.poles.length > 0) {
          const snap = findSnapTarget({ lat: rawLat, lng: rawLng }, cb.current.poles, cb.current.proj, 25);
          if (snap) {
            lat = snap.lat; lng = snap.lng;
            label = snap.kind === "span" ? `Snap: Split Span ${snap.label}` : `Snap: Pole ${snap.label}`;
          }
        }
        setSnapHint(label);
        cb.current.onCursorMove?.(lat, lng, label);

        if (snapMarker.current) {
          snapMarker.current.setVisible(!!label && cb.current.placing);
          if (label) snapMarker.current.setPosition({ lat, lng });
        }

        // Live preview line with span length and bearing/deflection angle
        const poles = cb.current.poles;
        if (cb.current.placing && poles.length > 0 && previewLine.current && previewLabel.current) {
          const prev = poles[poles.length - 1]!;
          const pPrev = cb.current.proj.latLngToSceneFt(prev.lat, prev.lng);
          const pCur = cb.current.proj.latLngToSceneFt(lat, lng);
          const dx = pCur.x_ft - pPrev.x_ft;
          const dy = -(pCur.z_ft - pPrev.z_ft); // north positive
          const dist = Math.hypot(dx, dy);
          const azDeg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
          let deflText = "";
          if (poles.length >= 2) {
            const p2 = poles[poles.length - 2]!;
            const pp2 = cb.current.proj.latLngToSceneFt(p2.lat, p2.lng);
            const prevAz = ((Math.atan2(pPrev.x_ft - pp2.x_ft, -(pPrev.z_ft - pp2.z_ft)) * 180) / Math.PI + 360) % 360;
            let diff = azDeg - prevAz;
            while (diff > 180) diff -= 360;
            while (diff < -180) diff += 360;
            deflText = ` · Δ${Math.abs(diff).toFixed(1)}°`;
          }
          previewLine.current.setPath([{ lat: prev.lat, lng: prev.lng }, { lat, lng }]);
          previewLine.current.setVisible(true);
          previewLabel.current.setPosition({ lat: (prev.lat + lat) / 2, lng: (prev.lng + lng) / 2 });
          previewLabel.current.setLabel({
            text: `${dist.toFixed(1)} ft · ${azDeg.toFixed(0)}°${deflText}`,
            color: token("--foreground") || "#0f172a",
            fontSize: "11px",
            fontWeight: "600",
          });
          previewLabel.current.setVisible(dist > 1);
        } else {
          previewLine.current?.setVisible(false);
          previewLabel.current?.setVisible(false);
        }
      });
      previewLine.current = new g.maps.Polyline({
        map: m, path: [], strokeColor: token("--primary") || "#2563eb", strokeWeight: 2, strokeOpacity: 0.9,
        icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 1, scale: 3 }, offset: "0", repeat: "14px" }],
        clickable: false, visible: false,
      });
      previewLabel.current = new g.maps.Marker({
        map: m, clickable: false, visible: false,
        icon: { path: g.maps.SymbolPath.CIRCLE, scale: 0, fillOpacity: 0, strokeOpacity: 0 },
      });
      snapMarker.current = new g.maps.Marker({
        map: m, clickable: false, visible: false,
        icon: { path: g.maps.SymbolPath.CIRCLE, scale: 10, fillOpacity: 0.2, fillColor: token("--primary") || "#2563eb", strokeColor: token("--primary") || "#2563eb", strokeWeight: 2 },
      });
      map.current = m;
      elevSvc.current = g.maps.ElevationService ? new g.maps.ElevationService() : null;
      setReady(true);
    }).catch((e) => setErr((e as Error).message));
    return () => { off = true; };
  }, []);

  useEffect(() => {
    map.current?.setOptions({ draggableCursor: p.placing ? "crosshair" : "grab" });
    if (!p.placing) {
      previewLine.current?.setVisible(false);
      previewLabel.current?.setVisible(false);
      snapMarker.current?.setVisible(false);
      setSnapHint(null);
    }
  }, [p.placing]);

  // Ground elevation for poles that have none yet (new or moved).
  useEffect(() => {
    if (!ready || !elevSvc.current) return;
    const need = p.poles.filter((x) => x.groundElev_ft == null && !pending.current.has(`${x.id}@${x.lat},${x.lng}`));
    if (!need.length) return;
    need.forEach((x) => pending.current.add(`${x.id}@${x.lat},${x.lng}`));
    elevSvc.current.getElevationForLocations({ locations: need.map((x) => ({ lat: x.lat, lng: x.lng })) }, (res: any[], status: string) => {
      need.forEach(x => pending.current.delete(`${x.id}@${x.lat},${x.lng}`));
      if (status !== "OK" || !res) return;
      cb.current.onElevations(need.flatMap((x, i) => Number.isFinite(res[i]?.elevation) ? [{ id: x.id, lat: x.lat, lng: x.lng, elev: res[i].elevation / 0.3048 }] : []));
    });
  }, [ready, p.poles]);

  useEffect(() => {
    if (!ready) return;
    const g = (window as any).google;
    const seen = new Set<string>();
    const ring = token("--primary"), bg = token("--background");
    for (const pole of p.poles) {
      seen.add(pole.id);
      const sel = p.selected.has(pole.id);
      const icon = { path: g.maps.SymbolPath.CIRCLE, scale: sel ? 9 : 7, fillColor: token(STATUS_TOKEN[p.poleStatus[pole.id] ?? "review"]), fillOpacity: 1, strokeColor: sel ? ring : bg, strokeWeight: sel ? 3 : 2 };
      let mk = markers.current.get(pole.id);
      if (!mk) {
        mk = new g.maps.Marker({ map: map.current, draggable: true, position: { lat: pole.lat, lng: pole.lng } });
        mk.addListener("dragend", (e: any) => cb.current.onMove(pole.id, e.latLng.lat(), e.latLng.lng()));
        mk.addListener("click", (e: any) => cb.current.onSelect(pole.id, !!(e.domEvent?.shiftKey || e.domEvent?.ctrlKey || e.domEvent?.metaKey)));
        markers.current.set(pole.id, mk);
      }
      mk.setPosition({ lat: pole.lat, lng: pole.lng });
      mk.setIcon(icon);
      mk.setLabel({ text: pole.label, color: bg, fontSize: "10px", fontWeight: "600" });
    }
    for (const [id, mk] of markers.current) if (!seen.has(id)) { mk.setMap(null); markers.current.delete(id); }
    for (const l of lines.current) l.setMap(null);
    for (const lbl of spanLabels.current) lbl.setMap(null);
    const nextLabels: any[] = [];
    lines.current = p.spans.map((s) => {
      const a = p.poles.find((x) => x.id === s.fromId), b = p.poles.find((x) => x.id === s.toId);
      if (a && b) {
        nextLabels.push(new g.maps.Marker({
          map: map.current,
          position: { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 },
          clickable: false,
          icon: { path: g.maps.SymbolPath.CIRCLE, scale: 0, fillOpacity: 0, strokeOpacity: 0 },
          label: { text: `${s.length_ft.toFixed(0)} ft`, color: bg, fontSize: "10px", fontWeight: "700" },
        }));
      }
      return new g.maps.Polyline({ map: map.current, path: a && b ? [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }] : [],
        strokeColor: token(STATUS_TOKEN[s.status]), strokeWeight: 4, strokeOpacity: 0.95, clickable: false });
    });
    spanLabels.current = nextLabels;
  }, [ready, p.poles, p.spans, p.poleStatus, p.selected]);

  if (err) return <div className="h-full grid place-items-center text-sm text-destructive p-6 text-center">Map unavailable: {err}</div>;
  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" />
      {snapHint && p.placing && (
        <div className="pointer-events-none absolute top-14 left-3 rounded border border-primary/50 bg-card/95 px-2.5 py-1 text-xs font-medium text-primary shadow">
          {snapHint}
        </div>
      )}
    </div>
  );
}
