import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
// Google Earth KML / KMZ writer — engineering-grade utility export.
//
// Produces a proper KMZ (zip containing doc.kml) with rich, Google-Earth-ready
// content:
//   - <Folder>Poles</Folder>       Point + vertical LineString "3D pole" per pole
//   - <Folder>Equipment</Folder>   grouped subfolders per equipment kind
//   - <Folder>Cable Routes</Folder> LineString per span, altitude-aware
//   - Full <ExtendedData> for every placemark so attribute round-trips survive
//   - Correct altitudeMode per feature (absolute when elevation is known,
//     otherwise clampToGround)
//   - `<tessellate>1</tessellate>` on lines so they hug terrain when clamped
//
// All output is WGS84 (EPSG:4326), lon,lat,alt(m) as required by the KML spec.
// Elevations are converted from feet AMSL to meters. `validateForKmz` runs a
// pre-flight and returns a report the UI can surface before generating.

import JSZip from "jszip";
import type { PoleState, Span, Attachment } from "@/components/pole-designer/types";
import { computePoleGeometry, type PoleGeometry } from "@/lib/coordinates";
import { buildExportPoleGeometry, resolveEndpointLocal } from "./scene-geometry";
import { FT_TO_M, localToGeo, poleLatLng, saggedPolyline, type GeoPoint } from "./network-geo";


function xmlEscape(s: string): string {
  return String(s).replace(/[<>&"']/g, (c) => (
    { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!
  ));
}

type AltMode = "absolute" | "relativeToGround" | "clampToGround";

function extendedData(rows: Array<[string, string | number | null | undefined]>): string {
  const filled = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!filled.length) return "";
  return `<ExtendedData>${filled.map(([k, v]) =>
    `<Data name="${xmlEscape(k)}"><value>${xmlEscape(String(v))}</value></Data>`
  ).join("")}</ExtendedData>`;
}

function pointPlacemark(opts: {
  name: string; description: string; lat: number; lng: number;
  alt_m: number | null; altMode?: AltMode; styleUrl?: string;
  data?: Array<[string, string | number | null | undefined]>;
}): string {
  const mode: AltMode = opts.altMode ?? (opts.alt_m != null ? "absolute" : "clampToGround");
  const alt = opts.alt_m != null ? opts.alt_m : 0;
  const coords = `${opts.lng.toFixed(9)},${opts.lat.toFixed(9)},${alt.toFixed(4)}`;
  return `<Placemark>
    <name>${xmlEscape(opts.name)}</name>
    <description><![CDATA[${opts.description}]]></description>
    ${opts.styleUrl ? `<styleUrl>${opts.styleUrl}</styleUrl>` : ""}
    ${extendedData(opts.data ?? [])}
    <Point><altitudeMode>${mode}</altitudeMode><coordinates>${coords}</coordinates></Point>
  </Placemark>`;
}

function lineStringPlacemark(opts: {
  name: string; description: string;
  coords: Array<[number, number, number | null]>; // [lng,lat,alt_m]
  styleUrl: string; altMode?: AltMode; extrude?: boolean;
  data?: Array<[string, string | number | null | undefined]>;
}): string {
  const anyAlt = opts.coords.some(([,,a]) => a != null);
  const mode: AltMode = opts.altMode ?? (anyAlt ? "absolute" : "clampToGround");
  const c = opts.coords.map(([lng, lat, a]) =>
    `${lng.toFixed(9)},${lat.toFixed(9)},${(a ?? 0).toFixed(4)}`).join(" ");
  return `<Placemark>
    <name>${xmlEscape(opts.name)}</name>
    <description><![CDATA[${opts.description}]]></description>
    <styleUrl>${opts.styleUrl}</styleUrl>
    ${extendedData(opts.data ?? [])}
    <LineString>
      <altitudeMode>${mode}</altitudeMode>
      <tessellate>1</tessellate>
      ${opts.extrude ? "<extrude>1</extrude>" : ""}
      <coordinates>${c}</coordinates>
    </LineString>
  </Placemark>`;
}

const STYLES = `
  <Style id="pole"><IconStyle><scale>1.15</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/electronics.png</href></Icon>
  </IconStyle></Style>
  <Style id="pole3d"><LineStyle><color>ff6b4a1a</color><width>5</width></LineStyle>
    <PolyStyle><color>ff8b5a2a</color></PolyStyle></Style>
  <Style id="equip-transformer"><IconStyle><scale>1.0</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/electronics.png</href></Icon>
    <color>ff00a5ff</color></IconStyle></Style>
  <Style id="equip-streetlight"><IconStyle><scale>1.0</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/star.png</href></Icon>
    <color>ff00ffff</color></IconStyle></Style>
  <Style id="equip-fuse"><IconStyle><scale>0.9</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/triangle.png</href></Icon>
    <color>ff0080ff</color></IconStyle></Style>
  <Style id="equip-arrester"><IconStyle><scale>0.9</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/caution.png</href></Icon></IconStyle></Style>
  <Style id="equip-regulator"><IconStyle><scale>0.9</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/square.png</href></Icon></IconStyle></Style>
  <Style id="equip-riser"><IconStyle><scale>0.9</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/donut.png</href></Icon></IconStyle></Style>
  <Style id="equip-guy"><IconStyle><scale>0.8</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/cross-hairs.png</href></Icon></IconStyle></Style>
  <Style id="equip-generic"><IconStyle><scale>0.9</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/target.png</href></Icon></IconStyle></Style>
  <Style id="spanPrimary"><LineStyle><color>ff0000ff</color><width>3</width></LineStyle></Style>
  <Style id="spanSecondary"><LineStyle><color>ffff8000</color><width>2</width></LineStyle></Style>
  <Style id="spanNeutral"><LineStyle><color>ffffffff</color><width>2</width></LineStyle></Style>
  <Style id="spanCommunication"><LineStyle><color>ffffff00</color><width>2</width></LineStyle></Style>
  <Style id="spanTransmission"><LineStyle><color>ff00007f</color><width>4</width></LineStyle></Style>
`;

const spanStyleUrl = (c: Span["conductorType"]) => `#span${c[0].toUpperCase()}${c.slice(1)}`;

const EQUIP_STYLE: Record<Attachment["kind"], string> = {
  transformer: "#equip-transformer",
  streetlight: "#equip-streetlight",
  fuse: "#equip-fuse",
  arrester: "#equip-arrester",
  regulator: "#equip-regulator",
  riser: "#equip-riser",
  guy: "#equip-guy",
  crossarm: "#equip-generic",
  insulator: "#equip-generic",
  conductor: "#equip-generic",
  groundwire: "#equip-generic",
  poletag: "#equip-generic",
  bolt: "#equip-generic",
  ringbolt: "#equip-generic",
};

const EQUIP_FOLDER: Partial<Record<Attachment["kind"], string>> = {
  transformer: "Transformers",
  streetlight: "Street Lights",
  fuse: "Cutout Fuses",
  arrester: "Lightning Arresters",
  regulator: "Regulators",
  riser: "Risers",
  guy: "Guy Anchors",
  crossarm: "Cross-arms",
  insulator: "Insulators",
  groundwire: "Ground Wires",
  poletag: "Pole Tags",
  bolt: "Bolts",
  ringbolt: "Ring Bolts",
  conductor: "Conductor Attachments",
};

// ---- validation ------------------------------------------------------------

export interface KmzIssue {
  severity: "error" | "warn";
  code: string;
  message: string;
  poleId?: string;
}
export interface KmzValidation {
  ok: boolean;
  polesWithGps: number;
  polesTotal: number;
  spansExportable: number;
  spansTotal: number;
  equipmentCount: number;
  issues: KmzIssue[];
}

export function validateForKmz(poles: PoleState[], spans: Span[]): KmzValidation {
  const issues: KmzIssue[] = [];
  let polesWithGps = 0, spansExportable = 0, equipmentCount = 0;
  for (const p of poles) {
    const ll = poleLatLng(p);
    if (!ll) {
      issues.push({ severity: "error", code: "no_gps", poleId: p.id,
        message: `${p.label}: missing/invalid GPS lat,lng` });
      continue;
    }
    polesWithGps++;
    if (p.groundElevation_ft == null) {
      issues.push({ severity: "warn", code: "no_ground_elev", poleId: p.id,
        message: `${p.label}: no ground elevation — cables will clamp to terrain instead of 3D` });
    }
    for (const a of p.attachments) {
      if (EQUIP_FOLDER[a.kind]) equipmentCount++;
    }
  }
  const byId = new Map(poles.map((p) => [p.id, p]));
  for (const s of spans) {
    const A = byId.get(s.fromPoleId); const B = byId.get(s.toPoleId);
    if (A && B && poleLatLng(A) && poleLatLng(B)) spansExportable++;
    else issues.push({ severity: "warn", code: "span_endpoint_no_gps",
      message: `Span ${s.id}: one or both endpoints lack GPS — skipped` });
  }
  return {
    ok: polesWithGps > 0 && !issues.some((i) => i.severity === "error" && i.code !== "no_gps"),
    polesWithGps, polesTotal: poles.length,
    spansExportable, spansTotal: spans.length,
    equipmentCount,
    issues,
  };
}

// ---- builders --------------------------------------------------------------

function poleExtendedData(p: PoleState, g: PoleGeometry): Array<[string, string | number | null | undefined]> {
  return [
    ["poleId", p.id],
    ["label", p.label],
    ["type", p.type],
    ["class", p.poleClass],
    ["species", p.species],
    ["height_ft", p.height_ft],
    ["groundEmbed_ft", p.groundEmbed_ft],
    ["latitude", p.gpsLat],
    ["longitude", p.gpsLng],
    ["groundElevation_ft", g.ground.elevation_ft],
    ["topElevation_ft", g.top.elevation_ft],
    ["elevationSource", p.elevationSource ?? "unknown"],
    ["headingDeg", p.headingDeg],
    ["attachmentCount", p.attachments.length],
  ];
}

function polygonPlacemark(opts: {
  name: string; description: string; styleUrl: string;
  ring: Array<[number, number, number]>; // [lng,lat,alt_m]
  altMode: AltMode; extrude?: boolean;
  data?: Array<[string, string | number | null | undefined]>;
}): string {
  const ring = [...opts.ring, opts.ring[0]];
  const c = ring.map(([lng, lat, a]) =>
    `${lng.toFixed(9)},${lat.toFixed(9)},${a.toFixed(4)}`).join(" ");
  return `<Placemark>
    <name>${xmlEscape(opts.name)}</name>
    <description><![CDATA[${opts.description}]]></description>
    <styleUrl>${opts.styleUrl}</styleUrl>
    ${extendedData(opts.data ?? [])}
    <Polygon>
      <altitudeMode>${opts.altMode}</altitudeMode>
      ${opts.extrude ? "<extrude>1</extrude>" : ""}
      <outerBoundaryIs><LinearRing><coordinates>${c}</coordinates></LinearRing></outerBoundaryIs>
    </Polygon>
  </Placemark>`;
}

const NETWORK_STYLES = `
  <Style id="crossarm"><LineStyle><color>ff2a5a8b</color><width>6</width></LineStyle>
    <PolyStyle><color>ff2a5a8b</color></PolyStyle></Style>
  <Style id="armMount"><LineStyle><color>ffb0b0b0</color><width>3</width></LineStyle></Style>
  <Style id="insulator"><IconStyle><scale>0.7</scale>
    <Icon><href>https://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon>
    <color>ffd0d0d0</color></IconStyle>
    <LineStyle><color>ffd8d8d8</color><width>4</width></LineStyle>
    <LabelStyle><scale>0.7</scale></LabelStyle></Style>
`;

/** Everything the exporter writes, counted against the application model. */
export interface KmzExportReport {
  appObjects: number;
  kmzObjects: number;
  poles: { app: number; kmz: number };
  crossarms: { app: number; kmz: number };
  insulators: { app: number; kmz: number };
  conductors: { app: number; kmz: number };
  equipment: { app: number; kmz: number };
  coordinateErrors: number;
  missingObjects: number;
  geometryErrors: number;
  issues: KmzIssue[];
}

const toLLA = (g: GeoPoint): [number, number, number] => [g.lng, g.lat, g.alt_m];
const finite = (g: GeoPoint) =>
  Number.isFinite(g.lat) && Number.isFinite(g.lng) && Number.isFinite(g.alt_m)
  && Math.abs(g.lat) <= 90 && Math.abs(g.lng) <= 180;

export function buildKmlWithReport(
  poles: PoleState[], spans: Span[], projectName = "Pole Design",
): { kml: string; report: KmzExportReport } {
  const issues: KmzIssue[] = [];
  const report: KmzExportReport = {
    appObjects: 0, kmzObjects: 0,
    poles: { app: poles.length, kmz: 0 },
    crossarms: { app: 0, kmz: 0 },
    insulators: { app: 0, kmz: 0 },
    conductors: { app: spans.length, kmz: 0 },
    equipment: { app: 0, kmz: 0 },
    coordinateErrors: 0, missingObjects: 0, geometryErrors: 0, issues,
  };

  const poleFolders: string[] = [];
  const conductorFolder: string[] = [];
  const transformerFolder: string[] = [];
  const equipmentFolder: string[] = [];

  const geo = new Map<string, { anchor: [number, number]; ground_ft: number | null }>();

  for (const p of poles) {
    const scene = buildExportPoleGeometry(p, poles, spans);
    report.crossarms.app += scene.crossarms.length;
    report.insulators.app += scene.insulators.length;
    report.equipment.app += scene.equipment.length;

    const ll = poleLatLng(p);
    if (!ll) {
      report.missingObjects += 1 + scene.crossarms.length + scene.insulators.length + scene.equipment.length;
      issues.push({ severity: "error", code: "no_gps", poleId: p.id, message: `${p.label}: missing GPS — pole and its components cannot be georeferenced` });
      continue;
    }
    const g = computePoleGeometry(p);
    const ground_ft = g.ground.elevation_ft;
    geo.set(p.id, { anchor: ll, ground_ft });
    const altMode: AltMode = ground_ft != null ? "absolute" : "relativeToGround";
    const groundAlt_m = ground_ft != null ? ground_ft * FT_TO_M : 0;
    const topAlt_m = groundAlt_m + scene.above_ft * FT_TO_M;

    const parts: string[] = [];

    // --- pole structure -----------------------------------------------------
    parts.push(pointPlacemark({
      name: p.label,
      description:
        `Type: ${p.type}<br/>Class: ${p.poleClass}<br/>Height: ${p.height_ft} ft ` +
        `(${scene.above_ft.toFixed(2)} ft above ground)<br/>` +
        `Ground: ${ground_ft ?? "n/a"} ft (${g.ground.source ?? "unknown"})<br/>` +
        `Heading: ${p.headingDeg ?? 0}°<br/>Lat: ${ll[0].toFixed(8)} Lng: ${ll[1].toFixed(8)}`,
      lat: ll[0], lng: ll[1], alt_m: ground_ft != null ? groundAlt_m : null,
      altMode, styleUrl: "#pole", data: poleExtendedData(p, g),
    }));
    parts.push(lineStringPlacemark({
      name: `${p.label} · Pole 3D`,
      description: `${p.label} — ${scene.above_ft.toFixed(2)} ft above ground`,
      coords: [[ll[1], ll[0], groundAlt_m], [ll[1], ll[0], topAlt_m]],
      styleUrl: "#pole3d", altMode, extrude: true,
      data: [["poleId", p.id], ["height_ft", p.height_ft], ["aboveGround_ft", scene.above_ft]],
    }));
    report.poles.kmz++;

    // --- cross-arms ---------------------------------------------------------
    const armItems: string[] = [];
    for (const arm of scene.crossarms) {
      const a = arm.attachment;
      const face = arm.topFace.map((v) => localToGeo(ll, ground_ft, v));
      const endA = localToGeo(ll, ground_ft, arm.endA);
      const endB = localToGeo(ll, ground_ft, arm.endB);
      const centre = localToGeo(ll, ground_ft, arm.frame.center);
      if (![...face, endA, endB, centre].every(finite)) { report.coordinateErrors++; continue; }
      const data: Array<[string, string | number | null | undefined]> = [
        ["objectId", a.id], ["objectType", "crossarm"], ["parentPoleId", p.id], ["parentPoleLabel", p.label],
        ["name", a.name], ["length_ft", arm.frame.length], ["thickness_in", a.props.thickness_in],
        ["material", a.props.material], ["mountSide", a.props.mountSide],
        ["rotation_deg", a.rotation_deg], ["tilt_deg", a.tilt_deg],
        ["heightFromTop_ft", a.heightFromTop],
        ["heightAboveGround_ft", +(scene.above_ft - a.heightFromTop).toFixed(4)],
        ["elevation_ft", ground_ft != null ? +(ground_ft + scene.above_ft - a.heightFromTop).toFixed(4) : null],
        ["slots", arm.slotCount], ["phaseSpacing_in", a.props.phaseSpacing_in],
      ];
      armItems.push(polygonPlacemark({
        name: `${p.label} · ${a.name}`,
        description: `Cross-arm on ${p.label}<br/>Length: ${arm.frame.length} ft<br/>Rotation: ${a.rotation_deg}° Tilt: ${a.tilt_deg}°`,
        styleUrl: "#crossarm", ring: face.map(toLLA), altMode, data,
      }));
      armItems.push(lineStringPlacemark({
        name: `${p.label} · ${a.name} · centre-line`,
        description: "Cross-arm centre-line (end to end)",
        coords: [toLLA(endA), toLLA(endB)], styleUrl: "#crossarm", altMode, data,
      }));
      // Physical attachment back to the pole centre, keeps the parent link visible.
      armItems.push(lineStringPlacemark({
        name: `${p.label} · ${a.name} · pole connection`,
        description: "Cross-arm to pole mounting connection",
        coords: [[ll[1], ll[0], centre.alt_m], toLLA(centre)],
        styleUrl: "#armMount", altMode,
        data: [["objectId", `${a.id}:mount`], ["parentPoleId", p.id], ["parentCrossarmId", a.id]],
      }));
      report.crossarms.kmz++;
    }
    if (armItems.length) parts.push(`<Folder><name>Cross Arms</name>${armItems.join("\n")}</Folder>`);

    // --- insulators ---------------------------------------------------------
    const insItems: string[] = [];
    for (const ins of scene.insulators) {
      const a = ins.attachment;
      if (!ins.mount.valid) {
        report.geometryErrors++;
        issues.push({ severity: "warn", code: "insulator_no_parent", poleId: p.id, message: `${p.label}: insulator ${a.name} has no valid parent cross-arm` });
      }
      const mountPt = localToGeo(ll, ground_ft, ins.mount.mountPoint);
      const tiePt = localToGeo(ll, ground_ft, ins.mount.tiePoint);
      const termPt = localToGeo(ll, ground_ft, ins.mount.terminalPoint);
      if (![mountPt, tiePt, termPt].every(finite)) { report.coordinateErrors++; continue; }
      const data: Array<[string, string | number | null | undefined]> = [
        ["objectId", a.id], ["objectType", "insulator"],
        ["parentCrossarmId", ins.parentArmId], ["parentPoleId", p.id], ["parentPoleLabel", p.label],
        ["name", a.name], ["type", a.props.type as string | number | undefined],
        ["mount", a.props.mount as string | number | undefined],
        ["phase", ins.phase], ["slot", ins.slot],
        ["horizontalDistanceFromPole_ft", ins.offsetFt],
        ["pivot_deg", a.tilt_deg], ["rotation_deg", a.rotation_deg],
        ["condition", a.props.condition as string | number | undefined],
        ["heightFromTop_ft", a.heightFromTop],
        ["heightAboveGround_ft", +(scene.above_ft - a.heightFromTop).toFixed(4)],
        ["elevation_ft", ground_ft != null ? +(ground_ft + ins.mount.tiePoint.y).toFixed(4) : null],
      ];
      insItems.push(pointPlacemark({
        name: `${p.label} · ${a.name}${ins.phase ? ` Φ${ins.phase}` : ""}`,
        description:
          `Insulator on ${ins.parentArmId ?? "pole"}<br/>Phase: ${ins.phase || "-"}<br/>` +
          `Distance from pole centre: ${ins.offsetFt != null ? `${ins.offsetFt.toFixed(3)} ft` : "n/a"}`,
        lat: tiePt.lat, lng: tiePt.lng, alt_m: tiePt.alt_m, altMode,
        styleUrl: "#insulator", data,
      }));
      // Bolt → body → conductor terminal, so orientation survives in 3D.
      insItems.push(lineStringPlacemark({
        name: `${p.label} · ${a.name} · body`,
        description: "Bolt / mounting point to conductor terminal",
        coords: [toLLA(mountPt), toLLA(tiePt), toLLA(termPt)],
        styleUrl: "#insulator", altMode, data,
      }));
      report.insulators.kmz++;
    }
    if (insItems.length) parts.push(`<Folder><name>Insulators</name>${insItems.join("\n")}</Folder>`);

    // --- pole-mounted equipment --------------------------------------------
    for (const eq of scene.equipment) {
      const a = eq.attachment;
      const pt = localToGeo(ll, ground_ft, eq.position);
      if (!finite(pt)) { report.coordinateErrors++; continue; }
      const placemark = pointPlacemark({
        name: `${p.label} · ${a.name}`,
        description: `Kind: ${a.kind}<br/>Height above ground: ${(scene.above_ft - a.heightFromTop).toFixed(2)} ft`,
        lat: pt.lat, lng: pt.lng, alt_m: pt.alt_m, altMode,
        styleUrl: EQUIP_STYLE[a.kind] ?? "#equip-generic",
        data: [
          ["objectId", a.id], ["objectType", a.kind], ["parentPoleId", p.id], ["parentPoleLabel", p.label],
          ["name", a.name], ["heightFromTop_ft", a.heightFromTop],
          ["heightAboveGround_ft", +(scene.above_ft - a.heightFromTop).toFixed(4)],
          ["elevation_ft", ground_ft != null ? +(ground_ft + eq.position.y).toFixed(4) : null],
          ["mountSide", a.props.mountSide as string | number | undefined],
          ["kva", a.props.kva as string | number | undefined],
        ],
      });
      (a.kind === "transformer" ? transformerFolder : equipmentFolder).push(placemark);
      report.equipment.kmz++;
    }

    poleFolders.push(`<Folder><name>${xmlEscape(p.label)}</name>${parts.join("\n")}</Folder>`);
  }

  // --- conductors / cables --------------------------------------------------
  const byId = new Map(poles.map((p) => [p.id, p] as const));
  for (const s of spans) {
    const A = byId.get(s.fromPoleId); const B = byId.get(s.toPoleId);
    const gA = A ? geo.get(A.id) : undefined; const gB = B ? geo.get(B.id) : undefined;
    if (!A || !B || !gA || !gB) {
      report.missingObjects++;
      issues.push({ severity: "warn", code: "span_endpoint_no_gps", message: `Span ${s.id}: an endpoint pole lacks GPS — skipped` });
      continue;
    }
    const sceneA = buildExportPoleGeometry(A, poles, spans);
    const sceneB = buildExportPoleGeometry(B, poles, spans);
    const localA = resolveEndpointLocal(s.fromRef, sceneA.attachments, sceneA.above_ft, A.type, A);
    const localB = resolveEndpointLocal(s.toRef, sceneB.attachments, sceneB.above_ft, B.type, B);
    if (!localA || !localB) {
      report.geometryErrors++;
      issues.push({ severity: "warn", code: "span_endpoint_unresolved", message: `Span ${s.id}: attachment endpoint could not be resolved — skipped` });
      continue;
    }
    const start = localToGeo(gA.anchor, gA.ground_ft, rotatePoleOffset(localA, A));
    const end = localToGeo(gB.anchor, gB.ground_ft, rotatePoleOffset(localB, B));
    if (!finite(start) || !finite(end)) { report.coordinateErrors++; continue; }

    // Sagged 3D catenary between the exact attachment points (parabolic form,
    // matching the designer's conductor curve). 24 segments keep the curve.
    const coords: Array<[number, number, number | null]> =
      saggedPolyline(start, end, s.sag_ft).map((g) => [g.lng, g.lat, g.alt_m]);
    const altMode: AltMode = gA.ground_ft != null && gB.ground_ft != null ? "absolute" : "relativeToGround";
    conductorFolder.push(lineStringPlacemark({
      name: `${A.label} → ${B.label} · ${s.conductorType}${s.phase ? ` Φ${s.phase}` : ""}`,
      description:
        `Size: ${s.size}<br/>Phase: ${s.phase ?? "-"}<br/>Sag: ${s.sag_ft} ft<br/>` +
        `Span: ${s.span_ft.toFixed(2)} ft<br/>Tension: ${s.tension_lb} lb`,
      coords, styleUrl: spanStyleUrl(s.conductorType), altMode,
      data: [
        ["objectId", s.id], ["objectType", "conductor"],
        ["fromPoleId", A.id], ["fromPoleLabel", A.label], ["fromAttachment", s.fromRef],
        ["toPoleId", B.id], ["toPoleLabel", B.label], ["toAttachment", s.toRef],
        ["conductorType", s.conductorType], ["size", s.size], ["phase", s.phase],
        ["sag_ft", s.sag_ft], ["tension_lb", s.tension_lb], ["span_ft", s.span_ft],
        ["startElevation_ft", gA.ground_ft != null ? +(gA.ground_ft + localA.y).toFixed(4) : null],
        ["endElevation_ft", gB.ground_ft != null ? +(gB.ground_ft + localB.y).toFixed(4) : null],
        ["vertices", coords.length],
      ],
    }));
    report.conductors.kmz++;
  }

  report.appObjects = report.poles.app + report.crossarms.app + report.insulators.app
    + report.conductors.app + report.equipment.app;
  report.kmzObjects = report.poles.kmz + report.crossarms.kmz + report.insulators.kmz
    + report.conductors.kmz + report.equipment.kmz;

  const summary =
    `Application objects: ${report.appObjects}\n` +
    `KMZ objects: ${report.kmzObjects}\n` +
    `Poles: ${report.poles.kmz}/${report.poles.app}\n` +
    `Cross-arms: ${report.crossarms.kmz}/${report.crossarms.app}\n` +
    `Insulators: ${report.insulators.kmz}/${report.insulators.app}\n` +
    `Conductors: ${report.conductors.kmz}/${report.conductors.app}\n` +
    `Equipment: ${report.equipment.kmz}/${report.equipment.app}\n` +
    `Coordinate errors: ${report.coordinateErrors}\n` +
    `Missing objects: ${report.missingObjects}\n` +
    `Geometry errors: ${report.geometryErrors}`;

  const optionalFolder = (name: string, items: string[]) =>
    items.length ? `<Folder><name>${name}</name>${items.join("\n")}</Folder>` : "";

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <name>${xmlEscape(projectName)}</name>
  <description><![CDATA[Generated ${new Date().toISOString()} — WGS84 / EPSG:4326<br/><pre>${xmlEscape(summary)}</pre>]]></description>
  ${STYLES}
  ${NETWORK_STYLES}
  <Folder><name>Electrical Network</name>
    <Folder><name>Poles</name>${poleFolders.join("\n")}</Folder>
    ${optionalFolder("Conductors", conductorFolder)}
    ${optionalFolder("Transformers", transformerFolder)}
    ${optionalFolder("Other Equipment", equipmentFolder)}
  </Folder>
</Document></kml>`;

  return { kml, report };
}

export function buildKml(poles: PoleState[], spans: Span[], projectName = "Pole Design"): string {
  return buildKmlWithReport(poles, spans, projectName).kml;
}

async function zipKml(kml: string): Promise<Blob> {
  const zip = new JSZip();
  zip.file("doc.kml", kml);
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz" });
}

export async function buildKmz(
  poles: PoleState[], spans: Span[], projectName?: string,
): Promise<Blob> {
  return zipKml(buildKml(poles, spans, projectName));
}

/** KMZ plus the post-export validation report the UI surfaces to the user. */
export async function buildKmzWithReport(
  poles: PoleState[], spans: Span[], projectName?: string,
): Promise<{ blob: Blob; report: KmzExportReport }> {
  const { kml, report } = buildKmlWithReport(poles, spans, projectName);
  return { blob: await zipKml(kml), report };
}


// ---- image ground overlay KMZ ---------------------------------------------

export interface GroundOverlayBounds {
  north: number; south: number; east: number; west: number;
  /** clockwise-from-north rotation in degrees; KML uses counter-clockwise from east */
  rotationDeg?: number;
}

export interface GroundOverlayOptions {
  name?: string;
  description?: string;
  /** 0..1 image opacity; encoded into KML <color> alpha channel */
  opacity?: number;
  /** altitudeMode for the overlay; defaults to clampToGround */
  altitudeMode?: AltMode;
  /** absolute altitude (m) when altitudeMode = absolute */
  altitude_m?: number;
  /** optional utility layer to co-export in the same KMZ */
  poles?: PoleState[];
  spans?: Span[];
}

export interface GroundOverlayValidation {
  ok: boolean;
  issues: KmzIssue[];
}

export function validateGroundOverlay(b: GroundOverlayBounds, imageBytes?: number): GroundOverlayValidation {
  const issues: KmzIssue[] = [];
  const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  if (!isNum(b.north) || !isNum(b.south) || !isNum(b.east) || !isNum(b.west)) {
    issues.push({ severity: "error", code: "overlay_bounds_nan", message: "All four bounds (N/S/E/W) must be finite numbers." });
  } else {
    if (Math.abs(b.north) > 90 || Math.abs(b.south) > 90) issues.push({ severity: "error", code: "overlay_lat_range", message: "Latitude bounds must be within ±90°." });
    if (Math.abs(b.east) > 180 || Math.abs(b.west) > 180) issues.push({ severity: "error", code: "overlay_lng_range", message: "Longitude bounds must be within ±180°." });
    if (b.north <= b.south) issues.push({ severity: "error", code: "overlay_ns_order", message: "North must be greater than South." });
    // east<=west is allowed for images crossing the antimeridian, but warn.
    if (b.east <= b.west) issues.push({ severity: "warn", code: "overlay_antimeridian", message: "East ≤ West — overlay will wrap the antimeridian." });
  }
  if (b.rotationDeg != null && !isNum(b.rotationDeg)) {
    issues.push({ severity: "error", code: "overlay_rotation_nan", message: "Rotation must be a finite number of degrees." });
  }
  if (imageBytes != null && imageBytes > 20 * 1024 * 1024) {
    issues.push({ severity: "warn", code: "overlay_image_large", message: `Image is ${(imageBytes / 1024 / 1024).toFixed(1)} MB — Google Earth may take a moment to render.` });
  }
  return { ok: !issues.some((i) => i.severity === "error"), issues };
}

/** Compute a lat/lng bounding box from all poles that have GPS. */
export function projectBoundsFromPoles(poles: PoleState[], paddingDeg = 0.0005): GroundOverlayBounds | null {
  const pts = poles
    .map(poleLatLng)
    .filter((v): v is [number, number] => Array.isArray(v));
  if (!pts.length) return null;
  let n = -Infinity, s = Infinity, e = -Infinity, w = Infinity;
  for (const [lat, lng] of pts) {
    if (lat > n) n = lat; if (lat < s) s = lat;
    if (lng > e) e = lng; if (lng < w) w = lng;
  }
  if (n === s) { n += paddingDeg; s -= paddingDeg; }
  if (e === w) { e += paddingDeg; w -= paddingDeg; }
  return { north: n + paddingDeg, south: s - paddingDeg, east: e + paddingDeg, west: w - paddingDeg };
}

function opacityToKmlColor(opacity: number): string {
  const a = Math.max(0, Math.min(255, Math.round(opacity * 255)));
  const hex = a.toString(16).padStart(2, "0");
  return `${hex}ffffff`;
}

/** Build a KMZ containing a georeferenced GroundOverlay for an uploaded image.
 *  The image is packed into the KMZ next to doc.kml so the archive is fully
 *  self-contained and opens byte-identically in Google Earth on any machine. */
export async function buildGroundOverlayKmz(
  image: Blob,
  imageFilename: string,
  bounds: GroundOverlayBounds,
  options: GroundOverlayOptions = {},
): Promise<Blob> {
  const buf = await image.arrayBuffer();
  const safeFilename = imageFilename.replace(/[^\w.\-]+/g, "_") || "overlay.png";
  const opacity = options.opacity ?? 1;
  const altMode: AltMode = options.altitudeMode ?? "clampToGround";
  // KML LatLonBox rotation is degrees counter-clockwise from East.
  // We accept clockwise-from-north (compass) and convert.
  const rot = bounds.rotationDeg != null ? ((-bounds.rotationDeg + 90) % 360 + 360) % 360 : 0;
  const altEl = altMode === "absolute" && options.altitude_m != null
    ? `<altitude>${options.altitude_m.toFixed(3)}</altitude>` : "";

  const overlayKml = `<GroundOverlay>
    <name>${xmlEscape(options.name ?? "Image Overlay")}</name>
    <description><![CDATA[${options.description ?? "Georeferenced image overlay"}]]></description>
    <color>${opacityToKmlColor(opacity)}</color>
    <Icon><href>${xmlEscape(safeFilename)}</href><viewBoundScale>0.75</viewBoundScale></Icon>
    <altitudeMode>${altMode}</altitudeMode>
    ${altEl}
    <LatLonBox>
      <north>${bounds.north.toFixed(10)}</north>
      <south>${bounds.south.toFixed(10)}</south>
      <east>${bounds.east.toFixed(10)}</east>
      <west>${bounds.west.toFixed(10)}</west>
      <rotation>${rot.toFixed(6)}</rotation>
    </LatLonBox>
    ${extendedData([
      ["opacity", opacity],
      ["rotationCompassDeg", bounds.rotationDeg ?? 0],
      ["north", bounds.north], ["south", bounds.south],
      ["east", bounds.east], ["west", bounds.west],
      ["sourceFilename", imageFilename],
    ])}
  </GroundOverlay>`;

  // Optional utility payload alongside the overlay.
  let utilityKml = "";
  if (options.poles && options.poles.length) {
    const inner = buildKml(options.poles, options.spans ?? [], options.name ?? "Utility");
    // extract only Document>Folder children so we don't nest a full <kml>.
    const start = inner.indexOf("<Folder>");
    const end = inner.lastIndexOf("</Folder>");
    if (start >= 0 && end > start) utilityKml = inner.slice(start, end + "</Folder>".length);
  }

  const doc = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <name>${xmlEscape(options.name ?? "Image Overlay")}</name>
  <description><![CDATA[Generated ${new Date().toISOString()} — EPSG:4326 (WGS84)]]></description>
  ${STYLES}
  ${overlayKml}
  ${utilityKml}
</Document></kml>`;

  const zip = new JSZip();
  zip.file("doc.kml", doc);
  zip.file(safeFilename, buf);
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz" });
}

