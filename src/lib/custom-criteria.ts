import { useEffect, useState } from "react";
import type { LoadCaseSpec } from "@/lib/nesc/load-cases";
// User-supplied loading criteria sets. Stored per browser. Missing values stay null (never guessed).
export interface CriteriaCase {
  label: string;
  radialIce_in: number | null;
  wind_psf: number | null;
  temperature_F: number | null;
  kConstant_lbft: number | null;
}
export interface CriteriaSet { id: string; name: string; source: string; cases: CriteriaCase[]; }
const KEY = "poleshight-custom-criteria";

export function loadCriteriaSets(): CriteriaSet[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveCriteriaSets(s: CriteriaSet[]) { localStorage.setItem(KEY, JSON.stringify(s)); window.dispatchEvent(new Event("poleshight-criteria-change")); }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** Parse a criteria file (JSON: {name, source, cases:[{label, radialIce_in, wind_psf, temperature_F, kConstant_lbft}]} or CSV with those headers). */
export function parseCriteriaFile(text: string, fileName: string): CriteriaSet {
  const base = fileName.replace(/\.[^.]+$/, "");
  let name = base, source = `Imported file ${fileName}`; let rows: Record<string, unknown>[] = [];
  if (fileName.toLowerCase().endsWith(".json")) {
    const j = JSON.parse(text);
    const arr = Array.isArray(j) ? j : j?.cases;
    if (!Array.isArray(arr)) throw new Error("JSON must contain a \"cases\" list.");
    if (!Array.isArray(j)) { if (typeof j.name === "string" && j.name.trim()) name = j.name.trim(); if (typeof j.source === "string" && j.source.trim()) source = j.source.trim(); }
    rows = arr;
  } else if (fileName.toLowerCase().endsWith(".csv")) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error("CSV needs a header row and at least one case.");
    const head = lines[0].split(",").map((h) => h.trim());
    rows = lines.slice(1).map((l) => { const c = l.split(","); return Object.fromEntries(head.map((h, i) => [h, c[i]?.trim()])); });
  } else throw new Error("Use a .json or .csv criteria file.");
  const cases = rows.map((r, i) => ({
    label: String(r.label ?? r.name ?? "").trim() || `Case ${i + 1}`,
    radialIce_in: num(r.radialIce_in), wind_psf: num(r.wind_psf),
    temperature_F: num(r.temperature_F), kConstant_lbft: num(r.kConstant_lbft),
  }));
  if (!cases.length) throw new Error("No load cases found.");
  if (cases.every((c) => c.radialIce_in == null && c.wind_psf == null && c.temperature_F == null)) throw new Error("No ice, wind or temperature values found. Expected columns: label, radialIce_in, wind_psf, temperature_F, kConstant_lbft.");
  return { id: `crit-${Date.now().toString(36)}`, name, source, cases };
}

// ---- Active criteria case (drives sag & clearance in place of built-in NESC cases) ----
export interface ActiveCriteria { setId: string; caseIndex: number }
const ACTIVE_KEY = "poleshight-active-criteria";
const EVT = "poleshight-criteria-change";
export function getActiveCriteria(): ActiveCriteria | null {
  try { const v = JSON.parse(localStorage.getItem(ACTIVE_KEY) ?? "null"); return v && typeof v.setId === "string" ? v : null; } catch { return null; }
}
export function setActiveCriteria(a: ActiveCriteria | null) {
  if (a) localStorage.setItem(ACTIVE_KEY, JSON.stringify(a)); else localStorage.removeItem(ACTIVE_KEY);
  window.dispatchEvent(new Event(EVT));
}
export type ResolvedCriteria = { label: string; source: string; spec?: LoadCaseSpec; missing: string[] };
/** Resolve the active case to a LoadCaseSpec. Any missing value blocks it — never guessed. */
export function resolveActiveCriteria(): ResolvedCriteria | null {
  const a = getActiveCriteria(); if (!a) return null;
  const set = loadCriteriaSets().find((s) => s.id === a.setId); const c = set?.cases[a.caseIndex];
  if (!set || !c) return null;
  const missing = (["radialIce_in", "wind_psf", "temperature_F", "kConstant_lbft"] as const).filter((k) => c[k] == null);
  const label = `${set.name} · ${c.label}`;
  if (missing.length) return { label, source: set.source, missing };
  return { label, source: set.source, missing, spec: {
    id: "medium", label, radialIce_in: c.radialIce_in!, wind_psf: c.wind_psf!,
    wind_mph: Math.round(Math.sqrt(c.wind_psf! / 0.00256)), temperature_F: c.temperature_F!,
    kConstant_lbft: c.kConstant_lbft!, rule: `Loaded criteria file · ${set.source}`,
  } };
}
export function useActiveCriteria(): ResolvedCriteria | null {
  const [v, setV] = useState<ResolvedCriteria | null>(null);
  useEffect(() => {
    const f = () => setV(resolveActiveCriteria()); f();
    window.addEventListener(EVT, f); window.addEventListener("storage", f);
    return () => { window.removeEventListener(EVT, f); window.removeEventListener("storage", f); };
  }, []);
  return v;
}
