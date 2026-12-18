import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Crosshair, Layers, Map as MapIcon, Mountain, Satellite, EyeOff, Eye, Maximize2 } from "lucide-react";
import { MarkerClusterer, SuperClusterAlgorithm } from "@googlemaps/markerclusterer";
import { ImportedLayerRenderer } from "./ImportedLayerRenderer";
import type { ImportResult } from "@/lib/importers";
import { coordinateErrorCm } from "@/lib/coordinates";

type Coord = { lat: number; lng: number };

export interface MapPole {
  id: string;
  label: string;
  lat?: number;
  lng?: number;
  poleNumber?: string;
  height_ft?: number;
  type?: string;
  status?: string;
  groundElevation_ft?: number;
  elevationSource?: string;
  sourceLat?: number;
  sourceLng?: number;
  sourceCrs?: string;
}

interface Props {
  poles: MapPole[];
  activePoleId: string;
  onPickCoords: (poleId: string, c: Coord) => void;
  className?: string;
  importedDataset?: ImportResult | null;
  /** PLS-CADD layer toggles + map selection sync (optional). */
  plsVisibleTypes?: Set<string> | null;
  plsSelectedId?: string | null;
  onPlsSelect?: (assetId: string | null) => void;
  /** When true, the map fills its container and taller aspect. */
  fullHeight?: boolean;
  /** When true, clusters markers at low zoom. Defaults to true when > 20 poles. */
  cluster?: boolean;
}

const BROWSER_KEY = (import.meta.env.VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_BROWSER_KEY as string | undefined) ?? "";
const TRACKING_ID = (import.meta.env.VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_TRACKING_ID as string | undefined) ?? "";

let mapsLoaded: Promise<void> | null = null;

export function loadMaps(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((window as any).google?.maps) return Promise.resolve();
  if (mapsLoaded) return mapsLoaded;
  mapsLoaded = new Promise((resolve, reject) => {
    if (!BROWSER_KEY) { reject(new Error("Google Maps browser key not configured")); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__initGMap = () => resolve();
    const s = document.createElement("script");
    const params = new URLSearchParams({ key: BROWSER_KEY, loading: "async", libraries: "places,marker", callback: "__initGMap" });
    if (TRACKING_ID) params.set("channel", TRACKING_ID);
    s.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    s.async = true;
    s.onerror = () => reject(new Error("Failed to load Google Maps"));
    document.head.appendChild(s);
  });
  return mapsLoaded;
}

const MAP_TYPES = [
  { id: "roadmap", label: "Road", Icon: MapIcon },
  { id: "satellite", label: "Satellite", Icon: Satellite },
  { id: "terrain", label: "Terrain", Icon: Mountain },
  { id: "hybrid", label: "Hybrid", Icon: Layers },
] as const;

function infoHtml(p: MapPole): string {
  const errorCm = p.lat != null && p.lng != null && p.sourceLat != null && p.sourceLng != null
    ? coordinateErrorCm({ lat: p.lat, lng: p.lng }, { lat: p.sourceLat, lng: p.sourceLng })
    : undefined;
  const rows: Array<[string, string | number | undefined]> = [
    ["Pole ID", p.id],
    ["Pole #", p.poleNumber ?? p.label],
    ["Type", p.type],
    ["Status", p.status],
    ["Latitude", p.lat?.toFixed(8)],
    ["Longitude", p.lng?.toFixed(8)],
    ["Source CRS", p.sourceCrs],
    ["Coordinate error", errorCm != null ? `${errorCm.toFixed(2)} cm` : undefined],
    ["Ground elev", p.groundElevation_ft != null ? `${p.groundElevation_ft.toFixed(2)} ft (${p.elevationSource ?? "?"})` : undefined],
    ["Height", p.height_ft != null ? `${p.height_ft} ft` : undefined],
  ];
  const body = rows
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `<div style="display:flex;gap:8px;font-size:12px;line-height:1.4"><span style="color:#64748b;min-width:80px">${k}</span><span style="color:#0f172a;font-weight:500">${v}</span></div>`)
    .join("");
  return `<div style="font-family:system-ui,sans-serif;min-width:220px"><div style="font-weight:700;font-size:13px;margin-bottom:6px;color:#0057D9">${p.label}</div>${body}</div>`;
}

export function GoogleMapPanel({
  poles, activePoleId, onPickCoords, className, importedDataset, fullHeight, cluster,
  plsVisibleTypes = null, plsSelectedId = null, onPlsSelect,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const markersRef = useRef<Map<string, any>>(new Map());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clustererRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const infoRef = useRef<any>(null);
  const didInitialFit = useRef(false);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mapType, setMapType] = useState<string>("roadmap");
  const [search, setSearch] = useState("");
  const [overlayVisible, setOverlayVisible] = useState(true);

  const active = poles.find((p) => p.id === activePoleId);
  const geoPoles = useMemo(() => poles.filter((p) => p.lat != null && p.lng != null), [poles]);
  const useCluster = cluster ?? geoPoles.length > 20;

  function fitToAll() {
    if (!mapRef.current || !geoPoles.length) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    const b = new g.maps.LatLngBounds();
    for (const p of geoPoles) b.extend({ lat: p.lat!, lng: p.lng! });
    if (geoPoles.length === 1) {
      mapRef.current.setCenter({ lat: geoPoles[0].lat!, lng: geoPoles[0].lng! });
      mapRef.current.setZoom(18);
    } else {
      mapRef.current.fitBounds(b, 60);
    }
  }

  useEffect(() => {
    let cancelled = false;
    loadMaps()
      .then(() => {
        if (cancelled || !ref.current) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const g = (window as any).google;
        const first = geoPoles[0];
        const center = first ? { lat: first.lat!, lng: first.lng! } : { lat: 37.7749, lng: -122.4194 };
        const map = new g.maps.Map(ref.current, {
          center, zoom: first ? 15 : 10, mapTypeId: mapType,
          streetViewControl: false, fullscreenControl: false, mapTypeControl: false,
        });
        map.addListener("click", (e: { latLng: { lat: () => number; lng: () => number } }) => {
          onPickCoords(activePoleId, { lat: e.latLng.lat(), lng: e.latLng.lng() });
        });
        mapRef.current = map;
        infoRef.current = new g.maps.InfoWindow();
        setReady(true);
      })
      .catch((e) => setErr((e as Error).message));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (mapRef.current) mapRef.current.setMapTypeId(mapType); }, [mapType]);

  // Sync markers for all poles
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    const seen = new Set<string>();
    const added: unknown[] = [];
    for (const p of poles) {
      if (p.lat == null || p.lng == null) continue;
      seen.add(p.id);
      let m = markersRef.current.get(p.id);
      const isActive = p.id === activePoleId;
      if (!m) {
        m = new g.maps.Marker({
          position: { lat: p.lat, lng: p.lng },
          map: useCluster ? null : mapRef.current,
          label: { text: p.label, color: "#fff", fontSize: "10px", fontWeight: "600" },
          title: p.label,
        });
        m.addListener("click", () => {
          infoRef.current?.setContent(infoHtml(p));
          infoRef.current?.open({ anchor: m, map: mapRef.current });
        });
        markersRef.current.set(p.id, m);
        added.push(m);
      } else {
        m.setPosition({ lat: p.lat, lng: p.lng });
      }
      m.setIcon({
        path: g.maps.SymbolPath.CIRCLE,
        scale: isActive ? 12 : 8,
        fillColor: isActive ? "#0057D9" : "#dc2626",
        fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2,
      });
      m.setZIndex(isActive ? 999 : 1);
    }
    for (const [id, m] of markersRef.current) {
      if (!seen.has(id)) { m.setMap(null); markersRef.current.delete(id); }
    }
    // Clusterer sync
    if (useCluster) {
      if (!clustererRef.current) {
        clustererRef.current = new MarkerClusterer({
          map: mapRef.current,
          markers: [...markersRef.current.values()],
          algorithm: new SuperClusterAlgorithm({ radius: 80, maxZoom: 18 }),
        });
      } else {
        clustererRef.current.clearMarkers();
        clustererRef.current.addMarkers([...markersRef.current.values()]);
      }
    } else if (clustererRef.current) {
      clustererRef.current.clearMarkers();
      clustererRef.current = null;
      for (const m of markersRef.current.values()) m.setMap(mapRef.current);
    }
    // Initial fit-to-project once we have poles
    if (!didInitialFit.current && geoPoles.length) { fitToAll(); didInitialFit.current = true; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, poles, activePoleId, useCluster]);

  useEffect(() => {
    if (!ready || !mapRef.current || active?.lat == null || active?.lng == null) return;
    mapRef.current.panTo({ lat: active.lat, lng: active.lng });
  }, [ready, active?.lat, active?.lng]);

  function doSearch() {
    if (!ready || !search.trim()) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    const m = search.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) {
      const lat = Number(m[1]), lng = Number(m[2]);
      onPickCoords(activePoleId, { lat, lng });
      mapRef.current.setCenter({ lat, lng });
      mapRef.current.setZoom(18);
      return;
    }
    const geo = new g.maps.Geocoder();
    geo.geocode({ address: search }, (results: Array<{ geometry: { location: { lat: () => number; lng: () => number } } }>, status: string) => {
      if (status === "OK" && results?.[0]) {
        const loc = results[0].geometry.location;
        const lat = loc.lat(), lng = loc.lng();
        onPickCoords(activePoleId, { lat, lng });
        mapRef.current.setCenter({ lat, lng });
        mapRef.current.setZoom(18);
      }
    });
  }

  function useGps() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (p) => onPickCoords(activePoleId, { lat: p.coords.latitude, lng: p.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-1.5 mb-2">
        <div className="relative flex-1 min-w-[140px]">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && doSearch()}
            placeholder="Address or lat,lng"
            className="w-full pl-7 pr-2 py-1.5 rounded-md border border-input bg-background text-xs focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>
        <button onClick={doSearch} className="px-2 py-1.5 rounded-md border border-border bg-background text-xs hover:bg-accent">Go</button>
        <button onClick={useGps} title="Use my location" className="p-1.5 rounded-md border border-border bg-background hover:bg-accent">
          <Crosshair className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={fitToAll}
          disabled={!geoPoles.length}
          title="Zoom to fit all poles"
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-border bg-background text-xs hover:bg-accent disabled:opacity-50"
        >
          <Maximize2 className="w-3.5 h-3.5" /> Zoom to project ({geoPoles.length})
        </button>
      </div>
      <div className="flex items-center gap-1 mb-2">
        {MAP_TYPES.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setMapType(id)}
            className={
              "inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition " +
              (mapType === id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-muted-foreground hover:text-foreground")
            }
          >
            <Icon className="w-3 h-3" /> {label}
          </button>
        ))}
        {importedDataset && (
          <button
            onClick={() => setOverlayVisible((v) => !v)}
            title={`${importedDataset.featureCollection.features.length} imported feature(s)`}
            className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-border bg-background hover:bg-accent"
          >
            {overlayVisible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            {importedDataset.format.toUpperCase()} overlay
          </button>
        )}
      </div>
      <div className={"relative rounded-lg overflow-hidden border border-border bg-muted " + (fullHeight ? "h-full min-h-[400px]" : "aspect-video")}>
        <div ref={ref} className="absolute inset-0" />
        <ImportedLayerRenderer
          map={mapRef.current}
          dataset={importedDataset ?? null}
          visible={overlayVisible}
          visibleTypes={plsVisibleTypes}
          selectedAssetId={plsSelectedId}
          onSelectAsset={onPlsSelect}
        />
        {!ready && !err && (
          <div className="absolute inset-0 grid place-items-center text-[11px] text-muted-foreground">Loading map…</div>
        )}
        {err && (
          <div className="absolute inset-0 grid place-items-center text-[11px] text-destructive p-3 text-center">{err}</div>
        )}
      </div>
      {active?.lat != null && active?.lng != null && (
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${active.lat},${active.lng}`}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block text-[11px] text-primary hover:underline"
        >
          Open {active.label} in Google Maps ({active.lat.toFixed(8)}, {active.lng.toFixed(8)})
        </a>
      )}
    </div>
  );
}
