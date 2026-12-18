// PPLX — "Pole Plan eXchange". Native round-trip format for the Pole
// Designer. It's a JSON envelope so it round-trips losslessly through the
// same import pipeline as every other format, but the payload carries the
// full authoring state (poles, spans, findings, mode, imported overlay).
//
// A .pplx file always contains:
//   { "schema": "pplx", "version": 1, "generator": "...", "generatedAt": "...",
//     "payload": { mode, poles: [...], spans: [...], findings?: [...], importedDataset?: {...} } }

import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { EngineeringFeatureProperties, ImportResult, ImportWarning, ProgressCallback } from "./types";
import { computeBbox } from "./bbox";
import { summarizeLayers } from "./summary";
import { computePplxIntegrity, validatePplxEnvelope, type PplxIntegrity } from "./pplx-validate";
import { isOcalcPplx } from "../ocalc";
import { importPplxProject } from "../ocalc/pplx-import";


export const PPLX_SCHEMA = "pplx";
export const PPLX_VERSION = 1;

export interface PplxEnvelope {
  schema: "pplx";
  version: number;
  generator?: string;
  generatedAt?: string;
  integrity?: PplxIntegrity;
  payload: PplxPayload;
}

export interface PplxPayload {
  mode?: string;
  // Kept as `unknown[]` here so the importer stays decoupled from the
  // pole-designer domain types. Consumers cast at the boundary.
  poles: unknown[];
  spans: unknown[];
  findings?: unknown[];
  importedDataset?: unknown;
  [k: string]: unknown;
}

export function isPplx(raw: unknown): raw is PplxEnvelope {
  const r = raw as { schema?: string; payload?: unknown };
  return !!r && r.schema === PPLX_SCHEMA && typeof r.payload === "object" && r.payload !== null;
}

export function buildPplxEnvelope(payload: PplxPayload): PplxEnvelope {
  return {
    schema: PPLX_SCHEMA,
    version: PPLX_VERSION,
    generator: "POLE X PRO",
    generatedAt: new Date().toISOString(),
    integrity: computePplxIntegrity(payload),
    payload,
  };
}

export async function parsePplx(
  file: File,
  text: string,
  onProgress?: ProgressCallback,
): Promise<ImportResult> {
  onProgress?.({ stage: "parse", message: "Parsing PPLX envelope" });
  const trimmed = text.trimStart();

  // OCalc Pro native .pplx (XML) goes through the dedicated compatibility
  // layer so the full document is preserved for a lossless export.
  if (isOcalcPplx(text)) {
    onProgress?.({ stage: "parse", message: "Parsing engineering PPLX project" });
    return parseOcalcPplx(file, text);
  }

  let raw: unknown;
  if (trimmed.startsWith("<")) {
    // XML PPLX variant — some tools emit an XML envelope. Convert it into
    // the canonical JSON PplxEnvelope shape so the same validator runs.
    raw = parsePplxXml(trimmed);
  } else {
    try {
      raw = JSON.parse(text);
    } catch (e) {
      throw new Error(`PPLX: invalid JSON — ${(e as Error).message}`);
    }
  }

  if (!isPplx(raw)) {
    throw new Error(`PPLX: missing "schema":"pplx" envelope`);
  }

  // Strict structural + integrity validation. Errors block the import;
  // warnings surface in the result and toast in the UI.
  const validation = validatePplxEnvelope(raw);
  if (!validation.ok) {
    const firstErr = validation.issues.find((i) => i.severity === "error");
    throw new Error(`PPLX validation failed: ${firstErr?.message ?? "unknown error"} (${firstErr?.path ?? "$"})`);
  }
  const warnings: ImportWarning[] = validation.issues
    .filter((i) => i.severity === "warning")
    .map((i) => ({ code: i.code, message: `${i.path}: ${i.message}` }));
  if (validation.integrityVerified) {
    warnings.push({ code: "PPLX_INTEGRITY_OK", message: "Payload checksum verified — file is byte-exact." });
  } else {
    warnings.push({ code: "PPLX_INTEGRITY_MISSING", message: "Envelope has no integrity block — cannot verify byte-exactness." });
  }

  const payload = raw.payload;

  // Derive a lightweight GeoJSON overlay so the map preview reflects the
  // authored poles/spans even before the hydrator runs. The full round-trip
  // payload lives in `metadata.pplx` and is consumed by the pole-designer.
  const poles = Array.isArray(payload.poles) ? payload.poles : [];
  const spans = Array.isArray(payload.spans) ? payload.spans : [];

  const features: Feature<Geometry, EngineeringFeatureProperties>[] = [];
  const coordById = new Map<string, [number, number]>();

  for (const p of poles as Array<Record<string, unknown>>) {
    const lat = num(p.gpsLat ?? p.lat ?? p.latitude);
    const lng = num(p.gpsLng ?? p.lng ?? p.longitude);
    if (lat == null || lng == null) continue;
    const id = String(p.id ?? p.label ?? features.length);
    coordById.set(id, [lng, lat]);
    features.push({
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: {
        layer: "Poles",
        entityType: "pole",
        sourceId: id,
        labels: { name: String(p.label ?? p.name ?? id) },
        attributes: p,
      },
    });
  }
  for (const s of spans as Array<Record<string, unknown>>) {
    const a = coordById.get(String(s.fromPoleId ?? s.from));
    const b = coordById.get(String(s.toPoleId ?? s.to));
    if (!a || !b) continue;
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: [a, b] },
      properties: { layer: "Spans", entityType: "span", attributes: s },
    });
  }

  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = {
    type: "FeatureCollection",
    features,
  };

  return {
    format: "pplx",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: "EPSG:4326",
    bbox: features.length ? computeBbox(fc) : undefined,
    layers: summarizeLayers(fc),
    warnings,
    metadata: {
      pplx: payload,
      pplxVersion: raw.version,
      generator: raw.generator,
      generatedAt: raw.generatedAt,
      poleCount: poles.length,
      spanCount: spans.length,
      pplxValidation: {
        integrityVerified: validation.integrityVerified,
        issues: validation.issues,
      },
    },
    featureCollection: fc,
  };
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) return Number(v);
  return undefined;
}

/**
 * Parse an XML PPLX envelope into the canonical JSON envelope. Accepts:
 *   <pplx version="1" generator="..." generatedAt="...">
 *     <mode>design</mode>
 *     <poles>
 *       <pole id="p1" label="Pole A" type="wood" height_ft="40" poleClass="4"
 *             species="southern-pine" groundEmbed_ft="6" lat="..." lng="..."
 *             layoutX_ft="0">
 *         <attachments>
 *           <attachment id="a1" kind="crossarm" name="8ft crossarm"
 *                       heightFromTop="2" rotation_deg="0" tilt_deg="0"
 *                       mountingAngle_deg="0">
 *             <prop key="material" value="fiberglass"/>
 *           </attachment>
 *         </attachments>
 *       </pole>
 *     </poles>
 *     <spans>
 *       <span id="s1" fromPoleId="p1" toPoleId="p2" fromRef="top" toRef="top"
 *             conductorType="primary" size="1/0 ACSR" sag_ft="2"
 *             tension_lb="1500" span_ft="150" color="#f00"/>
 *     </spans>
 *     <findings>...</findings>
 *     <importedDataset>...</importedDataset>  <!-- JSON-encoded text -->
 *   </pplx>
 */
function parsePplxXml(xml: string): PplxEnvelope {
  if (typeof DOMParser === "undefined") {
    throw new Error("PPLX XML: DOMParser unavailable in this environment");
  }
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const parseErr = doc.getElementsByTagName("parsererror")[0];
  if (parseErr) throw new Error(`PPLX XML: ${parseErr.textContent?.slice(0, 200) ?? "parse error"}`);

  const root = doc.documentElement;
  const rootTag = root?.tagName;
  if (!root) throw new Error("PPLX XML: empty document");
  // IKE PoleForeman native format: <PPL><PPLScene>...<WoodPole>...
  if (rootTag === "PPL" || rootTag === "PPLScene") {
    return parsePoleForemanXml(root);
  }
  if (rootTag.toLowerCase() !== "pplx") {
    throw new Error(`PPLX XML: root element must be <pplx> or <PPL>, got <${rootTag}>`);
  }

  const attrs = (el: Element): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let i = 0; i < el.attributes.length; i++) {
      const a = el.attributes[i];
      out[a.name] = a.value;
    }
    return out;
  };
  const coerce = (v: string): string | number | boolean => {
    if (v === "true") return true;
    if (v === "false") return false;
    if (v.trim() !== "" && !isNaN(Number(v))) return Number(v);
    return v;
  };
  const objFromAttrs = (el: Element): Record<string, unknown> => {
    const raw = attrs(el);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) out[k] = coerce(v);
    return out;
  };
  const firstChild = (el: Element, tag: string): Element | null =>
    Array.from(el.children).find((c) => c.tagName.toLowerCase() === tag.toLowerCase()) ?? null;
  const childText = (el: Element, tag: string): string | undefined =>
    firstChild(el, tag)?.textContent?.trim() || undefined;

  const polesEl = firstChild(root, "poles");
  const spansEl = firstChild(root, "spans");
  const findingsEl = firstChild(root, "findings");
  const importedEl = firstChild(root, "importedDataset");

  const poles: unknown[] = polesEl
    ? Array.from(polesEl.children)
        .filter((c) => c.tagName.toLowerCase() === "pole")
        .map((pEl) => {
          const o = objFromAttrs(pEl);
          const attEl = firstChild(pEl, "attachments");
          if (attEl) {
            o.attachments = Array.from(attEl.children)
              .filter((c) => c.tagName.toLowerCase() === "attachment")
              .map((aEl) => {
                const a = objFromAttrs(aEl);
                const props: Record<string, string | number> = {};
                for (const c of Array.from(aEl.children)) {
                  if (c.tagName.toLowerCase() === "prop") {
                    const k = c.getAttribute("key");
                    const v = c.getAttribute("value");
                    if (k != null && v != null) {
                      const cv = coerce(v);
                      props[k] = typeof cv === "boolean" ? String(cv) : cv;
                    }
                  }
                }
                a.props = props;
                return a;
              });
          } else {
            o.attachments = [];
          }
          return o;
        })
    : [];

  const spans: unknown[] = spansEl
    ? Array.from(spansEl.children)
        .filter((c) => c.tagName.toLowerCase() === "span")
        .map((sEl) => objFromAttrs(sEl))
    : [];

  const findings: unknown[] | undefined = findingsEl
    ? Array.from(findingsEl.children).map((fEl) => {
        const o = objFromAttrs(fEl);
        const msg = fEl.textContent?.trim();
        if (msg && !o.message) o.message = msg;
        return o;
      })
    : undefined;

  let importedDataset: unknown;
  if (importedEl) {
    const raw = importedEl.textContent?.trim();
    if (raw) {
      try { importedDataset = JSON.parse(raw); } catch { importedDataset = raw; }
    }
  }

  const payload: PplxPayload = {
    mode: childText(root, "mode"),
    poles,
    spans,
    ...(findings ? { findings } : {}),
    ...(importedDataset !== undefined ? { importedDataset } : {}),
  };

  const versionAttr = root.getAttribute("version");
  return {
    schema: PPLX_SCHEMA,
    version: versionAttr ? Number(versionAttr) || PPLX_VERSION : PPLX_VERSION,
    generator: root.getAttribute("generator") ?? undefined,
    generatedAt: root.getAttribute("generatedAt") ?? undefined,
    payload,
  };
}

/* -------------------------------------------------------------------------
 * IKE PoleForeman native XML (<PPL><PPLScene><WoodPole>…</WoodPole></PPLScene></PPL>)
 *
 * Converted into the canonical PPLX envelope so it flows through the same
 * validator, hydrator, integrity pipeline, and map preview as native .pplx.
 * Attributes are stored under `attributes: { poleforeman: {...raw VALUE map...} }`
 * on each pole/span so nothing is lost across the round trip.
 * ------------------------------------------------------------------------- */
function parsePoleForemanXml(root: Element): PplxEnvelope {
  const scene =
    root.tagName === "PPLScene"
      ? root
      : Array.from(root.children).find((c) => c.tagName === "PPLScene");
  if (!scene) throw new Error("PPL XML: missing <PPLScene>");

  const sceneAttrs = readValueMap(childByTag(scene, "ATTRIBUTES"));
  const sceneLat = toNumber(sceneAttrs["Latitude"]);
  const sceneLng = toNumber(sceneAttrs["Longitude"]);

  const poles: Record<string, unknown>[] = [];
  const spans: Record<string, unknown>[] = [];
  const syntheticEndpoints: Record<string, unknown>[] = [];

  const sceneChildren = childByTag(scene, "PPLChildElements");
  if (sceneChildren) {
    for (const poleEl of Array.from(sceneChildren.children)) {
      const tag = poleEl.tagName; // WoodPole, ConcretePole, SteelPole, …
      if (!/Pole$/.test(tag)) continue;
      const kind =
        tag === "ConcretePole" ? "concrete" :
        tag === "SteelPole" ? "steel" : "wood";
      const pAttrs = readValueMap(childByTag(poleEl, "ATTRIBUTES"));
      const poleId = String(pAttrs["Guid"] ?? pAttrs["Pole Number"] ?? `pole-${poles.length + 1}`);
      const label = String(pAttrs["Pole Number"] ?? pAttrs["Owner"] ?? poleId);
      const heightIn = toNumber(pAttrs["LengthInInches"]) ?? 480;
      const buryIn = toNumber(pAttrs["BuryDepthInInches"]) ?? 72;
      const lat = toNumber(pAttrs["Latitude"]) ?? sceneLat;
      const lng = toNumber(pAttrs["Longitude"]) ?? sceneLng;
      const species = mapSpecies(String(pAttrs["Species"] ?? ""));
      poles.push({
        id: poleId,
        label,
        type: kind,
        height_ft: heightIn / 12,
        poleClass: String(pAttrs["Class"] ?? "4"),
        species,
        groundEmbed_ft: buryIn / 12,
        ...(lat != null ? { lat, gpsLat: lat } : {}),
        ...(lng != null ? { lng, gpsLng: lng } : {}),
        layoutX_ft: 0,
        attachments: [],
        attributes: { poleforeman: pAttrs },
      });

      // Walk all descendants for <Span> and <SpanBundle>.
      collectSpans(poleEl, (spanEl, insulatorAttrs) => {
        const sAttrs = readValueMap(childByTag(spanEl, "ATTRIBUTES"));
        const spanId = String(sAttrs["Guid"] ?? `span-${spans.length + 1}`);
        const distIn = toNumber(sAttrs["SpanDistanceInInches"]) ?? 0;
        const distFt = distIn / 12;
        const bearingRad = toNumber(sAttrs["CoordinateA"]) ?? 0;
        // Synthesize an endpoint pole so the span has a to-node for the map.
        let toId = `${poleId}__ep__${spans.length + 1}`;
        if (lat != null && lng != null && distFt > 0) {
          const [elat, elng] = destPoint(lat, lng, distFt * 0.3048, bearingRad);
          syntheticEndpoints.push({
            id: toId,
            label: `${label} · span end ${spans.length + 1}`,
            type: "wood",
            height_ft: 30,
            poleClass: "N/A",
            groundEmbed_ft: 5,
            lat: elat,
            lng: elng,
            gpsLat: elat,
            gpsLng: elng,
            layoutX_ft: distFt,
            attachments: [],
            attributes: { synthetic: true, reason: "poleforeman-span-endpoint" },
          });
        } else {
          toId = poleId; // degenerate: no geometry, self-loop keeps validator happy
        }
        const conductor = mapConductorType(String(sAttrs["SpanType"] ?? ""));
        spans.push({
          id: spanId,
          fromPoleId: poleId,
          toPoleId: toId,
          fromRef: "top",
          toRef: "top",
          conductorType: conductor,
          size: String(sAttrs["Type"] ?? ""),
          sag_ft: toNumber(sAttrs["MidspanDeflection"]) ?? 0,
          tension_lb: toNumber(sAttrs["Tension"]) ?? 0,
          span_ft: distFt,
          attributes: {
            poleforeman: sAttrs,
            ...(insulatorAttrs ? { insulator: insulatorAttrs } : {}),
          },
        });
      });
    }
  }

  const payload: PplxPayload = {
    mode: "design",
    poles: [...poles, ...syntheticEndpoints],
    spans,
    poleforeman: {
      scene: sceneAttrs,
      date: root.getAttribute("DATE") ?? undefined,
      user: root.getAttribute("USER") ?? undefined,
      workstation: root.getAttribute("WORKSTATION") ?? undefined,
    },
  };
  return {
    schema: PPLX_SCHEMA,
    version: PPLX_VERSION,
    generator: `IKE PoleForeman import (${root.getAttribute("USER") ?? "unknown"})`,
    generatedAt: root.getAttribute("DATE") ?? new Date().toISOString(),
    payload,
  };
}

function childByTag(parent: Element | null | undefined, tag: string): Element | null {
  if (!parent) return null;
  for (const c of Array.from(parent.children)) if (c.tagName === tag) return c;
  return null;
}

function readValueMap(attrsEl: Element | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!attrsEl) return out;
  for (const c of Array.from(attrsEl.children)) {
    if (c.tagName !== "VALUE") continue;
    const name = c.getAttribute("NAME");
    if (!name) continue;
    out[name] = (c.textContent ?? "").trim();
  }
  return out;
}

function collectSpans(
  root: Element,
  onSpan: (spanEl: Element, insulatorAttrs: Record<string, string> | undefined) => void,
  currentInsulator: Record<string, string> | undefined = undefined,
): void {
  for (const child of Array.from(root.children)) {
    if (child.tagName === "Span") {
      onSpan(child, currentInsulator);
    } else if (child.tagName === "Insulator") {
      const iAttrs = readValueMap(childByTag(child, "ATTRIBUTES"));
      collectSpans(child, onSpan, iAttrs);
    } else {
      collectSpans(child, onSpan, currentInsulator);
    }
  }
}

function toNumber(v: unknown): number | undefined {
  if (v == null) return undefined;
  const n = typeof v === "number" ? v : Number(String(v));
  return Number.isFinite(n) ? n : undefined;
}

function mapSpecies(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s) return "unknown";
  if (s.includes("southern") && s.includes("pine")) return "southern-pine";
  if (s.includes("douglas")) return "douglas-fir";
  if (s.includes("western") && s.includes("red")) return "western-red-cedar";
  if (s.includes("lodgepole")) return "lodgepole-pine";
  return s.replace(/\s+/g, "-");
}

function mapConductorType(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s.includes("secondary")) return "secondary";
  if (s.includes("neutral")) return "neutral";
  if (s.includes("comm")) return "communication";
  if (s.includes("trans")) return "transmission";
  return "primary";
}

// Geodesic destination point (spherical, adequate at pole-scale distances).
function destPoint(lat: number, lng: number, distM: number, bearingRad: number): [number, number] {
  const R = 6378137;
  const φ1 = (lat * Math.PI) / 180;
  const λ1 = (lng * Math.PI) / 180;
  const dR = distM / R;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(dR) + Math.cos(φ1) * Math.sin(dR) * Math.cos(bearingRad));
  const λ2 =
    λ1 + Math.atan2(Math.sin(bearingRad) * Math.sin(dR) * Math.cos(φ1), Math.cos(dR) - Math.sin(φ1) * Math.sin(φ2));
  return [(φ2 * 180) / Math.PI, (((λ2 * 180) / Math.PI + 540) % 360) - 180];
}



/* -------------------------------------------------------------------------
 * OCalc Pro native .pplx (XML)
 *
 * The full document is retained in `metadata.ocalc.sourceXml` together with
 * the node links, so the designer can export a byte-faithful OCalc file
 * later. Poles/spans are mapped onto the existing PoleSight model and handed
 * to the normal hydration path via `metadata.pplx`.
 * ------------------------------------------------------------------------- */
function parseOcalcPplx(file: File, text: string): ImportResult {
  const project = importPplxProject(text);

  const features: Feature<Geometry, EngineeringFeatureProperties>[] = [];
  const coordById = new Map<string, [number, number]>();
  for (const p of project.poles) {
    if (p.gpsLat == null || p.gpsLng == null) continue;
    coordById.set(p.id, [p.gpsLng, p.gpsLat]);
    features.push({
      type: "Feature",
      id: p.id,
      geometry: { type: "Point", coordinates: [p.gpsLng, p.gpsLat] },
      properties: {
        layer: "Poles",
        entityType: "pole",
        sourceId: p.id,
        labels: { name: p.label },
        attributes: { ...p, attachments: p.attachments.length },
      },
    });
  }
  for (const s of project.spans) {
    const a = coordById.get(s.fromPoleId);
    const b = coordById.get(s.toPoleId);
    if (!a || !b) continue;
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: [a, b] },
      properties: { layer: "Spans", entityType: "span", attributes: { ...s } },
    });
  }

  const fc: FeatureCollection<Geometry, EngineeringFeatureProperties> = { type: "FeatureCollection", features };

  return {
    format: "pplx",
    filename: file.name,
    sizeBytes: file.size,
    sourceCrs: "EPSG:4326",
    bbox: features.length ? computeBbox(fc) : undefined,
    layers: summarizeLayers(fc),
    warnings: project.warnings.map((w) => ({ code: w.code, message: w.path ? `${w.path}: ${w.message}` : w.message })),
    metadata: {
      ocalc: {
        sourceXml: project.sourceXml,
        links: project.links,
        catalogRefs: project.catalogRefs,
        scene: project.scene,
        header: project.header,
        pplVersion: project.pplVersion,
      },
      // Existing hydration path (mode / poles / spans) — unchanged behaviour.
      pplx: { mode: "pole", poles: project.poles, spans: project.spans },
      poleCount: project.poles.length,
      spanCount: project.spans.length,
      generator: "OCalc Pro",
    },
    featureCollection: fc,
  };
}
