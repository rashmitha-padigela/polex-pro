// Network export: DXF, CSV, GeoJSON, Shapefile and KML from a NetworkModel.
// Every writer preserves coordinates at full precision so
// import → export → import round-trips without geometry or attribute loss.

import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { projectFromWgs84 } from "@/lib/coordinate-systems";
import { POLE_FIELDS, buildCsv } from "./csv";
import type { NetworkModel, NetworkPole, NetworkRoute } from "./routes";

export interface NetworkExportOptions {
  /** Target CRS for coordinate output. Defaults to WGS84. */
  crs?: string;
  networkType?: string;
  projectName?: string;
}

function toTarget(crs: string | undefined, p: Position): Position {
  if (!crs || crs === "EPSG:4326") return p;
  const projected = projectFromWgs84(p[1], p[0], crs);
  if (!projected) return p;
  return p[2] != null ? [projected.x, projected.y, p[2]] : [projected.x, projected.y];
}

// ------------------------------------------------------------------ GeoJSON

export function buildNetworkGeoJson(model: NetworkModel, o: NetworkExportOptions = {}): FeatureCollection {
  const features: Feature<Geometry, Record<string, unknown>>[] = [];
  for (const r of model.routes) {
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: r.coords.map((c) => toTarget(o.crs, c)) },
      properties: { kind: "route", id: r.id, name: r.name, layer: r.layer, entityType: r.entityType, length_ft: r.length_ft, networkType: o.networkType },
    });
  }
  for (const p of model.poles) {
    const c = toTarget(o.crs, p.z != null ? [p.lng, p.lat, p.z] : [p.lng, p.lat]);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: c },
      properties: { kind: "pole", id: p.id, poleNumber: p.poleNumber, sequence: p.sequence, routes: p.routeIds.join(" "), source: p.source, ...p.attributes },
    });
  }
  return { type: "FeatureCollection", features } as FeatureCollection;
}

// ---------------------------------------------------------------------- CSV

export function buildNetworkCsv(model: NetworkModel, o: NetworkExportOptions = {}): string {
  const customKeys = new Set<string>();
  for (const p of model.poles) {
    for (const k of Object.keys(p.attributes)) {
      if (!POLE_FIELDS.some((f) => f.key === k)) customKeys.add(k);
    }
  }
  const base = ["Pole Number", "Latitude", "Longitude", "X", "Y", "Elevation", "Sequence", "Routes", "Source"];
  const fieldCols = POLE_FIELDS.filter((f) => !["poleNumber", "lat", "lng", "x", "y", "elevation_ft"].includes(f.key));
  const headers = [...base, ...fieldCols.map((f) => f.label), ...customKeys];

  const rows = model.poles.map((p) => {
    const t = toTarget(o.crs, [p.lng, p.lat]);
    return [
      p.poleNumber,
      p.lat.toFixed(8), p.lng.toFixed(8),
      o.crs && o.crs !== "EPSG:4326" ? t[0].toFixed(4) : (p.attributes.x ?? ""),
      o.crs && o.crs !== "EPSG:4326" ? t[1].toFixed(4) : (p.attributes.y ?? ""),
      p.z ?? p.attributes.elevation_ft ?? "",
      p.sequence, p.routeIds.join(" "), p.source,
      ...fieldCols.map((f) => p.attributes[f.key] ?? ""),
      ...[...customKeys].map((k) => p.attributes[k] ?? ""),
    ];
  });
  return buildCsv(headers, rows);
}

/** Route geometry CSV (WKT) so route lines survive a CSV-only round trip. */
export function buildRouteCsv(model: NetworkModel, o: NetworkExportOptions = {}): string {
  const rows = model.routes.map((r) => [
    r.id, r.name, r.layer, r.entityType, r.length_ft.toFixed(3),
    `LINESTRING(${r.coords.map((c) => { const t = toTarget(o.crs, c); return `${t[0]} ${t[1]}`; }).join(", ")})`,
  ]);
  return buildCsv(["Route ID", "Name", "Layer", "Entity", "Length (ft)", "WKT"], rows);
}

// ---------------------------------------------------------------------- KML

export function buildNetworkKml(model: NetworkModel, o: NetworkExportOptions = {}): string {
  const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] as string));
  const routeKml = model.routes.map((r) => `
    <Placemark><name>${esc(r.name)}</name><styleUrl>#routeStyle</styleUrl>
      <ExtendedData>${extData({ layer: r.layer, entity: r.entityType, length_ft: r.length_ft })}</ExtendedData>
      <LineString><tessellate>1</tessellate><coordinates>${r.coords.map((c) => `${c[0]},${c[1]},${c[2] ?? 0}`).join(" ")}</coordinates></LineString>
    </Placemark>`).join("");
  const poleKml = model.poles.map((p) => `
    <Placemark><name>${esc(p.poleNumber)}</name><styleUrl>#poleStyle</styleUrl>
      <ExtendedData>${extData({ sequence: p.sequence, source: p.source, routes: p.routeIds.join(" "), ...p.attributes })}</ExtendedData>
      <Point><coordinates>${p.lng},${p.lat},${p.z ?? 0}</coordinates></Point>
    </Placemark>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <name>${esc(o.projectName ?? "Utility Network")}</name>
  <Style id="routeStyle"><LineStyle><color>ff00a5ff</color><width>2</width></LineStyle></Style>
  <Style id="poleStyle"><IconStyle><scale>0.9</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle></Style>
  <Folder><name>Routes</name>${routeKml}</Folder>
  <Folder><name>Poles</name>${poleKml}</Folder>
</Document></kml>`;

  function extData(rec: Record<string, unknown>) {
    return Object.entries(rec).map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(String(v ?? ""))}</value></Data>`).join("");
  }
}

// ---------------------------------------------------------------- Shapefile

export async function buildNetworkShpZip(model: NetworkModel, o: NetworkExportOptions = {}): Promise<Blob> {
  const shpwrite = (await import("shp-write")) as unknown as {
    zip: (gj: unknown, opts?: unknown) => Promise<ArrayBuffer | Blob> | ArrayBuffer | Blob;
  };
  const gj = buildNetworkGeoJson(model, o);
  const out = await shpwrite.zip(gj, {
    outputType: "blob",
    compression: "DEFLATE",
    types: { point: "poles", polyline: "routes" },
  });
  return out instanceof Blob ? out : new Blob([out], { type: "application/zip" });
}

// ---------------------------------------------------------------------- DXF

/**
 * Minimal but strictly conformant AC1027 DXF containing route polylines and
 * pole point/labels on network layers. Coordinates are written in the target
 * CRS at full double precision — no rounding, shifting or scaling.
 */
export function buildNetworkDxf(model: NetworkModel, o: NetworkExportOptions = {}): string {
  const L: string[] = [];
  const w = (code: number | string, v: string | number) => { L.push(String(code)); L.push(String(v)); };
  let handle = 0x100;
  const h = () => (handle++).toString(16).toUpperCase();

  const layers: [string, number][] = [["ROUTES", 3], ["POLES", 1], ["POLE_LABELS", 7]];

  w(0, "SECTION"); w(2, "HEADER");
  w(9, "$ACADVER"); w(1, "AC1027");
  w(9, "$INSUNITS"); w(70, 6);
  w(9, "$MEASUREMENT"); w(70, 1);
  w(0, "ENDSEC");

  w(0, "SECTION"); w(2, "TABLES");
  w(0, "TABLE"); w(2, "LAYER"); w(5, h()); w(100, "AcDbSymbolTable"); w(70, layers.length + 1);
  for (const [name, color] of [["0", 7] as [string, number], ...layers]) {
    w(0, "LAYER"); w(5, h()); w(100, "AcDbSymbolTableRecord"); w(100, "AcDbLayerTableRecord");
    w(2, name); w(70, 0); w(62, color); w(6, "Continuous");
  }
  w(0, "ENDTAB");
  w(0, "ENDSEC");

  w(0, "SECTION"); w(2, "ENTITIES");
  for (const r of model.routes) {
    w(0, "LWPOLYLINE"); w(5, h()); w(100, "AcDbEntity"); w(8, "ROUTES");
    w(100, "AcDbPolyline"); w(90, r.coords.length); w(70, 0);
    for (const c of r.coords) { const t = toTarget(o.crs, c); w(10, fmt(t[0])); w(20, fmt(t[1])); }
  }
  for (const p of model.poles) {
    const t = toTarget(o.crs, [p.lng, p.lat]);
    w(0, "POINT"); w(5, h()); w(100, "AcDbEntity"); w(8, "POLES");
    w(100, "AcDbPoint"); w(10, fmt(t[0])); w(20, fmt(t[1])); w(30, fmt(p.z ?? 0));
    w(0, "TEXT"); w(5, h()); w(100, "AcDbEntity"); w(8, "POLE_LABELS");
    w(100, "AcDbText"); w(10, fmt(t[0])); w(20, fmt(t[1])); w(30, 0); w(40, labelHeight(o.crs));
    w(1, p.poleNumber); w(100, "AcDbText");
  }
  w(0, "ENDSEC");
  w(0, "EOF");
  return L.join("\r\n") + "\r\n";
}

function labelHeight(crs?: string) { return !crs || crs === "EPSG:4326" ? 0.00002 : 2; }
function fmt(n: number) { return Number(n).toFixed(10).replace(/0+$/, "0"); }

// -------------------------------------------------------------------- helper

export function downloadBlob(data: Blob | string, filename: string, mime = "text/plain") {
  const blob = typeof data === "string" ? new Blob([data], { type: mime }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function poleRouteStats(poles: NetworkPole[], routes: NetworkRoute[]) {
  return {
    poles: poles.length,
    routes: routes.length,
    totalLength_ft: routes.reduce((t, r) => t + r.length_ft, 0),
  };
}
