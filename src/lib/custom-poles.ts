// User-supplied wood pole table (e.g. from the user's own licensed copy of ANSI O5.1).
// Stored per browser. Missing values stay null (never guessed). No standard values are built in.
import * as XLSX from "xlsx";

export interface CustomPole {
  id: string;
  species: string | null;
  poleClass: string;
  length_ft: number;
  topCircumference_in: number | null;
  /** Circumference measured 6 ft from the butt (groundline reference), from the file. */
  circumference6ftFromButt_in: number | null;
  source: string;
}
const KEY = "poleshight-custom-poles";
export const POLES_EVT = "poleshight-poles-change";
export function loadCustomPoles(): CustomPole[] {
  if (typeof localStorage === "undefined") return [];
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveCustomPoles(p: CustomPole[]) {
  localStorage.setItem(KEY, JSON.stringify(p));
  window.dispatchEvent(new Event(POLES_EVT));
}

const norm = (h: unknown) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIASES: Record<string, string[]> = {
  species: ["species", "wood", "woodspecies"],
  poleClass: ["class", "poleclass"],
  length: ["lengthft", "length", "polelength", "polelengthft", "heightft"],
  top: ["topcircumferencein", "topcircumference", "topcirc", "topcircin", "circumferenceattop", "minimumtopcircumference"],
  six: ["circumference6ftfrombuttin", "circumference6ftfrombutt", "circ6ft", "circ6ftin", "circumference6ft", "sixftcirc", "groundlinecircumference", "groundlinecircumferencein"],
};
const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

/** Normalise class text: "4", "Class 4", "H1" -> "Class 4", "Class H1". */
export function normaliseClass(v: string): string {
  const t = v.trim().replace(/^class\s*/i, "");
  return `Class ${t.toUpperCase()}`;
}

/** Parse CSV / XLSX / XLS / JSON ({source?, poles:[...]}) pole table. */
export function parsePoleFile(data: ArrayBuffer | string, fileName: string): CustomPole[] {
  const lower = fileName.toLowerCase();
  let source = `Imported file ${fileName}`;
  let rows: Record<string, unknown>[];
  if (lower.endsWith(".json")) {
    const j = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
    const arr = Array.isArray(j) ? j : j?.poles;
    if (!Array.isArray(arr)) throw new Error('JSON must contain a "poles" list.');
    if (!Array.isArray(j) && typeof j.source === "string" && j.source.trim()) source = j.source.trim();
    rows = arr;
  } else if (lower.endsWith(".csv") || lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const wb = typeof data === "string" ? XLSX.read(data, { type: "string" }) : XLSX.read(data, { type: "array" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) throw new Error("The file has no data.");
    rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null });
  } else throw new Error("Use a .csv, .xlsx, .xls or .json pole table.");

  const pick = (r: Record<string, unknown>, key: string) => {
    for (const [h, v] of Object.entries(r)) if (ALIASES[key].includes(norm(h))) return v;
    return undefined;
  };
  const out: CustomPole[] = [];
  rows.forEach((r, i) => {
    const cls = text(pick(r, "poleClass"));
    const len = num(pick(r, "length"));
    if (!cls || len == null || len <= 0) return;
    const top = num(pick(r, "top")), six = num(pick(r, "six"));
    out.push({
      id: `pole-${Date.now().toString(36)}-${i}`,
      species: text(pick(r, "species")),
      poleClass: normaliseClass(cls), length_ft: len,
      topCircumference_in: top != null && top > 0 ? top : null,
      circumference6ftFromButt_in: six != null && six > 0 ? six : null,
      source,
    });
  });
  if (!out.length) throw new Error("No usable rows. Expected columns: species, class, length_ft, top_circumference_in, circumference_6ft_in (class and length are required).");
  return out;
}

/** Find the file entry matching a pole. Species compared case-insensitively; entries without species match any. */
export function findPoleEntry(species: string | undefined, poleClass: string, length_ft: number): CustomPole | null {
  const all = loadCustomPoles();
  const c = normaliseClass(poleClass);
  const m = all.filter((p) => p.poleClass === c && p.length_ft === length_ft);
  return m.find((p) => p.species && species && p.species.toLowerCase() === species.toLowerCase()) ?? m.find((p) => !p.species) ?? null;
}

/** Radii in feet for the 3D pole from file circumferences. Butt radius extends the file taper linearly (geometry only). */
export function poleRadiiFromEntry(e: CustomPole, total_ft: number): { top: number; bottom: number } | null {
  if (e.topCircumference_in == null) return null;
  const rTop = e.topCircumference_in / (2 * Math.PI) / 12;
  if (e.circumference6ftFromButt_in == null || total_ft <= 6) return { top: rTop, bottom: rTop };
  const r6 = e.circumference6ftFromButt_in / (2 * Math.PI) / 12;
  const bottom = rTop + (r6 - rTop) * (total_ft / (total_ft - 6));
  return { top: rTop, bottom: Math.max(bottom, rTop) };
}
