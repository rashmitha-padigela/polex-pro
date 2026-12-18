// RFC4180 CSV reader/writer plus dynamic column mapping to pole fields.
// No third-party dependency: the parser streams through the text once and is
// safe for very large files (100k+ rows).

import {
  resolveRowCoordinates,
  type CoordinateFormat,
} from "./coordinate-parse";

export interface CsvTable {
  headers: string[];
  rows: string[][];
  /** Rows that had a different column count than the header. */
  raggedRows: number[];
}

export function parseCsv(text: string, limit = Infinity): CsvTable {
  // Strip BOM.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const delimiter = sniffDelimiter(text);
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') { inQuotes = true; continue; }
    if (c === delimiter) { row.push(field); field = ""; continue; }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      if (rows.length > limit) break;
      continue;
    }
    field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }

  const headers = (rows.shift() ?? []).map((h) => h.trim());
  const raggedRows: number[] = [];
  rows.forEach((r, i) => { if (r.length !== headers.length) raggedRows.push(i); });
  return { headers, rows, raggedRows };
}

function sniffDelimiter(text: string): string {
  const line = text.slice(0, 4000).split(/\r?\n/)[0] ?? "";
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  let q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (!q && c in counts) counts[c]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] || ",";
}

export function buildCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n");
}

/** Read an Excel (.xlsx/.xls) or CSV/TSV file into a uniform CsvTable for column mapping. */
export async function parseSpreadsheetToCsvTable(file: File): Promise<CsvTable> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "xlsx" || ext === "xls") {
    const XLSX = await import("xlsx");
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) return { headers: [], rows: [], raggedRows: [] };
    const sheet = wb.Sheets[firstSheetName];
    if (!sheet) return { headers: [], rows: [], raggedRows: [] };
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, raw: false, defval: "" });
    const cleaned = aoa.map((r) => r.map((c) => (c == null ? "" : String(c).trim())));
    const firstIdx = cleaned.findIndex((r) => r.some((c) => c !== ""));
    if (firstIdx < 0) return { headers: [], rows: [], raggedRows: [] };
    const headers = (cleaned[firstIdx] ?? []).map((h) => h.trim());
    const rows = cleaned.slice(firstIdx + 1).filter((r) => r.some((c) => c !== ""));
    const raggedRows: number[] = [];
    rows.forEach((r, i) => { if (r.length !== headers.length) raggedRows.push(i); });
    return { headers, rows, raggedRows };
  }
  return parseCsv(await file.text());
}

// ---------------------------------------------------------------- field map

export type PoleField =
  | "poleNumber" | "height_ft" | "poleClass" | "material" | "crossArmHeight_ft"
  | "poleType" | "foundation" | "stay" | "guy" | "transformer" | "equipment"
  | "conductor" | "attachments" | "coordinates" | "x" | "y" | "lat" | "lng"
  | "elevation_ft" | "remarks";

export interface FieldDef {
  key: PoleField;
  label: string;
  numeric?: boolean;
  aliases: string[];
}

export const POLE_FIELDS: FieldDef[] = [
  { key: "poleNumber", label: "Pole Number", aliases: ["pole number", "poleno", "pole no", "pole_id", "poleid", "structure", "structure number", "id", "name", "tag"] },
  { key: "height_ft", label: "Pole Height (ft)", numeric: true, aliases: ["pole height", "height", "height_ft", "ht", "length"] },
  { key: "poleClass", label: "Pole Class", aliases: ["pole class", "class", "cls"] },
  { key: "material", label: "Pole Material", aliases: ["pole material", "material", "species", "type of pole"] },
  { key: "crossArmHeight_ft", label: "Cross Arm Height (ft)", numeric: true, aliases: ["cross arm height", "crossarm height", "xarm height", "crossarm_ht"] },
  { key: "poleType", label: "Pole Type", aliases: ["pole type", "structure type", "framing"] },
  { key: "foundation", label: "Foundation", aliases: ["foundation", "footing", "embedment", "setting depth"] },
  { key: "stay", label: "Stay Details", aliases: ["stay", "stay details", "stay wire"] },
  { key: "guy", label: "Guy Details", aliases: ["guy", "guy details", "anchor", "down guy"] },
  { key: "transformer", label: "Transformer Details", aliases: ["transformer", "xfmr", "transformer details", "kva"] },
  { key: "equipment", label: "Equipment Details", aliases: ["equipment", "equipment details", "devices"] },
  { key: "conductor", label: "Conductor Details", aliases: ["conductor", "conductor details", "cable", "wire"] },
  { key: "attachments", label: "Attachment Details", aliases: ["attachment", "attachments", "attachment details"] },
  { key: "coordinates", label: "Coordinates (Lat, Lng)", aliases: ["coordinates", "coordinate", "coord", "coords", "google maps", "google maps coordinates", "pole location", "location", "lat lng", "lat long", "lat, lng", "lat, long", "gps", "gps coordinates"] },
  { key: "x", label: "X Coordinate", numeric: true, aliases: ["x", "easting", "x coordinate", "x_coord", "e"] },
  { key: "y", label: "Y Coordinate", numeric: true, aliases: ["y", "northing", "y coordinate", "y_coord", "n"] },
  { key: "lat", label: "Latitude", numeric: true, aliases: ["lat", "latitude", "gps lat", "y_lat"] },
  { key: "lng", label: "Longitude", numeric: true, aliases: ["lon", "lng", "long", "longitude", "gps lng", "x_lon"] },
  { key: "elevation_ft", label: "Elevation", numeric: true, aliases: ["elevation", "elev", "ground elevation", "z", "amsl"] },
  { key: "remarks", label: "Remarks", aliases: ["remarks", "comment", "comments", "notes", "description"] },
];

export type ColumnMapping = Record<string, PoleField | "" | "custom">;

/** Identify which geographic coordinate format is mapped in the current table. */
export function detectCoordinateFormat(mapping: ColumnMapping): CoordinateFormat | "none" {
  const vals = new Set(Object.values(mapping));
  if (vals.has("coordinates")) return "combined";
  if (vals.has("lat") || vals.has("lng")) return "separate";
  if (vals.has("x") || vals.has("y")) return "xy";
  return "none";
}

/** Best-effort automatic mapping of CSV headers onto pole fields. */
export function autoMapColumns(headers: string[]): ColumnMapping {
  const map: ColumnMapping = {};
  const used = new Set<PoleField>();
  for (const h of headers) {
    const norm = h.trim().toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ");
    let hit: PoleField | "" = "";
    for (const def of POLE_FIELDS) {
      if (used.has(def.key)) continue;
      if (def.aliases.includes(norm) || norm === def.label.toLowerCase()) { hit = def.key; break; }
    }
    if (!hit) {
      for (const def of POLE_FIELDS) {
        if (used.has(def.key)) continue;
        if (def.aliases.some((a) => norm.startsWith(a + " ") || norm === a)) { hit = def.key; break; }
      }
    }
    if (hit) used.add(hit);
    map[h] = hit || "custom";
  }
  return map;
}

export interface CsvPoleRecord {
  rowIndex: number;
  poleNumber?: string;
  height_ft?: number;
  poleClass?: string;
  material?: string;
  crossArmHeight_ft?: number;
  poleType?: string;
  foundation?: string;
  stay?: string;
  guy?: string;
  transformer?: string;
  equipment?: string;
  conductor?: string;
  attachments?: string;
  x?: number;
  y?: number;
  lat?: number;
  lng?: number;
  elevation_ft?: number;
  remarks?: string;
  /** Original combined coordinate string when imported from a Google Maps column. */
  rawCoordinates?: string;
  /** Coordinate format detected for this row. */
  coordFormat?: CoordinateFormat;
  /** Row-level coordinate validation error, when coordinates are invalid or incomplete. */
  coordError?: string;
  custom: Record<string, string>;
}

export function mapRows(
  table: CsvTable,
  mapping: ColumnMapping,
  opts?: { crs?: string },
): CsvPoleRecord[] {
  const out: CsvPoleRecord[] = [];
  const numeric = new Set(POLE_FIELDS.filter((f) => f.numeric).map((f) => f.key));
  const coordFields = new Set<PoleField>(["coordinates", "lat", "lng", "x", "y"]);
  const mappedTargets = new Set(Object.values(mapping));
  const hasAnyCoordMapping =
    mappedTargets.has("coordinates") ||
    mappedTargets.has("lat") ||
    mappedTargets.has("lng") ||
    mappedTargets.has("x") ||
    mappedTargets.has("y");

  table.rows.forEach((row, rowIndex) => {
    const rec: CsvPoleRecord = { rowIndex, custom: {} };
    let combinedRaw = "";
    let latRaw = "";
    let lngRaw = "";
    let xRaw = "";
    let yRaw = "";

    table.headers.forEach((h, i) => {
      const target = mapping[h];
      const raw = (row[i] ?? "").trim();
      if (!target) return;
      if (target === "custom") { if (raw) rec.custom[h] = raw; return; }
      if (!raw) return;
      if (coordFields.has(target)) {
        if (target === "coordinates") combinedRaw = raw;
        else if (target === "lat") latRaw = raw;
        else if (target === "lng") lngRaw = raw;
        else if (target === "x") xRaw = raw;
        else if (target === "y") yRaw = raw;
        return;
      }
      const bag = rec as unknown as Record<string, unknown>;
      if (numeric.has(target)) {
        const n = parseFloat(raw.replace(/[^0-9eE+\-.]/g, ""));
        if (Number.isFinite(n)) bag[target] = n;
      } else {
        bag[target] = raw;
      }
    });

    if (combinedRaw) rec.rawCoordinates = combinedRaw;
    if (combinedRaw || latRaw || lngRaw || xRaw || yRaw) {
      const resolved = resolveRowCoordinates({
        combined: combinedRaw,
        latRaw,
        lngRaw,
        xRaw,
        yRaw,
        crs: opts?.crs,
      });
      if (resolved.lat != null) rec.lat = resolved.lat;
      if (resolved.lng != null) rec.lng = resolved.lng;
      if (resolved.x != null) rec.x = resolved.x;
      if (resolved.y != null) rec.y = resolved.y;
      if (resolved.format) rec.coordFormat = resolved.format;
      if (resolved.error) rec.coordError = resolved.error;
    } else if (hasAnyCoordMapping && (Object.keys(rec).length > 2 || Object.keys(rec.custom).length)) {
      rec.coordError = "Empty coordinate value.";
    }

    if (Object.keys(rec).length > 2 || Object.keys(rec.custom).length) out.push(rec);
  });
  return out;
}
