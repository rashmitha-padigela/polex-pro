// User-supplied cable data. Stored per browser. Missing values stay null (never guessed).
export interface CustomCable {
  id: string; name: string; material: string | null; stranding: string | null; codeWord: string | null;
  diameter_in: number | null; weight_lb_per_ft: number | null; ratedStrength_lb: number | null; ampacity_A: number | null;
  source: string;
}
const KEY = "poleshight-custom-cables";
export function loadCustomCables(): CustomCable[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveCustomCables(c: CustomCable[]) { localStorage.setItem(KEY, JSON.stringify(c)); }
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

/** JSON ({source?, cables:[...]} or array) or CSV with headers name, material, stranding, codeWord, diameter_in, weight_lb_per_ft, ratedStrength_lb, ampacity_A. */
export function parseCableFile(text: string, fileName: string): CustomCable[] {
  const lower = fileName.toLowerCase(); let source = `Imported file ${fileName}`; let rows: Record<string, unknown>[];
  if (lower.endsWith(".json")) {
    const j = JSON.parse(text); const arr = Array.isArray(j) ? j : j?.cables;
    if (!Array.isArray(arr)) throw new Error("JSON must contain a \"cables\" list.");
    if (!Array.isArray(j) && typeof j.source === "string" && j.source.trim()) source = j.source.trim();
    rows = arr;
  } else if (lower.endsWith(".csv")) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error("CSV needs a header row and at least one cable.");
    const head = lines[0].split(",").map((h) => h.trim());
    rows = lines.slice(1).map((l) => { const c = l.split(","); return Object.fromEntries(head.map((h, i) => [h, c[i]?.trim()])); });
  } else throw new Error("Use a .json or .csv cable file.");
  const out = rows.map((r, i) => ({
    id: `cable-${Date.now().toString(36)}-${i}`, name: str(r.name ?? r.id) ?? "", material: str(r.material), stranding: str(r.stranding), codeWord: str(r.codeWord),
    diameter_in: num(r.diameter_in), weight_lb_per_ft: num(r.weight_lb_per_ft), ratedStrength_lb: num(r.ratedStrength_lb), ampacity_A: num(r.ampacity_A), source,
  })).filter((c) => c.name);
  if (!out.length) throw new Error("No cables with a name found. Expected columns: name, material, stranding, codeWord, diameter_in, weight_lb_per_ft, ratedStrength_lb, ampacity_A.");
  return out;
}

import type { ConductorSpec } from "@/lib/conductors";
export interface ResolvedCustomCable { spec?: ConductorSpec; missing: string[] }
/** Build a calculation spec from a loaded cable. Only file values are used; missing required ones are reported, never guessed. */
export function resolveCustomCable(name: string): ResolvedCustomCable | null {
  if (typeof window === "undefined") return null;
  const c = loadCustomCables().find((x) => x.name === name);
  if (!c) return null;
  const missing: string[] = [];
  if (c.weight_lb_per_ft == null) missing.push("weight_lb_per_ft");
  if (c.diameter_in == null) missing.push("diameter_in");
  if (c.ratedStrength_lb == null) missing.push("ratedStrength_lb");
  if (missing.length) return { missing };
  const m = (c.material ?? "").toUpperCase();
  const material: ConductorSpec["material"] = m.includes("ACSR") ? "ACSR" : m.includes("AAAC") ? "AAAC" : m.includes("AAC") ? "AAC" : m.includes("COPPER") || m === "CU" ? "Copper" : "ALUMINUM";
  return {
    missing,
    spec: {
      id: c.name, material, size: c.name, stranding: c.stranding ?? "", codeWord: c.codeWord ?? "",
      weight_lb_per_ft: c.weight_lb_per_ft as number, ratedStrength_lb: c.ratedStrength_lb as number,
      diameter_in: c.diameter_in as number, ampacity_A: c.ampacity_A ?? 0,
      dcResistance_ohm_per_ft: 0, acResistance_ohm_per_ft: 0, color: "#111827", colorName: "Custom",
    },
  };
}
