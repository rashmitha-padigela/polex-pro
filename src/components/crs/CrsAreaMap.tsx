import { useEffect, useRef, useState } from "react";
import type { Bbox } from "@/lib/crs/api";

interface Props {
  bbox: Bbox | null;
  pickMode: boolean;
  pickedBbox: Bbox | null;
  onPickArea?: (bbox: Bbox) => void;
  height?: number;
}

export function CrsAreaMap({ bbox, pickMode, pickedBbox, onPickArea, height = 180 }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const areaLayerRef = useRef<import("leaflet").Rectangle | null>(null);
  const pickLayerRef = useRef<import("leaflet").Rectangle | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const pickModeRef = useRef(pickMode);
  const onPickRef = useRef(onPickArea);
  const [mapReady, setMapReady] = useState(false);
  pickModeRef.current = pickMode;
  onPickRef.current = onPickArea;

  useEffect(() => {
    let cancelled = false;
    let dragStart: import("leaflet").LatLng | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    async function mount() {
      try {
        const mod = await import("leaflet");
        const L = ((mod as { default?: typeof import("leaflet") }).default ?? mod) as typeof import("leaflet");
        const host = hostRef.current as (HTMLDivElement & { _leaflet_id?: number }) | null;
        if (cancelled || !host || typeof L?.map !== "function") return;
        if (host._leaflet_id != null) {
          delete host._leaflet_id;
        }
        leafletRef.current = L;

        const map = L.map(host, {
          center: [20, 0],
          zoom: 1,
          attributionControl: false,
          zoomControl: true,
        });

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 18,
        }).addTo(map);

        map.on("click", (e) => {
          if (!pickModeRef.current) return;
          const pad = 0.05;
          const lat = e.latlng.lat;
          const lng = e.latlng.lng;
          onPickRef.current?.([lng - pad, lat - pad, lng + pad, lat + pad]);
        });

        map.on("mousedown", (e) => {
          if (!pickModeRef.current || !e.originalEvent.shiftKey) return;
          dragStart = e.latlng;
          map.dragging.disable();
        });

        map.on("mouseup", (e) => {
          if (!dragStart) return;
          const start = dragStart;
          dragStart = null;
          map.dragging.enable();
          const west = Math.min(start.lng, e.latlng.lng);
          const east = Math.max(start.lng, e.latlng.lng);
          const south = Math.min(start.lat, e.latlng.lat);
          const north = Math.max(start.lat, e.latlng.lat);
          if (Math.abs(east - west) > 0.001 && Math.abs(north - south) > 0.001) {
            onPickRef.current?.([west, south, east, north]);
          }
        });

        mapRef.current = map;
        setMapReady(true);
        resizeTimer = setTimeout(() => {
          if (!cancelled) {
            try { map.invalidateSize(); } catch { /* ignore */ }
          }
        }, 60);
      } catch {
        // Keep the dialog usable even if the preview map cannot initialize.
      }
    }

    void mount();

    return () => {
      cancelled = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      setMapReady(false);
      try { mapRef.current?.remove(); } catch { /* ignore */ }
      mapRef.current = null;
      areaLayerRef.current = null;
      pickLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;

    if (areaLayerRef.current) {
      areaLayerRef.current.remove();
      areaLayerRef.current = null;
    }

    if (bbox && bbox.length === 4 && bbox.every(Number.isFinite)) {
      const [w, s, e, n] = bbox;
      const south = Math.max(-85, Math.min(85, Math.min(s, n)));
      const north = Math.max(-85, Math.min(85, Math.max(s, n)));
      const west = Math.max(-180, Math.min(180, w));
      const east = e < west ? Math.min(360, e + 360) : Math.max(-180, Math.min(180, e));
      const bounds: [[number, number], [number, number]] = [
        [south, west],
        [north, east],
      ];
      try {
        areaLayerRef.current = L.rectangle(bounds, {
          color: "#1d4ed8",
          weight: 2,
          fillColor: "#3b82f6",
          fillOpacity: 0.2,
        }).addTo(map);
        if (north > south && east > west) {
          map.fitBounds(bounds, { padding: [16, 16], maxZoom: 10 });
        }
      } catch {
        // Never crash the dialog on degenerate area-of-use bounds.
      }
    }
  }, [bbox, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;

    if (pickLayerRef.current) {
      pickLayerRef.current.remove();
      pickLayerRef.current = null;
    }
    if (pickedBbox && pickedBbox.length === 4 && pickedBbox.every(Number.isFinite)) {
      const [w, s, e, n] = pickedBbox;
      try {
        pickLayerRef.current = L.rectangle(
          [[Math.min(s, n), Math.min(w, e)], [Math.max(s, n), Math.max(w, e)]],
          { color: "#dc2626", weight: 2, dashArray: "4 3", fillColor: "#ef4444", fillOpacity: 0.15 },
        ).addTo(map);
      } catch {
        // Ignore invalid picked rectangle.
      }
    }
  }, [pickedBbox, mapReady]);

  return (
    <div className="space-y-1">
      <div
        ref={hostRef}
        style={{ height }}
        className="w-full rounded border border-border overflow-hidden bg-muted"
      />
      {pickMode && (
        <div className="text-[10px] text-muted-foreground">
          Click a point or hold <kbd className="px-1 py-0.5 rounded bg-muted border border-border">Shift</kbd> + drag a rectangle to filter CRS covering that area (tightest first).
        </div>
      )}
    </div>
  );
}