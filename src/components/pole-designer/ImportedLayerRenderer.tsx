// Renders an ImportResult onto a google.maps.Map, preserving layer styles.
// Also fits the map to the imported bbox.

import { useEffect, useRef } from "react";
import type { ImportResult, EngineeringFeatureProperties } from "@/lib/importers";
import type { Feature, Geometry } from "geojson";

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Props {
  map: any | null;
  dataset: ImportResult | null;
  visible?: boolean;
  /** When set, only features whose plsAssetType is in the set are drawn. */
  visibleTypes?: Set<string> | null;
  /** Highlighted asset id (from the hierarchy panel). */
  selectedAssetId?: string | null;
  /** Fired when a feature is clicked on the map. */
  onSelectAsset?: (assetId: string | null) => void;
}

const DEFAULT_STROKE = "#2563eb";
const DEFAULT_FILL = "#3b82f640";

export function ImportedLayerRenderer({
  map, dataset, visible = true, visibleTypes = null, selectedAssetId = null, onSelectAsset,
}: Props) {
  const objectsRef = useRef<any[]>([]);
  const dataLayerRef = useRef<any | null>(null);

  // Cleanup helper
  const clear = () => {
    for (const o of objectsRef.current) o.setMap?.(null);
    objectsRef.current = [];
    if (dataLayerRef.current) {
      dataLayerRef.current.setMap(null);
      dataLayerRef.current = null;
    }
  };

  useEffect(() => {
    if (!map || !dataset) { clear(); return; }
    const g = (window as any).google;
    if (!g?.maps) return;
    clear();

    const dl = new g.maps.Data({ map });
    dl.addGeoJson(dataset.featureCollection);
    dl.setStyle((feat: any) => styleFor(g, feat, visible, visibleTypes, selectedAssetId));


    // Info window on click, showing attributes.
    const iw = new g.maps.InfoWindow();
    dl.addListener("click", (e: any) => {
      const feat: any = e.feature;
      const layer = feat.getProperty("layer") ?? "layer";
      const labels = feat.getProperty("labels") as Record<string, string> | undefined;
      const attrs = feat.getProperty("attributes") as Record<string, unknown> | undefined;
      const title = labels?.name ?? labels?.text ?? layer;
      const rows = attrs
        ? Object.entries(attrs).slice(0, 25).map(([k, v]) =>
            `<tr><td style="padding:2px 6px;color:#64748b;font-size:11px">${escapeHtml(k)}</td>` +
            `<td style="padding:2px 6px;font-size:11px">${escapeHtml(fmt(v))}</td></tr>`).join("")
        : "";
      iw.setContent(
        `<div style="font-family:system-ui;max-width:280px">` +
        `<div style="font-weight:600;font-size:12px;margin-bottom:4px">${escapeHtml(String(title))}</div>` +
        `<div style="font-size:10px;color:#64748b;margin-bottom:6px">${escapeHtml(String(layer))}</div>` +
        `<table style="border-collapse:collapse">${rows}</table>` +
        `</div>`,
      );
      iw.setPosition(e.latLng);
      iw.open(map);
      onSelectAsset?.((feat.getProperty("plsAssetId") as string | undefined) ?? null);
    });

    dataLayerRef.current = dl;

    // Fit to bbox
    if (dataset.bbox) {
      const [w, s, e, n] = dataset.bbox;
      const bounds = new g.maps.LatLngBounds({ lat: s, lng: w }, { lat: n, lng: e });
      // Skip degenerate bounds
      if (isFinite(w) && isFinite(s) && isFinite(e) && isFinite(n) && (w !== e || s !== n)) {
        map.fitBounds(bounds, 32);
      } else {
        map.setCenter({ lat: s, lng: w });
        map.setZoom(18);
      }
    }
    return () => clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, dataset]);

  // Restyle on visibility / layer-toggle / selection changes.
  useEffect(() => {
    const g = (window as any).google;
    if (!dataLayerRef.current || !g?.maps) return;
    dataLayerRef.current.setStyle((feat: any) => styleFor(g, feat, visible, visibleTypes, selectedAssetId));
  }, [visible, visibleTypes, selectedAssetId]);

  return null;
}

function styleFor(
  g: any,
  feat: any,
  visible: boolean,
  visibleTypes: Set<string> | null,
  selectedAssetId: string | null,
) {
  const s = (feat.getProperty("style") as EngineeringFeatureProperties["style"]) ?? {};
  const assetType = feat.getProperty("plsAssetType") as string | undefined;
  const assetId = feat.getProperty("plsAssetId") as string | undefined;
  const typeOn = !visibleTypes || !assetType || visibleTypes.has(assetType);
  const selected = !!assetId && assetId === selectedAssetId;
  const stroke = selected ? "#f59e0b" : (s.stroke ?? DEFAULT_STROKE);
  return {
    strokeColor: stroke,
    strokeWeight: (s.strokeWeight ?? 2) + (selected ? 3 : 0),
    strokeOpacity: s.strokeOpacity ?? 1,
    fillColor: selected ? "#f59e0b" : (s.fill ?? DEFAULT_FILL),
    fillOpacity: s.fillOpacity ?? 0.35,
    visible: visible && typeOn,
    zIndex: selected ? 999 : undefined,
    icon: {
      path: g.maps.SymbolPath.CIRCLE,
      scale: selected ? 8 : 5,
      fillColor: stroke,
      fillOpacity: 1,
      strokeColor: "#fff",
      strokeWeight: 1,
    },
  };
}


function fmt(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object") try { return JSON.stringify(v); } catch { return String(v); }
  return String(v);
}
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

// Utility: extract point features so the pole-designer can turn them into poles.
export function pointFeatures(dataset: ImportResult): Feature<Geometry, EngineeringFeatureProperties>[] {
  return dataset.featureCollection.features.filter((f) => f.geometry?.type === "Point");
}
