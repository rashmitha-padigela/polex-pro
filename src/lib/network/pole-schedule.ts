// Pole Schedule import automation.
//
// Reads an Excel workbook (.xlsx/.xls) or CSV that contains a utility pole
// schedule split into POLE / EQUIPMENT / GUY / CONDUCTOR sections and builds a
// complete, ready-to-render design: poles with real coordinates, equipment
// attachments, guy assemblies and conductors wired between the correct
// endpoints — with full validation instead of silent skipping.

import type { Attachment, AttachmentKind, PoleState, Span, ConductorClass } from "@/components/pole-designer/types";
import { conductorColor } from "@/lib/conductors";
import { parseGoogleMapsCoordinate, resolveRowCoordinates } from "./coordinate-parse";

const uid = () => Math.random().toString(36).slice(2, 10);

// ------------------------------------------------------------------- types

export type SheetKind = "pole" | "equipment" | "guy" | "conductor" | "unknown";

export interface ScheduleIssue {
  level: "error" | "warning";
  sheet: string;
  row?: number;          // 1-based data row (excludes header)
  field?: string;
  message: string;
}

export interface PoleRow {
  row: number;
  poleNumber: string;
  lat?: number;
  lng?: number;
  height_ft?: number;
  poleClass?: string;
  material?: string;
  elevation_ft?: number;
  coordError?: string;
  extra: Record<string, string>;
}

export interface EquipmentRow {
  row: number;
  poleNumber?: string;
  name: string;
  distanceFromTop_ft?: number;
  size_ft?: number;
  material?: string;
  raw: Record<string, string>;
}

export interface GuyRow {
  row: number;
  poleNumber?: string;
  guyNumber: string;
  distanceFromTop_ft?: number;
  leadLength_ft?: number;
  bisector?: boolean;
  direction_deg?: number;
}

export interface ConductorRow {
  row: number;
  from: string;
  to: string;
  span_ft?: number;
  size: string;
  primary: number;
  neutral: number;
  transmission: number;
  communication: number;
  sag_ft?: number;
  tension_lb?: number;
}

export interface PoleSchedule {
  filename: string;
  sheetsSeen: { name: string; kind: SheetKind; rows: number }[];
  poles: PoleRow[];
  equipment: EquipmentRow[];
  guys: GuyRow[];
  conductors: ConductorRow[];
  issues: ScheduleIssue[];
}

// --------------------------------------------------------------- utilities

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

function pick(headers: string[], aliases: string[]): number {
  const n = headers.map(norm);
  for (const a of aliases) {
    const target = norm(a);
    const exact = n.indexOf(target);
    if (exact >= 0) return exact;
  }
  for (const a of aliases) {
    const target = norm(a);
    const partial = n.findIndex((h) => h.includes(target));
    if (partial >= 0) return partial;
  }
  return -1;
}

function num(v: string | undefined): number | undefined {
  if (v == null) return undefined;
  const cleaned = String(v).replace(/[^0-9eE+\-.]/g, "");
  if (!cleaned) return undefined;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function yes(v: string | undefined): boolean | undefined {
  if (!v) return undefined;
  const s = norm(v);
  if (["y", "yes", "true", "1"].includes(s)) return true;
  if (["n", "no", "false", "0"].includes(s)) return false;
  return undefined;
}

/** "17.4626, 78.3682" / "17.4626 N 78.3682 E" / "17 27 45N, 78 22 05E" */
export function parseLatLng(v: string): { lat: number; lng: number } | null {
  if (!v) return null;
  const raw = String(v).trim();
  const direct = parseGoogleMapsCoordinate(raw);
  if (direct.ok) return { lat: direct.lat, lng: direct.lng };
  // Support hemisphere-suffixed decimal pairs like "17.46 N 78.36 E" (without ever swapping lat/lng)
  const hemiMatch = raw.match(
    /^\s*([+-]?\d+(?:\.\d+)?)\s*([NSns])\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)\s*([EWew])\s*$/,
  );
  if (hemiMatch) {
    const lat = Number(hemiMatch[1]) * (/[sS]/.test(hemiMatch[2]!) ? -1 : 1);
    const lng = Number(hemiMatch[3]) * (/[wW]/.test(hemiMatch[4]!) ? -1 : 1);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

// Sheet names used by real pole-schedule workbooks, mapped to the section that
// knows how to read them. Checked before the generic keyword rules so tabs like
// "Cross Arm", "Bolt" or "Transformer" are imported instead of ignored.
const EQUIPMENT_SHEET_RE =
  /\b(bolt|cross ?arm|x ?arm|transformer|xfmr|arrest|fuse|cutout|street ?light|luminaire|insulator|riser|regulator|capacitor|recloser|switch|meter|equip)/i;
const GUY_SHEET_RE = /\b(guy|anchor)/i;
const CONDUCTOR_SHEET_RE = /\b(conductor|cable|wire|span|primary|secondary|neutral|communication|transmission)/i;

function classifySheet(name: string, headers: string[]): SheetKind {
  const n = norm(name);
  const h = headers.map(norm).join(" ");
  if (CONDUCTOR_SHEET_RE.test(n) || (h.includes("conductor from") && h.includes("conductor to"))) return "conductor";
  if (GUY_SHEET_RE.test(n) || h.includes("guy number")) return "guy";
  if (EQUIPMENT_SHEET_RE.test(n) || h.includes("equipment") || h.includes("equipents name") || h.includes("equpment size")) return "equipment";
  if (n.includes("pole") || h.includes("pole number")) return "pole";
  return "unknown";
}


// ------------------------------------------------------------- file → grids

export interface SheetGrid { name: string; headers: string[]; rows: string[][] }

async function readWorkbook(file: File): Promise<SheetGrid[]> {
  const XLSX = await import("xlsx");
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const out: SheetGrid[] = [];
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1, blankrows: false, raw: false, defval: "" });
    const rows = aoa.map((r) => r.map((c) => (c == null ? "" : String(c).trim())));
    // Skip leading fully-empty rows and use the first non-empty row as header.
    const firstIdx = rows.findIndex((r) => r.some((c) => c !== ""));
    if (firstIdx < 0) continue;
    const headers = rows[firstIdx];
    const body = rows.slice(firstIdx + 1).filter((r) => r.some((c) => c !== ""));
    out.push({ name, headers, rows: body });
  }
  return out;
}

async function readCsvGrids(file: File): Promise<SheetGrid[]> {
  const { parseCsv } = await import("./csv");
  const text = await file.text();
  // Support one CSV holding several sections separated by "# POLE" style
  // markers, as well as a plain single-section CSV.
  const blocks = text.split(/^\s*#+\s*(?=[A-Za-z])/m).filter((b) => b.trim());
  const grids: SheetGrid[] = [];
  if (blocks.length > 1) {
    for (const b of blocks) {
      const nl = b.indexOf("\n");
      const name = b.slice(0, nl).trim();
      const table = parseCsv(b.slice(nl + 1));
      if (table.headers.length) grids.push({ name, headers: table.headers, rows: table.rows });
    }
  } else {
    const table = parseCsv(text);
    grids.push({ name: file.name.replace(/\.[^.]+$/, ""), headers: table.headers, rows: table.rows });
  }
  return grids;
}

// ------------------------------------------------------------------- parse

export async function parsePoleSchedule(file: File): Promise<PoleSchedule> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const grids = ext === "csv" || ext === "txt" ? await readCsvGrids(file) : await readWorkbook(file);

  const schedule: PoleSchedule = {
    filename: file.name,
    sheetsSeen: [],
    poles: [], equipment: [], guys: [], conductors: [],
    issues: [],
  };

  for (const g of grids) {
    const kind = classifySheet(g.name, g.headers);
    schedule.sheetsSeen.push({ name: g.name, kind, rows: g.rows.length });
    if (kind === "unknown") {
      schedule.issues.push({ level: "warning", sheet: g.name, message: "Sheet not recognised as POLE, EQUIPMENT, GUY or CONDUCTOR — ignored." });
      continue;
    }
    if (kind === "pole") parsePoleSheet(g, schedule);
    if (kind === "equipment") parseEquipmentSheet(g, schedule);
    if (kind === "guy") parseGuySheet(g, schedule);
    if (kind === "conductor") parseConductorSheet(g, schedule);
  }

  if (!schedule.poles.length) {
    schedule.issues.push({ level: "error", sheet: file.name, message: "No pole records found. The workbook needs a POLE sheet with a POLE NUMBER column." });
  }
  // Duplicate pole numbers.
  const seen = new Map<string, number>();
  for (const p of schedule.poles) {
    const k = p.poleNumber.toUpperCase();
    if (seen.has(k)) {
      schedule.issues.push({ level: "error", sheet: "POLE", row: p.row, field: "POLE NUMBER", message: `Duplicate pole number "${p.poleNumber}" (also row ${seen.get(k)}).` });
    } else seen.set(k, p.row);
  }
  // Duplicate conductor runs between the same two poles.
  const spanSeen = new Map<string, number>();
  for (const c of schedule.conductors) {
    const k = [norm(c.from), norm(c.to)].sort().join("→");
    if (spanSeen.has(k)) {
      schedule.issues.push({ level: "warning", sheet: "CONDUCTOR", row: c.row, message: `Duplicate conductor run ${c.from}→${c.to} (also row ${spanSeen.get(k)}) — both will be built.` });
    } else spanSeen.set(k, c.row);
  }
  // Coordinates that collide exactly (a common copy/paste error).
  const posSeen = new Map<string, string>();
  for (const p of schedule.poles) {
    if (p.lat == null || p.lng == null) continue;
    const k = `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`;
    const prev = posSeen.get(k);
    if (prev) {
      schedule.issues.push({ level: "warning", sheet: "POLE", row: p.row, field: "POLE LOCATION", message: `Pole "${p.poleNumber}" shares the exact coordinates of "${prev}".` });
    } else posSeen.set(k, p.poleNumber);
  }
  return schedule;

}

function parsePoleSheet(g: SheetGrid, s: PoleSchedule) {
  const H = g.headers;
  const iNum = pick(H, ["pole number", "pole no", "pole id", "structure number", "id", "name", "tag"]);
  const iLoc = pick(H, ["pole location", "location", "coordinates", "google maps", "google maps coordinates", "lat long", "lat lng", "gps"]);
  const iLat = pick(H, ["latitude", "lat", "y lat"]);
  const iLng = pick(H, ["longitude", "lon", "lng", "long"]);
  const iX = pick(H, ["x", "x coordinate", "x coord", "easting"]);
  const iY = pick(H, ["y", "y coordinate", "y coord", "northing"]);
  const iH = pick(H, ["pole height ft", "pole height", "height ft", "height"]);
  const iC = pick(H, ["pole class", "class"]);
  const iM = pick(H, ["pole material", "material", "species"]);
  const iE = pick(H, ["ground elevation", "elevation ft", "elevation", "amsl"]);

  if (iNum < 0) {
    s.issues.push({ level: "error", sheet: g.name, message: "POLE sheet is missing a POLE NUMBER column." });
    return;
  }
  g.rows.forEach((r, i) => {
    const row = i + 1;
    const poleNumber = (r[iNum] ?? "").trim();
    if (!poleNumber) {
      s.issues.push({ level: "error", sheet: g.name, row, field: "POLE NUMBER", message: "Missing pole number — record cannot be placed." });
      return;
    }
    let lat: number | undefined;
    let lng: number | undefined;
    let coordError: string | undefined;
    const resolved = resolveRowCoordinates({
      combined: iLoc >= 0 ? r[iLoc] : undefined,
      latRaw: iLat >= 0 ? r[iLat] : undefined,
      lngRaw: iLng >= 0 ? r[iLng] : undefined,
      xRaw: iX >= 0 && iX !== iLng ? r[iX] : undefined,
      yRaw: iY >= 0 && iY !== iLat ? r[iY] : undefined,
    });
    if (resolved.error) {
      coordError = resolved.error;
      s.issues.push({ level: "error", sheet: g.name, row, field: "POLE LOCATION", message: `Pole "${poleNumber}": ${resolved.error}` });
    } else if (resolved.lat != null && resolved.lng != null) {
      lat = resolved.lat;
      lng = resolved.lng;
    } else {
      coordError = "Missing coordinates.";
      s.issues.push({ level: "error", sheet: g.name, row, field: "POLE LOCATION", message: `Pole "${poleNumber}" has no usable coordinates — it will not be placed on the map.` });
    }
    const height_ft = iH >= 0 ? num(r[iH]) : undefined;
    if (height_ft != null && (height_ft < 15 || height_ft > 200)) {
      s.issues.push({ level: "warning", sheet: g.name, row, field: "POLE HEIGHT", message: `Unusual pole height ${height_ft} ft for "${poleNumber}".` });
    }
    const extra: Record<string, string> = {};
    H.forEach((h, ci) => {
      if ([iNum, iLoc, iLat, iLng, iX, iY, iH, iC, iM, iE].includes(ci)) return;
      const v = (r[ci] ?? "").trim();
      if (h && v) extra[h] = v;
    });
    s.poles.push({
      row, poleNumber, lat, lng, height_ft,
      poleClass: iC >= 0 ? (r[iC] ?? "").trim() || undefined : undefined,
      material: iM >= 0 ? (r[iM] ?? "").trim() || undefined : undefined,
      elevation_ft: iE >= 0 ? num(r[iE]) : undefined,
      coordError,
      extra,
    });
  });
}

function parseEquipmentSheet(g: SheetGrid, s: PoleSchedule) {
  const H = g.headers;
  const iPole = pick(H, ["pole number", "pole no", "pole id", "pole"]);
  const iName = pick(H, ["equipments name", "equipents name", "equipment name", "equipment", "type", "name"]);
  const iDist = pick(H, ["pole top to equipment distance", "distance from pole top", "height from top", "distance"]);
  const iSize = pick(H, ["equpment size", "equipment size", "size material", "size"]);
  // Dedicated tabs ("Cross Arm", "Transformer", "Bolt", …) often have no name
  // column at all — the sheet name is the equipment type.
  const fallbackName = g.name.replace(/\s*(list|schedule|table|data)\s*$/i, "").trim();
  if (iName < 0 && !fallbackName) {
    s.issues.push({ level: "error", sheet: g.name, message: "EQUIPMENT sheet is missing an equipment name column." });
    return;
  }
  g.rows.forEach((r, i) => {
    const row = i + 1;
    const name = (iName >= 0 ? (r[iName] ?? "").trim() : "") || fallbackName;
    if (!name) {
      s.issues.push({ level: "error", sheet: g.name, row, message: "Equipment row has no name — cannot be placed." });
      return;
    }

    const sizeRaw = iSize >= 0 ? (r[iSize] ?? "").trim() : "";
    const raw: Record<string, string> = {};
    H.forEach((h, ci) => { const v = (r[ci] ?? "").trim(); if (h && v) raw[h] = v; });
    const dist = iDist >= 0 ? num(r[iDist]) : undefined;
    if (iDist >= 0 && dist == null) {
      s.issues.push({ level: "warning", sheet: g.name, row, field: "DISTANCE", message: `No pole-top distance for "${name}" — defaulting from equipment type.` });
    }
    s.equipment.push({
      row,
      poleNumber: iPole >= 0 ? (r[iPole] ?? "").trim() || undefined : undefined,
      name,
      distanceFromTop_ft: dist,
      size_ft: num(sizeRaw),
      material: /wood|steel|fiberglass|composite|concrete|aluminum/i.exec(sizeRaw)?.[0],
      raw,
    });
  });
}

function parseGuySheet(g: SheetGrid, s: PoleSchedule) {
  const H = g.headers;
  const iPole = pick(H, ["pole number", "pole no", "pole id", "pole"]);
  const iNum = pick(H, ["guy number", "guy id", "guy"]);
  const iDist = pick(H, ["pole top to guy distance", "distance from pole top", "height from top", "attachment height"]);
  const iLead = pick(H, ["lead length", "anchor to pole distance", "lead"]);
  const iBis = pick(H, ["bisector"]);
  const iDir = pick(H, ["direction", "bearing", "azimuth"]);
  g.rows.forEach((r, i) => {
    const row = i + 1;
    const guyNumber = iNum >= 0 ? (r[iNum] ?? "").trim() : `G${row}`;
    if (!guyNumber) {
      s.issues.push({ level: "error", sheet: g.name, row, message: "Guy row has no guy number." });
      return;
    }
    const lead = iLead >= 0 ? num(r[iLead]) : undefined;
    if (lead == null) {
      s.issues.push({ level: "warning", sheet: g.name, row, field: "LEAD LENGTH", message: `Guy "${guyNumber}" has no lead length — using 20 ft.` });
    }
    s.guys.push({
      row,
      poleNumber: iPole >= 0 ? (r[iPole] ?? "").trim() || undefined : undefined,
      guyNumber,
      distanceFromTop_ft: iDist >= 0 ? num(r[iDist]) : undefined,
      leadLength_ft: lead,
      bisector: iBis >= 0 ? yes(r[iBis]) : undefined,
      direction_deg: iDir >= 0 ? num(r[iDir]) : undefined,
    });
  });
}

function parseConductorSheet(g: SheetGrid, s: PoleSchedule) {
  const H = g.headers;
  const iFrom = pick(H, ["conductor from", "from pole", "from"]);
  const iTo = pick(H, ["conductor to", "to pole", "to"]);
  const iSpan = pick(H, ["span length", "span"]);
  const iSize = pick(H, ["size material", "conductor size", "size"]);
  const iP = pick(H, ["primary phases", "primary"]);
  const iN = pick(H, ["nuetral phases", "neutral phases", "neutral"]);
  const iT = pick(H, ["transmission phases", "transmission"]);
  const iC = pick(H, ["communication phases", "communication"]);
  const iSag = pick(H, ["sag"]);
  const iTen = pick(H, ["tension"]);
  if (iFrom < 0 || iTo < 0) {
    s.issues.push({ level: "error", sheet: g.name, message: "CONDUCTOR sheet needs CONDUCTOR FROM and CONDUCTOR TO columns." });
    return;
  }
  g.rows.forEach((r, i) => {
    const row = i + 1;
    const from = (r[iFrom] ?? "").trim();
    const to = (r[iTo] ?? "").trim();
    if (!from || !to) {
      s.issues.push({ level: "error", sheet: g.name, row, message: "Conductor row is missing a from/to pole reference." });
      return;
    }
    if (norm(from) === norm(to)) {
      s.issues.push({ level: "error", sheet: g.name, row, message: `Conductor connects "${from}" to itself.` });
      return;
    }
    const counts = {
      primary: (iP >= 0 ? num(r[iP]) : undefined) ?? 0,
      neutral: (iN >= 0 ? num(r[iN]) : undefined) ?? 0,
      transmission: (iT >= 0 ? num(r[iT]) : undefined) ?? 0,
      communication: (iC >= 0 ? num(r[iC]) : undefined) ?? 0,
    };
    if (counts.primary + counts.neutral + counts.transmission + counts.communication <= 0) {
      s.issues.push({ level: "error", sheet: g.name, row, message: `Conductor ${from}→${to} declares zero phases — nothing to build.` });
      return;
    }
    s.conductors.push({
      row, from, to,
      span_ft: iSpan >= 0 ? num(r[iSpan]) : undefined,
      size: (iSize >= 0 ? (r[iSize] ?? "").trim() : "") || "336 ACSR",
      ...counts,
      sag_ft: iSag >= 0 ? num(r[iSag]) : undefined,
      tension_lb: iTen >= 0 ? num(r[iTen]) : undefined,
    });
  });
}

// ------------------------------------------------------------------- build

export interface BuildResult {
  poles: PoleState[];
  spans: Span[];
  issues: ScheduleIssue[];
  stats: { poles: number; equipment: number; insulators: number; guys: number; conductors: number; endpoints: number };
}

const EQUIPMENT_KINDS: { test: RegExp; kind: AttachmentKind; height: number }[] = [
  { test: /cross ?arm|x ?arm/i, kind: "crossarm", height: 1.5 },
  { test: /transformer|xfmr|kva/i, kind: "transformer", height: 8 },
  { test: /arrest/i, kind: "arrester", height: 3 },
  { test: /fuse|cutout/i, kind: "fuse", height: 3 },
  { test: /regulator/i, kind: "regulator", height: 10 },
  { test: /street ?light|luminaire/i, kind: "streetlight", height: 4 },
  { test: /riser|conduit/i, kind: "riser", height: 6 },
  { test: /ground ?wire|earth/i, kind: "groundwire", height: 0 },
  { test: /insulator/i, kind: "insulator", height: 0.5 },
  { test: /tag/i, kind: "poletag", height: 8 },
  { test: /guy|anchor/i, kind: "guy", height: 2 },
];

const PHASE_LETTERS = ["A", "B", "C", "D", "E", "F"];

function mkAttachment(kind: AttachmentKind, name: string, heightFromTop: number, props: Record<string, string | number>): Attachment {
  return { id: uid(), kind, name, heightFromTop, rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props };
}

/** Great-circle distance in feet. */
function haversine_ft(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 20925721.8; // ft
  const t = Math.PI / 180;
  const dLat = (bLat - aLat) * t, dLng = (bLng - aLng) * t;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * t) * Math.cos(bLat * t) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Turn a parsed schedule into placed poles + wired spans.
 * Nothing is skipped silently: every unresolved reference produces an issue.
 */
export function buildScheduleDesign(schedule: PoleSchedule, opts: { startIndex?: number } = {}): BuildResult {
  const issues: ScheduleIssue[] = [];
  const startIndex = opts.startIndex ?? 0;

  // ---- poles
  const byNumber = new Map<string, { state: PoleState; src: PoleRow }>();
  const poles: PoleState[] = schedule.poles.map((p, i) => {
    const mat = (p.material ?? "").toLowerCase();
    const st: PoleState = {
      id: uid(),
      label: p.poleNumber,
      type: mat.includes("steel") ? "steel"
        : mat.includes("concrete") ? "concrete"
        : mat.includes("iron") ? "iron"
        : "wood",
      height_ft: p.height_ft ?? 40,
      poleClass: p.poleClass ? (/^\d+$/.test(p.poleClass) ? `Class ${p.poleClass}` : p.poleClass) : "Class 4",
      species: mat.includes("wood") ? "SP" : "SP",
      groundEmbed_ft: Math.max(5, Math.round(((p.height_ft ?? 40) / 10 + 2) * 2) / 2),
      gpsLat: p.lat, gpsLng: p.lng,
      sourceGpsLat: p.lat, sourceGpsLng: p.lng,
      sourceCrs: "EPSG:4326",
      layoutX_ft: (startIndex + i) * 200,
      layoutZ_ft: 0,
      attachments: [],
      ...(Object.keys(p.extra).length ? { attributes: { ...p.extra } } : {}),
      ...(p.elevation_ft != null ? { groundElevation_ft: p.elevation_ft, elevationSource: "manual" as const } : {}),
    };
    byNumber.set(p.poleNumber.toUpperCase(), { state: st, src: p });
    return st;
  });

  // Resolve a conductor pole reference: exact number → case-insensitive →
  // single-letter ordinal (A = first pole) → unresolved.
  const resolve = (ref: string): PoleState | null => {
    const hit = byNumber.get(ref.trim().toUpperCase());
    if (hit) return hit.state;
    const loose = [...byNumber.entries()].find(([k]) => k.replace(/[^A-Z0-9]/g, "") === ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""));
    if (loose) return loose[1].state;
    const m = /^([A-Z])$/i.exec(ref.trim());
    if (m) {
      const idx = m[1].toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < poles.length) return poles[idx];
    }
    const n = Number(ref);
    if (Number.isInteger(n) && n >= 1 && n <= poles.length) return poles[n - 1];
    return null;
  };

  // ---- how many endpoints each pole needs, from the conductor schedule
  const need = new Map<string, { primary: number; transmission: number; neutral: number; communication: number }>();
  const links: { row: ConductorRow; from: PoleState; to: PoleState }[] = [];
  for (const c of schedule.conductors) {
    const from = resolve(c.from);
    const to = resolve(c.to);
    if (!from || !to) {
      issues.push({
        level: "error", sheet: "CONDUCTOR", row: c.row,
        message: `Conductor ${c.from}→${c.to}: ${!from ? `pole "${c.from}"` : `pole "${c.to}"`} is not in the POLE sheet — conductor not created.`,
      });
      continue;
    }
    if (from.id === to.id) {
      issues.push({ level: "error", sheet: "CONDUCTOR", row: c.row, message: `Conductor ${c.from}→${c.to} resolves to the same pole.` });
      continue;
    }
    links.push({ row: c, from, to });
    for (const p of [from, to]) {
      const cur = need.get(p.id) ?? { primary: 0, transmission: 0, neutral: 0, communication: 0 };
      cur.primary = Math.max(cur.primary, c.primary);
      cur.transmission = Math.max(cur.transmission, c.transmission);
      cur.neutral = Math.max(cur.neutral, c.neutral);
      cur.communication = Math.max(cur.communication, c.communication);
      need.set(p.id, cur);
    }
  }

  // ---- equipment + guys per pole
  const equipFor = (poleNumber: string) =>
    schedule.equipment.filter((e) => !e.poleNumber || e.poleNumber.toUpperCase() === poleNumber.toUpperCase());
  const guysFor = (poleNumber: string) =>
    schedule.guys.filter((gy) => !gy.poleNumber || gy.poleNumber.toUpperCase() === poleNumber.toUpperCase());

  // Warn when a row targets a pole that doesn't exist.
  for (const e of schedule.equipment) {
    if (e.poleNumber && !resolve(e.poleNumber)) {
      issues.push({ level: "error", sheet: "EQUIPMENT", row: e.row, message: `Equipment "${e.name}" references unknown pole "${e.poleNumber}" — not placed.` });
    }
  }
  for (const gy of schedule.guys) {
    if (gy.poleNumber && !resolve(gy.poleNumber)) {
      issues.push({ level: "error", sheet: "GUY", row: gy.row, message: `Guy "${gy.guyNumber}" references unknown pole "${gy.poleNumber}" — not placed.` });
    }
  }

  let equipmentPlaced = 0;
  let insulatorsPlaced = 0;
  let guysPlaced = 0;
  let endpointCount = 0;
  const armSlots = new Map<string, { ref: string; phase: string; cls: ConductorClass }[]>();
  const boltRef = new Map<string, { neutral?: string; communication?: string }>();

  for (const p of poles) {
    const req = need.get(p.id) ?? { primary: 0, transmission: 0, neutral: 0, communication: 0 };
    const items = equipFor(p.label);
    const slots: { ref: string; phase: string; cls: ConductorClass }[] = [];

    let arm: Attachment | null = null;
    // Insulators listed explicitly in the schedule for this pole. They are kept
    // as their own objects and reused as arm positions so an explicit row never
    // produces a duplicate alongside a generated one.
    const explicitInsulators: Attachment[] = [];
    for (const e of items) {
      const match = EQUIPMENT_KINDS.find((k) => k.test.test(e.name));
      if (!match) {
        issues.push({ level: "warning", sheet: "EQUIPMENT", row: e.row, message: `Unknown equipment type "${e.name}" on ${p.label} — placed as a generic pole tag.` });
      }
      const kind = match?.kind ?? "poletag";
      const height = e.distanceFromTop_ft ?? match?.height ?? 3;
      if (height < 0 || height > p.height_ft) {
        issues.push({ level: "warning", sheet: "EQUIPMENT", row: e.row, message: `"${e.name}" attachment height ${height} ft is outside pole ${p.label} (${p.height_ft} ft).` });
      }
      if (kind === "crossarm") {
        const qty = Math.max(1, req.primary + req.transmission || 3);
        arm = mkAttachment("crossarm", e.name || "Crossarm", height, {
          size_ft: e.size_ft ?? 8, thickness_in: 4.75, material: e.material ?? "Wood",
          // Insulators are separate, individually selectable attachments; the
          // arm only advertises how many slots it offers and draws none itself.
          mountSide: "front", insulatorQty: 0, armSlots: qty, followRotation: 1,
          phaseSpacing_in: 30, armType: "Tangent",
          scheduleRow: e.row,
        });
        p.attachments.push(arm);
        equipmentPlaced++;
      } else if (kind === "insulator") {
        // Explicit insulator row: an independent object, mounted later.
        const ins = mkAttachment("insulator", e.name || "Insulator", height, {
          mount: "pole-side", mountSide: "front",
          type: "Pin", condition: "In service",
          scheduleRow: e.row,
          ...(e.material ? { material: e.material } : {}),
        });
        p.attachments.push(ins);
        explicitInsulators.push(ins);
        insulatorsPlaced++;
      } else {
        p.attachments.push(mkAttachment(kind, e.name, height, {
          mountSide: "front",
          ...(e.size_ft != null ? { size_ft: e.size_ft } : {}),
          ...(e.material ? { material: e.material } : {}),
          scheduleRow: e.row,
        }));
        equipmentPlaced++;
      }
    }

    // No crossarm listed but primaries exist → create one so conductors land
    // on real endpoints (reported, not silent).
    if (!arm && req.primary + req.transmission > 0) {
      const qty = req.primary + req.transmission;
      arm = mkAttachment("crossarm", `${qty}-phase Crossarm`, 1.5, {
        size_ft: 8, thickness_in: 4.75, material: "Wood", mountSide: "front",
        insulatorQty: 0, armSlots: qty, followRotation: 1,
        phaseSpacing_in: 30, armType: "Tangent", autoCreated: 1,
      });
      p.attachments.push(arm);
      issues.push({ level: "warning", sheet: "EQUIPMENT", message: `No crossarm listed for ${p.label}; one with ${qty} position(s) was created for the scheduled conductors.` });
    }

    if (arm) {
      const listed = explicitInsulators.length;
      const qty = Math.max(
        listed,
        Number(arm.props.armSlots) || Number(arm.props.insulatorQty) || 3,
      );
      // The arm always advertises as many slots as there are insulators on it.
      arm.props.armSlots = qty;
      for (let i = 0; i < qty; i++) {
        const phase = i < req.primary ? PHASE_LETTERS[i] ?? `P${i + 1}` : `T${i - req.primary + 1}`;
        const cls: ConductorClass = i < req.primary ? "primary" : "transmission";
        // One independent insulator object per position — own id, own props,
        // individually selectable and editable after import. Insulators listed
        // in the schedule are reused here instead of being duplicated.
        const existing = explicitInsulators[i];
        if (existing) {
          existing.heightFromTop = arm.heightFromTop;
          Object.assign(existing.props, {
            mount: "crossarm", crossarmId: arm.id, slot: i, phase,
            conductorClass: cls,
          });
          slots.push({ ref: `ins:${existing.id}`, phase, cls });
          continue;
        }
        const ins = mkAttachment("insulator", `Insulator ${i + 1}`, arm.heightFromTop, {
          mount: "crossarm", crossarmId: arm.id, slot: i, mountSide: "front", phase,
          conductorClass: cls, type: "Pin", condition: "In service",
        });
        p.attachments.push(ins);
        insulatorsPlaced++;
        slots.push({ ref: `ins:${ins.id}`, phase, cls });
      }
    } else {
      // Armless pole: pole-side insulators are still endpoints conductors can use.
      explicitInsulators.forEach((ins, i) => {
        const phase = PHASE_LETTERS[i] ?? `P${i + 1}`;
        ins.props.phase = phase;
        slots.push({ ref: `ins:${ins.id}`, phase, cls: "primary" });
      });
    }

    armSlots.set(p.id, slots);
    endpointCount += slots.length;

    const bolts: { neutral?: string; communication?: string } = {};
    if (req.neutral > 0) {
      const b = mkAttachment("ringbolt", "Neutral Bolt (Ring)", Math.min(p.height_ft - 2, (arm?.heightFromTop ?? 1.5) + 4), {
        boltClass: "neutral", phase: "N", mountSide: "front",
      });
      p.attachments.push(b);
      bolts.neutral = `ring:${b.id}`;
      endpointCount++;
    }
    if (req.communication > 0) {
      const b = mkAttachment("ringbolt", "Communication Bolt (Ring)", Math.min(p.height_ft - 2, (arm?.heightFromTop ?? 1.5) + 10), {
        boltClass: "communication", phase: "C", mountSide: "front",
      });
      p.attachments.push(b);
      bolts.communication = `ring:${b.id}`;
      endpointCount++;
    }
    boltRef.set(p.id, bolts);

    // guys
    for (const gy of guysFor(p.label)) {
      p.attachments.push(mkAttachment("guy", `Guy ${gy.guyNumber}`, gy.distanceFromTop_ft ?? 2, {
        guyNumber: gy.guyNumber,
        leadLength_ft: gy.leadLength_ft ?? 20,
        angle_deg: 45,
        direction_deg: gy.direction_deg ?? 0,
        bisector: gy.bisector ? "Yes" : "No",
        anchorType: "Expanding", anchorRodSize: "3/4\" x 8'", guyWireSize: "3/8\" EHS",
        tension_lb: 3000, offset_ft: 0,
        scheduleRow: gy.row,
      }));
      guysPlaced++;
    }
  }

  // ---- conductors
  const spans: Span[] = [];
  for (const { row: c, from, to } of links) {
    const fromSlots = armSlots.get(from.id) ?? [];
    const toSlots = armSlots.get(to.id) ?? [];
    const fromBolts = boltRef.get(from.id) ?? {};
    const toBolts = boltRef.get(to.id) ?? {};
    const length = c.span_ft
      ?? (from.gpsLat != null && to.gpsLat != null
        ? Math.round(haversine_ft(from.gpsLat, from.gpsLng!, to.gpsLat, to.gpsLng!))
        : 200);
    if (c.span_ft != null && from.gpsLat != null && to.gpsLat != null) {
      const geo = haversine_ft(from.gpsLat, from.gpsLng!, to.gpsLat, to.gpsLng!);
      if (geo > 0 && Math.abs(geo - c.span_ft) / Math.max(geo, 1) > 0.2) {
        issues.push({
          level: "warning", sheet: "CONDUCTOR", row: c.row,
          message: `Span ${c.from}→${c.to}: scheduled length ${c.span_ft} ft differs from coordinate distance ${Math.round(geo)} ft.`,
        });
      }
    }

    const push = (fromRef: string, toRef: string, cls: ConductorClass, phase: string) => {
      spans.push({
        id: uid(),
        fromPoleId: from.id, toPoleId: to.id,
        fromRef, toRef,
        conductorType: cls,
        size: c.size,
        sag_ft: c.sag_ft ?? 1.5,
        tension_lb: c.tension_lb ?? 3000,
        span_ft: length,
        color: conductorColor(c.size),
        phase,
      });
    };

    const pairClass = (cls: ConductorClass, count: number) => {
      const f = fromSlots.filter((s) => s.cls === cls);
      const t = toSlots.filter((s) => s.cls === cls);
      const n = Math.min(count, f.length, t.length);
      if (n < count) {
        issues.push({
          level: "error", sheet: "CONDUCTOR", row: c.row,
          message: `${cls} conductors ${c.from}→${c.to}: only ${n} of ${count} positions available (${from.label}: ${f.length}, ${to.label}: ${t.length}).`,
        });
      }
      for (let i = 0; i < n; i++) push(f[i].ref, t[i].ref, cls, f[i].phase);
    };

    pairClass("primary", c.primary);
    pairClass("transmission", c.transmission);
    for (let i = 0; i < c.neutral; i++) {
      if (fromBolts.neutral && toBolts.neutral) push(fromBolts.neutral, toBolts.neutral, "neutral", "N");
      else issues.push({ level: "error", sheet: "CONDUCTOR", row: c.row, message: `Neutral ${c.from}→${c.to}: no neutral bolt on both poles.` });
      if (i > 0) break; // one physical neutral bolt pair per pole
    }
    if (c.neutral > 1) {
      issues.push({ level: "warning", sheet: "CONDUCTOR", row: c.row, message: `${c.neutral} neutrals scheduled ${c.from}→${c.to}; one neutral conductor was created.` });
    }
    if (c.communication > 0) {
      if (fromBolts.communication && toBolts.communication) push(fromBolts.communication, toBolts.communication, "communication", "C");
      else issues.push({ level: "error", sheet: "CONDUCTOR", row: c.row, message: `Communication ${c.from}→${c.to}: no communication bolt on both poles.` });
    }
  }

  // Poles with no coordinates can't be shown on the map.
  const unplaced = poles.filter((p) => p.gpsLat == null);
  if (unplaced.length) {
    issues.push({ level: "warning", sheet: "POLE", message: `${unplaced.length} pole(s) have no coordinates and are laid out sequentially instead of geographically.` });
  }

  return {
    poles, spans, issues,
    stats: { poles: poles.length, equipment: equipmentPlaced, insulators: insulatorsPlaced, guys: guysPlaced, conductors: spans.length, endpoints: endpointCount },
  };
}
