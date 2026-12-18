// Recursive KML/KMZ reader for PLS-CADD exports.
//
// Walks every Folder / Document / Placemark / GroundOverlay / NetworkLink,
// reads every geometry kind (Point, LineString, LinearRing, Polygon,
// MultiGeometry, Model, gx:Track), resolves styleUrl -> Style / StyleMap,
// harvests ExtendedData / SchemaData plus PLS-CADD BalloonStyle attributes,
// and preserves unrecognised elements as raw attributes.

import JSZip from "jszip";
import type {
  PlsAsset, PlsGeometry, PlsIssue, PlsNode, PlsProjectInfo, PlsResourceRef,
} from "./types";

export interface KmzPackage {
  entries: string[];
  kmlFiles: { name: string; text: string }[];
  /** Non-KML entries (icons, .dae models, textures) by lower-cased path. */
  resources: Map<string, { name: string; size: number }>;
}

export async function readKmzPackage(buffer: ArrayBuffer): Promise<KmzPackage> {
  const zip = await JSZip.loadAsync(buffer);
  const entries: string[] = [];
  const kmlFiles: { name: string; text: string }[] = [];
  const resources = new Map<string, { name: string; size: number }>();
  const files = Object.values(zip.files).filter((f) => !f.dir);
  for (const f of files) {
    entries.push(f.name);
    if (/\.kml$/i.test(f.name)) kmlFiles.push({ name: f.name, text: await f.async("string") });
    else resources.set(normalizeHref(f.name), { name: f.name, size: 0 });
  }
  // doc.kml (or root-level kml) first, then nested ones.
  kmlFiles.sort((a, b) => rank(a.name) - rank(b.name));
  return { entries, kmlFiles, resources };
}

function rank(name: string): number {
  const lower = name.toLowerCase();
  if (lower === "doc.kml") return 0;
  return lower.split("/").length;
}

export function normalizeHref(href: string): string {
  return href.replace(/^\.\//, "").replace(/^\//, "").trim().toLowerCase();
}

const KNOWN_PLACEMARK_CHILDREN = new Set([
  "name", "description", "visibility", "open", "styleUrl", "Style", "StyleMap",
  "ExtendedData", "LookAt", "Camera", "TimeSpan", "TimeStamp", "snippet",
  "Snippet", "address", "phoneNumber", "Metadata", "atom:author", "atom:link",
  "Point", "LineString", "LinearRing", "Polygon", "MultiGeometry", "Model",
  "Track", "MultiTrack", "region", "Region",
]);

interface StyleEntry {
  stroke?: string;
  strokeWidth?: number;
  fill?: string;
  icon?: string;
  balloonText?: string;
}

export interface ParsedKmlDocument {
  project: PlsProjectInfo;
  assets: PlsAsset[];
  tree: PlsNode[];
  issues: PlsIssue[];
  placemarks: number;
}

export interface ParseKmlOptions {
  fileName: string;
  /** Lower-cased resource paths present in the KMZ, for href resolution. */
  resources?: Map<string, { name: string; size: number }>;
  makeId: (prefix: string) => string;
}

export function parsePlsKmlDocument(text: string, opts: ParseKmlOptions): ParsedKmlDocument {
  const issues: PlsIssue[] = [];
  const dom = new DOMParser().parseFromString(text, "application/xml");
  const perr = dom.getElementsByTagName("parsererror")[0];
  if (perr) throw new Error(`Invalid KML in ${opts.fileName}: ${perr.textContent?.slice(0, 200)}`);

  const styles = collectStyles(dom);
  const project = readProjectInfo(dom, text);
  const assets: PlsAsset[] = [];
  let placemarks = 0;

  const root = firstChild(dom.documentElement, "Document") ?? dom.documentElement;

  const ctx = { styles, assets, issues, opts, count: () => { placemarks += 1; } };
  const tree = walkContainer(root, [], ctx);

  return { project, assets, tree, issues, placemarks };
}

interface WalkCtx {
  styles: Map<string, StyleEntry>;
  assets: PlsAsset[];
  issues: PlsIssue[];
  opts: ParseKmlOptions;
  count: () => void;
}

function walkContainer(container: Element, path: string[], ctx: WalkCtx): PlsNode[] {
  const nodes: PlsNode[] = [];
  for (const el of Array.from(container.children)) {
    const tag = localName(el);
    if (tag === "Folder" || tag === "Document") {
      const name = childText(el, "name") ?? tag;
      const nextPath = [...path, name];
      const children = walkContainer(el, nextPath, ctx);
      nodes.push({
        id: ctx.opts.makeId("folder"),
        name,
        kind: "folder",
        children,
        assetCount: children.reduce((n, c) => n + c.assetCount, 0),
      });
    } else if (tag === "Placemark") {
      ctx.count();
      const asset = readPlacemark(el, path, ctx);
      if (asset) {
        ctx.assets.push(asset);
        nodes.push(assetNode(asset, ctx));
      }
    } else if (tag === "GroundOverlay") {
      const asset = readGroundOverlay(el, path, ctx);
      if (asset) { ctx.assets.push(asset); nodes.push(assetNode(asset, ctx)); }
    } else if (tag === "NetworkLink") {
      const asset = readNetworkLink(el, path, ctx);
      ctx.assets.push(asset);
      nodes.push(assetNode(asset, ctx));
    } else if (tag === "PhotoOverlay" || tag === "ScreenOverlay") {
      const asset = baseAsset(ctx, path, childText(el, "name") ?? tag);
      asset.type = "other";
      asset.raw.unknownElements = { [tag]: el.outerHTML?.slice(0, 4000) ?? "" };
      ctx.assets.push(asset);
      nodes.push(assetNode(asset, ctx));
    }
  }
  return nodes;
}

function assetNode(asset: PlsAsset, ctx: WalkCtx): PlsNode {
  return {
    id: ctx.opts.makeId("node"),
    name: asset.name,
    kind: "asset",
    assetId: asset.id,
    assetType: asset.type,
    children: [],
    assetCount: 1,
  };
}

function baseAsset(ctx: WalkCtx, path: string[], name: string): PlsAsset {
  return {
    id: ctx.opts.makeId("asset"),
    type: "other",
    name,
    folderPath: path,
    geometries: [],
    attributes: {},
    raw: {},
    resources: [],
  };
}

function readPlacemark(el: Element, path: string[], ctx: WalkCtx): PlsAsset | null {
  const name = childText(el, "name") ?? "(unnamed)";
  const asset = baseAsset(ctx, path, decodeEntities(name));
  asset.description = childText(el, "description") ?? undefined;
  asset.sourceId = el.getAttribute("id") ?? undefined;

  // Style: inline Style wins for colours, styleUrl supplies PLS-CADD balloon data.
  const styleUrl = childText(el, "styleUrl") ?? undefined;
  asset.raw.styleUrl = styleUrl;
  const referenced = styleUrl ? ctx.styles.get(styleUrl.replace(/^#/, "")) : undefined;
  const inline = readStyleElement(firstChild(el, "Style"));
  const merged: StyleEntry = {
    ...(referenced ?? {}),
    ...(stripUndefined({ ...(inline ?? {}) } as Record<string, unknown>) as StyleEntry),
  };
  if (merged.balloonText) asset.raw.balloonText = merged.balloonText;
  asset.style = {
    stroke: merged.stroke,
    strokeWidth: merged.strokeWidth,
    fill: merged.fill,
    icon: merged.icon,
  };
  if (merged.icon) asset.resources.push(resourceRef(merged.icon, "icon", ctx));

  // Geometry (recursively, MultiGeometry included).
  for (const child of Array.from(el.children)) {
    const geoms = readGeometry(child, ctx, asset);
    if (geoms.length) asset.geometries.push(...geoms);
  }

  // ExtendedData / SchemaData.
  const ed = firstChild(el, "ExtendedData");
  if (ed) {
    const { data, schema } = readExtendedData(ed);
    if (Object.keys(data).length) asset.raw.extendedData = data;
    if (Object.keys(schema).length) asset.raw.schemaData = schema;
    Object.assign(asset.attributes, data, schema);
  }

  // Everything we didn't recognise is preserved verbatim.
  const unknown: Record<string, string> = {};
  for (const child of Array.from(el.children)) {
    const tag = localName(child);
    if (KNOWN_PLACEMARK_CHILDREN.has(tag)) continue;
    unknown[tag] = (child.textContent ?? "").trim().slice(0, 2000);
  }
  if (Object.keys(unknown).length) {
    asset.raw.unknownElements = { ...(asset.raw.unknownElements ?? {}), ...unknown };
    Object.assign(asset.attributes, unknown);
  }

  // PLS-CADD balloon attributes (ht=, ele=, orient angle=, Voltage:, Cable: ...).
  if (asset.raw.balloonText) {
    Object.assign(asset.attributes, parseBalloonAttributes(asset.raw.balloonText));
  }
  if (asset.description) {
    Object.assign(asset.attributes, parseBalloonAttributes(asset.description));
  }

  const look = firstChild(el, "LookAt");
  if (look) {
    asset.attributes.lookAtHeading = numText(look, "heading");
    asset.attributes.lookAtTilt = numText(look, "tilt");
    asset.attributes.lookAtRange = numText(look, "range");
  }

  computeGeometryStats(asset);
  if (!asset.geometries.length) {
    ctx.issues.push({
      level: "warn",
      message: `Placemark "${asset.name}" has no readable geometry — kept as an attribute-only asset.`,
      where: asset.folderPath.join(" / "),
    });
  }
  return asset;
}

function readGroundOverlay(el: Element, path: string[], ctx: WalkCtx): PlsAsset | null {
  const asset = baseAsset(ctx, path, childText(el, "name") ?? "Ground Overlay");
  asset.type = "overlay";
  const box = firstChild(el, "LatLonBox");
  const href = el.getElementsByTagName("href")[0]?.textContent?.trim();
  if (href) asset.resources.push(resourceRef(href, "texture", ctx));
  if (box) {
    const n = numText(box, "north"), s = numText(box, "south");
    const e = numText(box, "east"), w = numText(box, "west");
    if ([n, s, e, w].every((v) => typeof v === "number" && Number.isFinite(v))) {
      asset.geometries.push({
        kind: "Polygon",
        coordinates: [[w!, s!], [e!, s!], [e!, n!], [w!, n!], [w!, s!]],
      });
    }
    asset.attributes = { north: n, south: s, east: e, west: w, rotation: numText(box, "rotation"), href };
  }
  computeGeometryStats(asset);
  return asset;
}

function readNetworkLink(el: Element, path: string[], ctx: WalkCtx): PlsAsset {
  const asset = baseAsset(ctx, path, childText(el, "name") ?? "Network Link");
  asset.type = "networklink";
  const href = el.getElementsByTagName("href")[0]?.textContent?.trim();
  if (href) {
    asset.attributes.href = href;
    const ref = resourceRef(href, "kml", ctx);
    asset.resources.push(ref);
    if (!ref.resolved) {
      ctx.issues.push({
        level: "warn",
        message: `NetworkLink "${asset.name}" references ${href}, which is not inside the KMZ — its contents are not available.`,
        where: path.join(" / "),
      });
    }
  }
  return asset;
}

function readGeometry(el: Element, ctx: WalkCtx, asset: PlsAsset): PlsGeometry[] {
  const tag = localName(el);
  const altitudeMode = childText(el, "altitudeMode") ?? childText(el, "gx:altitudeMode") ?? undefined;
  const extrude = childText(el, "extrude") === "1";
  const tessellate = childText(el, "tessellate") === "1";
  switch (tag) {
    case "Point":
    case "LineString":
    case "LinearRing": {
      const coordinates = parseCoordinates(childText(el, "coordinates"));
      if (!coordinates.length) return [];
      return [{ kind: tag, coordinates, altitudeMode, extrude, tessellate }];
    }
    case "Polygon": {
      const outer = firstChild(firstChild(el, "outerBoundaryIs"), "LinearRing");
      const coordinates = parseCoordinates(outer ? childText(outer, "coordinates") : null);
      if (!coordinates.length) return [];
      const holes: number[][][] = [];
      for (const inner of Array.from(el.children).filter((c) => localName(c) === "innerBoundaryIs")) {
        const ring = firstChild(inner, "LinearRing");
        const hc = parseCoordinates(ring ? childText(ring, "coordinates") : null);
        if (hc.length) holes.push(hc);
      }
      return [{ kind: "Polygon", coordinates, holes: holes.length ? holes : undefined, altitudeMode, extrude, tessellate }];
    }
    case "MultiGeometry": {
      const out: PlsGeometry[] = [];
      for (const child of Array.from(el.children)) out.push(...readGeometry(child, ctx, asset));
      return out;
    }
    case "Model": {
      const loc = firstChild(el, "Location");
      const lng = loc ? numText(loc, "longitude") : undefined;
      const lat = loc ? numText(loc, "latitude") : undefined;
      const alt = loc ? numText(loc, "altitude") ?? 0 : 0;
      const orient = firstChild(el, "Orientation");
      const scale = firstChild(el, "Scale");
      const href = el.getElementsByTagName("href")[0]?.textContent?.trim();
      const ref = href ? resourceRef(href, "model", ctx) : undefined;
      if (ref) {
        asset.resources.push(ref);
        if (!ref.resolved) {
          ctx.issues.push({
            level: "warn",
            message: `3D model "${href}" for "${asset.name}" is not present in the KMZ — a type-based shape is drawn instead.`,
            where: asset.folderPath.join(" / "),
          });
        }
      }
      if (typeof lat !== "number" || typeof lng !== "number") return [];
      return [{
        kind: "Model",
        coordinates: [[lng, lat, alt]],
        altitudeMode,
        model: {
          href,
          resolved: ref?.resolved ?? false,
          heading: orient ? numText(orient, "heading") : undefined,
          tilt: orient ? numText(orient, "tilt") : undefined,
          roll: orient ? numText(orient, "roll") : undefined,
          scale: scale
            ? [numText(scale, "x") ?? 1, numText(scale, "y") ?? 1, numText(scale, "z") ?? 1]
            : undefined,
        },
      }];
    }
    case "Track":
    case "MultiTrack": {
      const coords = Array.from(el.getElementsByTagName("*"))
        .filter((c) => localName(c) === "coord")
        .map((c) => (c.textContent ?? "").trim().split(/\s+/).map(Number))
        .filter((t) => t.length >= 2 && t.every(Number.isFinite));
      if (!coords.length) return [];
      return [{ kind: "Track", coordinates: coords, altitudeMode }];
    }
    default:
      return [];
  }
}

function resourceRef(href: string, kind: PlsResourceRef["kind"], ctx: WalkCtx): PlsResourceRef {
  const external = /^(https?:|file:)/i.test(href);
  const resolved = external ? false : Boolean(ctx.opts.resources?.has(normalizeHref(href)));
  return { href, kind, resolved };
}

/* ------------------------------- styles -------------------------------- */

function collectStyles(dom: Document): Map<string, StyleEntry> {
  const out = new Map<string, StyleEntry>();
  const all = Array.from(dom.getElementsByTagName("*"));
  for (const el of all) {
    const tag = localName(el);
    if (tag !== "Style") continue;
    const id = (el.getAttribute("id") ?? "").trim();
    if (!id) continue;
    const entry = readStyleElement(el);
    if (entry) out.set(id, entry);
  }
  // StyleMap: point the map id at its normal style.
  for (const el of all) {
    if (localName(el) !== "StyleMap") continue;
    const id = (el.getAttribute("id") ?? "").trim();
    if (!id) continue;
    const pairs = Array.from(el.children).filter((c) => localName(c) === "Pair");
    const normal = pairs.find((p) => childText(p, "key") === "normal") ?? pairs[0];
    const url = normal ? childText(normal, "styleUrl")?.replace(/^#/, "") : undefined;
    const target = url ? out.get(url) : undefined;
    if (target) out.set(id, target);
  }
  return out;
}

function readStyleElement(el: Element | null): StyleEntry | null {
  if (!el) return null;
  const line = firstChild(el, "LineStyle");
  const poly = firstChild(el, "PolyStyle");
  const icon = firstChild(el, "IconStyle");
  const balloon = firstChild(el, "BalloonStyle");
  const entry: StyleEntry = {
    stroke: line ? abgrToHex(childText(line, "color")) : undefined,
    strokeWidth: line ? numText(line, "width") : undefined,
    fill: poly ? abgrToHex(childText(poly, "color")) : undefined,
    icon: icon ? icon.getElementsByTagName("href")[0]?.textContent?.trim() : undefined,
    balloonText: balloon ? childText(balloon, "text") ?? undefined : undefined,
  };
  return entry;
}

/** KML colours are aabbggrr; return #rrggbb. */
export function abgrToHex(color?: string | null): string | undefined {
  if (!color) return undefined;
  const c = color.trim().replace(/^#/, "");
  if (c.length === 8) return `#${c.slice(6, 8)}${c.slice(4, 6)}${c.slice(2, 4)}`;
  if (c.length === 6) return `#${c.slice(4, 6)}${c.slice(2, 4)}${c.slice(0, 2)}`;
  return undefined;
}

/* --------------------------- extended data ----------------------------- */

function readExtendedData(el: Element): { data: Record<string, unknown>; schema: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const schema: Record<string, unknown> = {};
  for (const child of Array.from(el.children)) {
    const tag = localName(child);
    if (tag === "Data") {
      const key = child.getAttribute("name") ?? "data";
      data[key] = (childText(child, "value") ?? child.textContent ?? "").trim();
    } else if (tag === "SchemaData") {
      for (const sd of Array.from(child.children)) {
        if (localName(sd) !== "SimpleData") continue;
        const key = sd.getAttribute("name") ?? "field";
        schema[key] = (sd.textContent ?? "").trim();
      }
    } else {
      // Untyped / vendor namespace payload — keep it.
      data[tag] = (child.textContent ?? "").trim();
    }
  }
  return { data, schema };
}

/**
 * PLS-CADD stores engineering data as HTML inside BalloonStyle/text or a
 * description. Convert it into flat key/value attributes while keeping the
 * raw text on the asset.
 */
export function parseBalloonAttributes(html: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const decoded = decodeEntities(html);
  const fileLinks = [...decoded.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const stkFile = fileLinks.find((h) => /\.(stk|xyz|dxf)$/i.test(h));
  if (stkFile) out.sourceFile = stkFile.split(/[\\/]/).pop();
  const text = decoded
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/\s*(tr|table|h\d|p|div|li)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\u00a0/g, " ");
  for (const rawLine of text.split(/\n+/)) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    // "Voltage: 0kV", "Cable: 'tulip_aac'", "From Str.: 71 Set 1"
    const colon = line.match(/^([A-Za-z][A-Za-z .'()/#-]{0,40}?)\s*:\s*(.+)$/);
    if (colon) {
      out[cleanKey(colon[1])] = cleanValue(colon[2]);
      continue;
    }
    // "ht=34.00 ele=1291.46", "orient angle=-95.88"
    const pairs = [...line.matchAll(/([A-Za-z][A-Za-z ]{0,24}?)\s*=\s*(-?[\d.eE+]+|'[^']*'|\S+)/g)];
    if (pairs.length) {
      for (const p of pairs) out[cleanKey(p[1])] = cleanValue(p[2]);
      continue;
    }
    if (/\S/.test(line) && !out.summary) out.summary = line.slice(0, 240);
  }
  // Named engineering numbers embedded in prose.
  const catenary = decoded.match(/Catenary \(ft\)\s*([\d.]+)/i);
  if (catenary) out["catenary_ft"] = Number(catenary[1]);
  const tension = decoded.match(/Horiz\.?\s*Tension \(lbs\)\s*([\d.]+)/i);
  if (tension) out["tension_lb"] = Number(tension[1]);
  const temp = decoded.match(/Temperature \(deg F\)\s*(-?[\d.]+)/i);
  if (temp) out["temperature_F"] = Number(temp[1]);
  return out;
}

function cleanKey(k: string): string {
  return k.trim().replace(/[.:]+$/, "").replace(/\s+/g, " ");
}
function cleanValue(v: string): string | number {
  const s = v.trim().replace(/^'|'$/g, "");
  const n = Number(s);
  return Number.isFinite(n) && s !== "" && /^[-\d.eE+]+$/.test(s) ? n : s;
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&");
}

/* ------------------------------ geometry ------------------------------- */

export function parseCoordinates(raw?: string | null): number[][] {
  if (!raw) return [];
  const out: number[][] = [];
  for (const tok of raw.trim().split(/\s+/)) {
    if (!tok) continue;
    const parts = tok.split(",").map(Number);
    if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) continue;
    out.push(parts.length >= 3 && Number.isFinite(parts[2]) ? [parts[0], parts[1], parts[2]] : [parts[0], parts[1]]);
  }
  return out;
}

const M_PER_DEG_LAT = 111_320;

export function computeGeometryStats(asset: PlsAsset): void {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  let minAlt = Infinity, maxAlt = -Infinity;
  let sumLng = 0, sumLat = 0, sumAlt = 0, n = 0, altCount = 0;
  const visit = (coords: number[][]) => {
    for (const c of coords) {
      minLng = Math.min(minLng, c[0]); maxLng = Math.max(maxLng, c[0]);
      minLat = Math.min(minLat, c[1]); maxLat = Math.max(maxLat, c[1]);
      sumLng += c[0]; sumLat += c[1]; n += 1;
      if (typeof c[2] === "number") {
        minAlt = Math.min(minAlt, c[2]); maxAlt = Math.max(maxAlt, c[2]);
        sumAlt += c[2]; altCount += 1;
      }
    }
  };
  for (const g of asset.geometries) {
    visit(g.coordinates);
    for (const h of g.holes ?? []) visit(h);
    if (!asset.altitudeMode && g.altitudeMode) asset.altitudeMode = g.altitudeMode;
  }
  if (!n) return;
  asset.bbox = [minLng, minLat, maxLng, maxLat];
  asset.centroid = [sumLng / n, sumLat / n, altCount ? sumAlt / altCount : 0];
  if (altCount) {
    asset.minAltitude = minAlt;
    asset.maxAltitude = maxAlt;
    asset.verticalExtent_m = maxAlt - minAlt;
  }
  const latScale = Math.cos((asset.centroid[1] * Math.PI) / 180);
  const dx = (maxLng - minLng) * M_PER_DEG_LAT * latScale;
  const dy = (maxLat - minLat) * M_PER_DEG_LAT;
  asset.horizontalExtent_m = Math.hypot(dx, dy);
}

export function metersBetween(a: number[], b: number[]): number {
  const latScale = Math.cos(((a[1] + b[1]) / 2 * Math.PI) / 180);
  const dx = (b[0] - a[0]) * M_PER_DEG_LAT * latScale;
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/* ------------------------------ document ------------------------------- */

function readProjectInfo(dom: Document, rawText: string): PlsProjectInfo {
  const doc = firstChild(dom.documentElement, "Document") ?? dom.documentElement;
  const generator = rawText.match(/Created by (PLS-CADD[^\n>]*)/i)?.[1]?.trim();
  const crs = rawText.match(/Project coordinate system:\s*([^\n>]*?)\s*-->/i)?.[1]?.trim();
  const nameRaw = childText(doc, "name") ?? undefined;
  const descRaw = childText(doc, "description") ?? undefined;
  return {
    name: nameRaw ? stripTags(decodeEntities(nameRaw)) : undefined,
    description: descRaw ? stripTags(decodeEntities(descRaw)) : undefined,
    coordinateSystem: crs,
    generator,
  };
}

export function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

/* ------------------------------ dom utils ------------------------------ */

export function localName(el: Element): string {
  return el.localName ?? el.nodeName.replace(/^.*:/, "");
}

export function firstChild(parent: Element | null, name: string): Element | null {
  if (!parent) return null;
  for (const c of Array.from(parent.children)) if (localName(c) === name) return c;
  return null;
}

export function childText(parent: Element | null, name: string): string | null {
  const el = firstChild(parent, name.replace(/^.*:/, ""));
  const t = el?.textContent;
  return t == null ? null : t.trim();
}

function numText(parent: Element, name: string): number | undefined {
  const t = childText(parent, name);
  if (t == null || t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  const out = {} as T;
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
