// Structural analysis exchange (.spida / .calc JSON) project import.
// Reads only values present in the file; missing pole length rejects the
// import, other missing values are reported rather than invented.
import type { Attachment, AttachmentKind, ConductorClass, PoleState, PoleType, Span } from "@/components/pole-designer/types";

export interface SpidaImportResult { poles: PoleState[]; spans: Span[]; warnings: string[]; projectName?: string; source: unknown }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);

/** Measurement {unit,value} or plain number (assumed in the file's stated unit) → feet. */
export function toFeet(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  const o = obj(v); if (!o || typeof o.value !== "number" || !Number.isFinite(o.value)) return undefined;
  const u = String(o.unit ?? "").toUpperCase();
  if (u === "METRE" || u === "METER" || u === "M") return o.value / 0.3048;
  if (u === "FOOT" || u === "FEET" || u === "FT") return o.value;
  if (u === "INCH" || u === "IN") return o.value / 12;
  if (u === "CENTIMETRE" || u === "CM") return o.value / 30.48;
  return undefined;
}
const toLbf = (v: unknown): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  const o = obj(v); if (!o || typeof o.value !== "number") return undefined;
  const u = String(o.unit ?? "").toUpperCase();
  if (u === "POUND_FORCE" || u === "LBF") return o.value;
  if (u === "NEWTON" || u === "N") return o.value * 0.224809;
  if (u === "KILONEWTON" || u === "KN") return o.value * 224.809;
  return undefined;
};

export function isSpidaDocument(raw: unknown): boolean {
  const o = obj(raw); if (!o) return false;
  const schema = String(o.schema ?? "");
  return /spidacalc/i.test(schema) || (Array.isArray(o.leads) && o.leads.some((l) => Array.isArray(obj(l)?.locations)));
}

const KIND: Array<[RegExp, AttachmentKind]> = [
  [/cross.?arm/i, "crossarm"], [/insulator/i, "insulator"], [/transformer/i, "transformer"], [/guy|anchor/i, "guy"],
  [/arrester/i, "arrester"], [/fuse|cutout/i, "fuse"], [/regulator/i, "regulator"], [/street.?light|luminaire/i, "streetlight"],
  [/riser/i, "riser"], [/ground/i, "groundwire"], [/tag/i, "poletag"],
];
const kindOf = (t: string): AttachmentKind | null => KIND.find(([r]) => r.test(t))?.[1] ?? null;
const materialOf = (v: unknown): PoleType => { const s = String(v ?? "").toLowerCase(); return s.includes("concrete") ? "concrete" : s.includes("steel") ? "steel" : s.includes("iron") ? "iron" : "wood"; };
const conductorOf = (v: unknown): ConductorClass => {
  const s = String(v ?? "").toLowerCase();
  if (s.includes("neutral")) return "neutral"; if (s.includes("secondary") || s.includes("service")) return "secondary";
  if (s.includes("comm") || s.includes("telco") || s.includes("catv") || s.includes("fiber")) return "communication";
  if (s.includes("transmission")) return "transmission"; return "primary";
};
const COLORS: Record<ConductorClass, string> = { primary: "#d97706", secondary: "#2563eb", neutral: "#6b7280", communication: "#16a34a", transmission: "#dc2626" };

function haversineFt(a: [number, number], b: [number, number]) {
  const R = 20902231, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function parseSpidaProject(text: string): SpidaImportResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("Not a valid structural analysis exchange file: the content is not JSON."); }
  if (!isSpidaDocument(raw)) throw new Error("Not a structural analysis exchange project: no project schema or lead/location structure found.");
  const doc = raw as Obj; const warnings: string[] = [];
  const poles: PoleState[] = []; const pending: Array<{ id: string; from: string; to?: string; toLabel?: string; w: Obj }> = [];
  const ids = new Set<string>(); let prev: [number, number] | null = null; let x = 0;
  arr(doc.leads).forEach((lead, li) => arr(obj(lead)?.locations).forEach((locRaw, i) => {
    const loc = obj(locRaw) ?? {}; const label = str(loc.label) ?? `Location ${li + 1}.${i + 1}`;
    const designs = arr(loc.designs).map(obj).filter(Boolean) as Obj[];
    const design = designs.find((d) => /recommend|proposed/i.test(String(d.layerType ?? d.label))) ?? designs[0];
    const st = obj(design?.structure); const pole = obj(st?.pole);
    if (!st || !pole) { warnings.push(`${label}: no pole structure — location skipped.`); return; }
    const ci = obj(pole.clientItem) ?? {};
    const height = toFeet(ci.height ?? pole.length);
    if (!(height && height > 0)) throw new Error(`${label}: pole length is missing or uses an unsupported unit. No project data was changed.`);
    let id = str(pole.id) ?? str(loc.id) ?? crypto.randomUUID(); if (ids.has(id)) id = `${id}-${poles.length}`; ids.add(id);
    let embed = toFeet(pole.setDepth ?? ci.setDepth);
    if (!(embed != null && embed >= 0 && embed < height)) { embed = Math.round((height * 0.1 + 2) * 100) / 100; warnings.push(`${label}: setting depth not in file; standard 10% + 2 ft embedment used.`); }
    const coords = arr(obj(loc.geographicCoordinate)?.coordinates) as number[];
    const gps: [number, number] | null = coords.length >= 2 && coords.every(Number.isFinite) ? [coords[0], coords[1]] : null;
    if (!gps) warnings.push(`${label}: no geographic coordinates.`);
    if (gps && prev) x += haversineFt(prev, gps); else if (poles.length && !gps) x += 150;
    if (gps) prev = gps;
    const atts: Attachment[] = [];
    const above = height - embed;
    const add = (list: unknown, fallback: AttachmentKind | null) => arr(list).forEach((aRaw) => {
      const a = obj(aRaw); if (!a) return; const aci = obj(a.clientItem) ?? {};
      const type = String(a.type ?? aci.type ?? aci.description ?? a.description ?? "");
      const kind = kindOf(type) ?? fallback;
      if (!kind) { warnings.push(`${label}: unrecognised equipment "${type || "untyped"}" preserved in source only.`); return; }
      const h = toFeet(a.attachmentHeight ?? a.height);
      if (h == null) { warnings.push(`${label}: ${kind} without attachment height skipped.`); return; }
      const aid = str(a.id) ?? crypto.randomUUID();
      const props: Record<string, string | number> = {};
      for (const [k, v] of Object.entries({ ...aci, externalId: a.externalId })) if (typeof v === "string" || typeof v === "number") props[k] = v;
      atts.push({ id: atts.some((t) => t.id === aid) ? `${aid}-${atts.length}` : aid, kind, name: str(a.description) ?? str(aci.size) ?? type ?? kind,
        heightFromTop: Math.max(0, above - h), rotation_deg: typeof a.direction === "number" ? a.direction : 0, tilt_deg: 0, mountingAngle_deg: 0, props });
    });
    add(st.crossArms, "crossarm"); add(st.insulators, "insulator"); add(st.equipments, null); add(st.guys, "guy"); add(st.anchors, "guy");
    for (const wRaw of arr(st.wires)) { const w = obj(wRaw); if (w) pending.push({ id: str(w.id) ?? crypto.randomUUID(), from: id, to: str(w.connectionId), toLabel: str(w.connectionLabel), w }); }
    poles.push({ id, label, type: materialOf(ci.materialCategory ?? ci.material), height_ft: height, poleClass: str(ci.classOfPole) ?? "", ...(str(ci.species) ? { species: str(ci.species) } : {}),
      groundEmbed_ft: embed, ...(gps ? { gpsLat: gps[1], gpsLng: gps[0] } : {}), ...(toFeet(pole.groundElevation) != null ? { groundElevation_ft: toFeet(pole.groundElevation) } : {}),
      attachments: atts, layoutX_ft: x, attributes: { sourceFormat: "spida", ...(str(pole.externalId) ? { externalId: str(pole.externalId)! } : {}) } } as PoleState);
  }));
  if (!poles.length) throw new Error("The file has no poles that can be restored.");
  const byLabel = new Map(poles.map((p) => [p.label, p.id])); const spans: Span[] = []; const seen = new Set<string>();
  for (const p of pending) {
    const to = (p.to && ids.has(p.to) ? p.to : undefined) ?? (p.toLabel ? byLabel.get(p.toLabel) : undefined);
    if (!to || to === p.from) { warnings.push(`Wire ${p.id}: far end not in file — kept as reference only.`); continue; }
    const key = [p.from, to].sort().join("|") + "|" + p.id.replace(/-\d+$/, "");
    if (seen.has(key) || spans.some((s) => s.id === p.id && s.fromPoleId === to)) continue; seen.add(key);
    const cls = conductorOf(p.w.usageGroup ?? p.w.type); const ci = obj(p.w.clientItem) ?? {};
    const len = toFeet(p.w.spanLength);
    spans.push({ id: spans.some((s) => s.id === p.id) ? `${p.id}-${spans.length}` : p.id, fromPoleId: p.from, toPoleId: to, fromRef: "top", toRef: "top",
      conductorType: cls, size: str(ci.size) ?? str(ci.description) ?? "", sag_ft: 0, tension_lb: toLbf(p.w.tension) ?? 0, span_ft: len ?? 0, color: COLORS[cls], sagAuto: true });
    if (len == null) warnings.push(`Wire ${p.id}: span length not in file.`);
  }
  return { poles, spans, warnings, projectName: str(doc.label), source: raw };
}
