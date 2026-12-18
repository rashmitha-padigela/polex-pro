// Interprets the documented records of a line-design backup archive into
// POLE X PRO poles/spans. Only values present in the archive are used; any
// value that cannot be decoded is reported, never invented. The archive
// itself is preserved untouched for export.
import proj4 from "proj4";
import type { Attachment, ConductorClass, PoleState, Span } from "@/components/pole-designer/types";
import { latin1, type BakArchive } from "./container";
import { lookupStandardConductor } from "@/lib/catalogs/standard-conductors";
import { CONDUCTOR_LIBRARY } from "@/lib/conductors";
import { GEN_ZONES } from "./generate";

export interface BakPi { x: number; y: number; z: number }
export interface BakStructure { index: number; file: string; name: string; station_ft: number; label: string }
export interface BakSection { wireFile: string; fromIndex: number; toIndex: number; length_ft?: number; raw: string }
export interface BakProject { pis: BakPi[]; crs?: { zone: string; name: string; epsg?: string }; structures: BakStructure[]; sections: BakSection[]; warnings: string[] }

const M_TO_FT = 1 / 0.3048;
// NAD83 state plane zones in US survey feet, keyed by the archive's zone code.
const ZONES: Record<string, { epsg: string; def: string }> = {
  ...Object.fromEntries(Object.entries(GEN_ZONES).map(([k, z]) => [k, { epsg: z.epsg, def: z.def }])),
  "4204": { epsg: "EPSG:2278", def: "+proj=lcc +lat_0=27.8333333333333 +lon_0=-99 +lat_1=30.2833333333333 +lat_2=28.3833333333333 +x_0=600000 +y_0=3999999.9998984 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs" },
};

const text = (a: BakArchive, ext: string) => { const e = a.entries.find((x) => x.ext === ext); return e ? latin1(e.payload) : undefined; };
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function readBakProject(a: BakArchive): BakProject {
  const warnings: string[] = [];
  const num = text(a, "num"), don = text(a, "don");
  if (!don) throw new Error("Backup archive has no project (.don) record; nothing to restore.");
  const pis: BakPi[] = []; let crs: BakProject["crs"];
  if (num) {
    const L = num.split(/\r?\n/); const i = L.findIndex((l) => /number of PI points/i.test(l));
    const n = i >= 0 ? parseInt(L[i], 10) : 0;
    for (let k = 0; k < n; k++) { const t = L[i + 1 + k * 2]?.trim().split(/\s+/).map(Number); if (t && t.length >= 3 && t.slice(0, 3).every(Number.isFinite)) pis.push({ x: t[0], y: t[1], z: t[2] }); }
    const c = L.find((l) => /^'nad83'/i.test(l.trim()))?.match(/'([^']*)'/g)?.map((s) => s.slice(1, -1));
    if (c) crs = { zone: c[1], name: c[2], epsg: ZONES[c[1]]?.epsg };
  } else warnings.push("No alignment (.num) record: structures have stations but no coordinates.");
  const L = don.split(/\r?\n/);
  const nStr = parseInt(L.find((l) => /;#\s*structures/.test(l)) ?? "0", 10);
  const structures: BakStructure[] = [];
  for (let i = 0; i < L.length && structures.length < nStr; i++) {
    if (!/;orientation,station/.test(L[i + 1] ?? "")) continue;
    const t = L[i + 1].split(";")[0].trim().split(/\s+/).map(Number);
    const r = L.findIndex((l, k) => k > i + 1 && /variable parts resolve list/.test(l));
    const label = r > 0 ? (L[r + 2] ?? "").trim() : "";
    structures.push({ index: structures.length, file: L[i].trim(), name: base(L[i].trim()), station_ft: t[1], label: label || `Structure ${structures.length + 1}` });
  }
  if (structures.length !== nStr) warnings.push(`Project lists ${nStr} structures; ${structures.length} could be read.`);
  const sections: BakSection[] = [];
  for (let i = 0; i < L.length - 1; i++) {
    if (!/\.wir$/i.test(L[i].trim()) || !/'' /.test(L[i + 1])) continue;
    const t = L[i + 1].trim().split(/\s+/).map(Number);
    sections.push({ wireFile: base(L[i].trim()), fromIndex: t[13] - 1, toIndex: t[14] - 1, length_ft: Number.isFinite(t[11]) ? t[11] : undefined, raw: L[i + 1].trim() });
  }
  return { pis, crs, structures, sections, warnings };
}

/** Point at a station along the PI polyline (station 0 = first PI). */
export function stationPoint(pis: BakPi[], station: number): { x: number; y: number; z?: number; bearing: number } | null {
  if (pis.length < 2 || !Number.isFinite(station)) return null;
  let run = 0;
  for (let i = 0; i < pis.length - 1; i++) {
    const a = pis[i], b = pis[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y);
    if (station <= run + len + 1e-6 || i === pis.length - 2) {
      if (station > run + len + 1e-6) return null;
      const f = len ? (station - run) / len : 0;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: f < 1e-9 ? a.z : f > 1 - 1e-9 ? b.z : undefined, bearing: (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI };
    }
    run += len;
  }
  return null;
}

/** Pole length / setting depth from the embedded steel/wood pole property record (metres in file). */
function poleGeometry(a: BakArchive, s: BakStructure): { height?: number; embed?: number; type: PoleState["type"]; prop?: string; topAttach?: number; stick?: boolean } {
  const e = a.entries.find((x) => x.name === s.name); const t = e ? latin1(e.payload) : "";
  const steel = t.match(/Steel Pole Connectivity[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*\n([^\n]+)/);
  if (steel) {
    const prop = steel[1].trim();
    const rec = t.match(new RegExp(`'${prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}' '[^']*' '[^']*' '[^']*'\\s+([\\d.eE+-]+)[^\\n]*\\n\\s*(\\d+) ; # tubes\\n([^\\n]+)`));
    if (rec) {
      const embed = Number(rec[1]) * M_TO_FT; const tubes = Number(rec[2]);
      const len = rec[3].trim().split(/\s+/).map(Number)[0] * M_TO_FT;
      if (tubes === 1 && len > 0) return { height: len, embed, type: "steel", prop };
    }
    return { type: "steel", prop };
  }
  // Attachment-only (stick) model: line 4 records pole length and setting depth in feet;
  // attachment Z values are distances below the pole top.
  const head = t.split(/\r?\n/)[4]?.trim().split(/\s+/).map(Number) ?? [];
  if (head.length >= 2 && head[0] > 0 && head[1] >= 0 && head[1] < head[0]) return { type: "steel", height: head[0], embed: head[1], stick: true };
  // Fallback when the header carries no length: highest attachment Z in feet.
  const zs = [...t.matchAll(/^\s*-?[\d.]+\s+(-?[\d.]+)\s+-?[\d.]+\s+'UNDEF'/gm)].map((m) => Number(m[1])).filter(Number.isFinite);
  return { type: "steel", topAttach: zs.length ? Math.max(...zs) : undefined };
}

/** Structural components read from a structure model: crossarms, insulators, guys/anchors, phase attachments. */
export function structureComponents(a: BakArchive, s: BakStructure, aboveFt: number): { attachments: Attachment[]; attrs: Record<string, string | number>; notes: string[] } {
  const e = a.entries.find((x) => x.name === s.name); const t = e ? latin1(e.payload) : "";
  const L = t.split(/\r?\n/); const out: Attachment[] = []; const attrs: Record<string, string | number> = {}; const notes: string[] = [];
  const att = (kind: Attachment["kind"], name: string, h: number, props: Attachment["props"], rot = 0): Attachment =>
    ({ id: `${s.index}-${kind}-${out.length}`, kind, name, heightFromTop: Math.round(h * 100) / 100, rotation_deg: rot, tilt_deg: 0, mountingAngle_deg: 0, props: { ...props, sourceFormat: "bak" } });
  // Relative attachment labels on the pole: distance below top in metres.
  const rel: Record<string, number> = {};
  const ri = L.findIndex((l) => /Relative Attachment Labels/.test(l));
  if (ri >= 0) { const n = parseInt(L[ri], 10); for (let k = 0; k < n; k++) { const lab = L[ri + 1 + k * 5]?.trim().replace(/'/g, ""); const z = Number(L[ri + 4 + k * 5]?.trim().split(/\s+/)[2]); if (lab && Number.isFinite(z)) rel[lab] = z * M_TO_FT; } }
  const xi = L.findIndex((l) => /; X-Arm Connectivity/.test(l));
  if (xi >= 0 && parseInt(L[xi], 10) > 0) {
    const prop = L[xi + 4]?.trim() ?? ""; const n = parseInt(L[xi + 7], 10); const pts: { lab: string; d: number }[] = [];
    for (let k = 0; k < n; k++) { const m = L[xi + 8 + k]?.match(/'([^']*)'\s+'[^']*'\s+([-\d.eE+]+)/); if (m) pts.push({ lab: m[1], d: Number(m[2]) * M_TO_FT }); }
    const len = Math.max(0, ...pts.map((p) => p.d)); const ins = pts.filter((p) => /Ins$/.test(p.lab));
    const h = rel["P1:ARM"];
    if (h != null && len > 0) out.push(att("crossarm", `Crossarm ${prop}`, h, { size_ft: Math.round(len * 100) / 100, material: "Wood", mountSide: "front", insulatorQty: ins.length, armType: "Dead-End", sourceProperty: prop,
      insulatorPositions_ft: ins.map((p) => (p.d - len / 2).toFixed(2)).join(", ") }));
    else notes.push(`${s.label}: crossarm ${prop} has no mount height in the model.`);
  }
  const strain = [...t.matchAll(/^'(C\d+)' '([^']*)' '[^']*' '([^']*)'[^\n]*; label, str attach joint/gm)].map((m) => m[3]);
  if (strain.length) attrs.strainInsulators = `${strain.length} × ${strain[0]}`;
  const sp = t.match(/CStrainProperties\n[^\n]*\n'([^']*)' '[^']*' ([\d.eE+-]+) ([\d.eE+-]+) [\d.eE+-]+ ([\d.eE+-]+)/);
  if (sp) { attrs.strainInsulatorTensionCap_lb = Math.round(Number(sp[2]) * 0.224809); attrs.strainInsulatorLength_ft = Math.round(Number(sp[3]) * M_TO_FT * 100) / 100; attrs.strainInsulatorWeight_lb = Math.round(Number(sp[4]) * 0.224809 * 10) / 10; }
  if (rel["P1:N"] != null) out.push(att("insulator", "Neutral clamp", rel["P1:N"], { type: "Clamp", phase: "N", mountSide: "front", crossarmId: "", slot: 0 }));
  const gi = L.findIndex((l) => /; Guy Connectivity/.test(l));
  if (gi >= 0) { const n = parseInt(L[gi], 10);
    for (let k = 0; k < n; k++) { const b = gi + 1 + k * 7; const lab = L[b]?.trim(); const joint = L[b + 1]?.trim(); const wire = L[b + 3]?.trim();
      const lead = Number(L[b + 4]?.trim().split(/\s+/)[3]) * M_TO_FT; const az = Number(L[b + 5]?.trim().split(/\s+/)[0]) * 180 / Math.PI; const h = rel[joint];
      if (h == null || !(lead > 0)) { notes.push(`${s.label}: guy ${lab} missing height or lead — not drawn.`); continue; }
      out.push(att("guy", `Guy ${lab}`, h, { leadLength_ft: Math.round(lead * 100) / 100, direction_deg: Math.round(az * 100) / 100, angle_deg: Math.round(Math.atan2(aboveFt - h, lead) * 1800 / Math.PI) / 10,
        guyWireSize: wire, anchorType: "Anchor", anchorLabel: L[b + 2]?.trim() ?? "", offset_ft: 0 })); } }
  // Attachment-only models: x = transverse offset, z = distance below pole top (ft), y = longitudinal offset.
  if (!/Steel Pole Connectivity/.test(t)) {
    const uniq = new Map<string, { x: number; y: number; z: number }>();
    for (const m of t.matchAll(/^\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+'UNDEF'\s+'UNDEF'\s+'UNDEF'/gm)) {
      const r = { x: Number(m[1]), z: Number(m[2]), y: Number(m[3]) }; { const k = `${r.x.toFixed(2)}|${r.z.toFixed(1)}`; if (!uniq.has(k)) uniq.set(k, r); } }
    attrs.sourceAttachmentPoints = [...t.matchAll(/^\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+'UNDEF'\s+'UNDEF'\s+'UNDEF'/gm)].map((m) => `${m[1]} ${m[2]} ${m[3]}`).join("; ");
    const byZ = new Map<string, { x: number; y: number; z: number }[]>();
    for (const r of uniq.values()) { const k = r.z.toFixed(1); byZ.set(k, [...(byZ.get(k) ?? []), r]); }
    let phase = 0, armNo = 0;
    [...byZ.values()].sort((p, q) => p[0].z - q[0].z).forEach((pts) => {
      const z = pts[0].z; if (!(z >= 0 && z < aboveFt)) { notes.push(`${s.label}: attachment ${z} ft below top is outside the pole — not drawn.`); return; }
      const xs = pts.map((p) => p.x).sort((p, q) => p - q); armNo++;
      const lo = Math.min(0, xs[0]), hi = Math.max(0, xs[xs.length - 1]); const len = Math.round((hi - lo) * 100) / 100;
      const center = Math.round(((lo + hi) / 2) * 1000) / 1000;
      let armId = "";
      if (len > 0) { const arm = att("crossarm", `Phase arm ${armNo} (${z.toFixed(2)} ft below top)`, z, { size_ft: len, armCenterOffset_ft: center, material: "Steel", mountSide: "front", insulatorQty: 0, armSlots: pts.length,
        armType: lo < 0 && hi > 0 ? "Horizontal" : "Davit", attachOffsets_ft: xs.join(", "), attachLongOffset_ft: pts[0].y, attachBelowTop_ft: z, side: lo < 0 && hi > 0 ? "Both" : hi > 0 ? "Right" : "Left" }); out.push(arm); armId = arm.id; }
      pts.sort((p, q) => p.x - q.x).forEach((p, i) => { phase++;
        out.push(att("insulator", `Phase ${phase} insulator`, z, armId ? { type: "Suspension Insulator", mount: "crossarm", crossarmId: armId, slot: i, offsetX_ft: Math.round((p.x - center) * 1000) / 1000, mountSide: "front", phase: String(phase), attachOffset_ft: p.x, attachLongOffset_ft: p.y }
          : { type: "Suspension Insulator", mountSide: "front", phase: String(phase), crossarmId: "", slot: 0, attachOffset_ft: p.x, attachLongOffset_ft: p.y })); });
    });
    const shield = [...t.matchAll(/^\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+'UNDEF'\s+'UNDEF'\s+0/gm)].map((m) => ({ x: Number(m[1]), z: Number(m[2]), y: Number(m[3]) }));
    if (shield.length) { attrs.shieldAttachments = shield.map((p) => `x ${p.x} / ${p.z} ft below top / y ${p.y}`).join("; ");
      const top = shield.reduce((p, q) => (q.z < p.z ? q : p)); if (top.z >= 0 && top.z < aboveFt) out.push(att("insulator", "Shield wire clamp", top.z, { type: "Clamp", phase: "Shield", mountSide: "front", crossarmId: "", slot: 0, attachOffset_ft: top.x })); }
    const head = t.split(/\r?\n/); attrs.structureDescription = head[1]?.trim() ?? ""; attrs.sourcePoleLength_ft = Number(head[4]?.trim().split(/\s+/)[0]); attrs.sourceSettingDepth_ft = Number(head[4]?.trim().split(/\s+/)[1]);
  }
  return { attachments: out, attrs, notes };
}

/** Cable (.wir) records in the archive: description, area, diameter, weight, rated strength (US units). */
function cableFiles(a: BakArchive): Map<string, { description: string; area_in2: number; diameter_in: number; weight_lb_ft: number; rts_lb: number }> {
  const out = new Map<string, { description: string; area_in2: number; diameter_in: number; weight_lb_ft: number; rts_lb: number }>();
  for (const e of a.entries) { if (e.ext !== "wir") continue;
    const L = latin1(e.payload).split(/\r?\n/); const v = L.findIndex((l) => /^2\s+\d+\s*$/.test(l.trim()));
    if (v < 0) continue; const nums = L.slice(v + 1, v + 5).map((l) => Number(l.trim()));
    // Area may be unrecorded (0); diameter, weight and strength are required.
    if (!Number.isFinite(nums[0]) || nums[0] < 0 || !nums.slice(1).every((x) => Number.isFinite(x) && x > 0)) continue;
    out.set(e.name.toLowerCase(), { description: L[1]?.trim() ?? "", area_in2: nums[0], diameter_in: nums[1], weight_lb_ft: nums[2], rts_lb: nums[3] }); }
  return out;
}
const CLS = (w: string): ConductorClass => (/ohgw|ehs|steel|shield/i.test(w) ? "neutral" : /acsr|aac|aaac/i.test(w) ? "primary" : "secondary");
const COLOR: Record<ConductorClass, string> = { primary: "#d97706", secondary: "#2563eb", neutral: "#6b7280", communication: "#16a34a", transmission: "#dc2626" };

export function bakToDesign(a: BakArchive, sourceId: string): { poles: PoleState[]; spans: Span[]; warnings: string[]; project: BakProject } {
  const project = readBakProject(a); const warnings = [...project.warnings];
  const zone = project.crs ? ZONES[project.crs.zone] : undefined;
  if (project.crs && !zone) warnings.push(`Coordinate zone ${project.crs.name} (${project.crs.zone}) is not supported for map placement; stations kept.`);
  const poles: PoleState[] = [];
  for (const s of project.structures) {
    const g = poleGeometry(a, s);
    let height = g.height, embed = g.embed;
    if (!(height && height > 0)) {
      if (!(g.topAttach && g.topAttach > 0)) { warnings.push(`${s.label}: structure model has no pole length or attachment heights — not restored as a pole (kept in archive).`); continue; }
      // Attachment-only models carry no pole: above-ground height = top attachment, embedment by the standard rule.
      embed = 0;
      const above = g.topAttach; height = Math.round(((above + 2) / 0.9) * 100) / 100; embed = Math.round((height - above) * 100) / 100;
      warnings.push(`${s.label}: transmission attachment model; shown as a steel monopole sized from the top attachment (${above.toFixed(2)} ft above ground) with standard embedment — pole type can be changed manually.`);
    }
    if (!(embed != null && embed >= 0 && embed < height)) { embed = Math.round((height * 0.1 + 2) * 100) / 100; warnings.push(`${s.label}: setting depth not in file; standard 10% + 2 ft used.`); }
    const type: PoleState["type"] = g.prop ? g.type : "steel";
    if (g.stick) warnings.push(`${s.label}: transmission structure shown as a steel monopole (${height} ft long, ${embed} ft set depth from the file) — pole type can be changed manually.`);
    const comp = structureComponents(a, s, height - embed); warnings.push(...comp.notes);
    const pt = stationPoint(project.pis, s.station_ft);
    let gps: { lat: number; lng: number } | undefined;
    if (pt && zone) { const [lng, lat] = proj4(zone.def, "EPSG:4326", [pt.x, pt.y]); gps = { lat, lng }; }
    else if (!pt) warnings.push(`${s.label}: station ${s.station_ft} ft is outside the alignment; no coordinates.`);
    poles.push({ id: `${sourceId}:s${s.index}`, label: s.label, type, height_ft: height, poleClass: g.prop ?? "", groundEmbed_ft: embed,
      attachments: comp.attachments, layoutX_ft: s.station_ft, ...(pt ? { headingDeg: pt.bearing } : {}),
      ...(gps ? { gpsLat: gps.lat, gpsLng: gps.lng, sourceGpsLat: gps.lat, sourceGpsLng: gps.lng, sourceCrs: zone!.epsg } : {}),
      ...(pt?.z != null ? { groundElevation_ft: pt.z, elevationSource: "manual" as PoleState["elevationSource"], elevationDatum: "Archive alignment (NAD83)" } : {}),
      attributes: { sourceFormat: "bak", bakSourceId: sourceId, bakStructureIndex: s.index, bakStructureFile: s.name, station_ft: s.station_ft, structureRole: g.prop ? "Distribution" : "Transmission", sourceModel: s.name, ...comp.attrs,
        ...(pt ? { stateX_ft: pt.x, stateY_ft: pt.y } : {}) } } as PoleState);
  }
  const ids = new Set(poles.map((p) => p.id)); const spans: Span[] = [];
  const byId = new Map(poles.map((p) => [p.id, p]));
  const cables = cableFiles(a);
  // Phase count per section from the circuit section link list (same order as sections).
  const don = text(a, "don") ?? ""; const phaseCounts: number[] = [];
  { const L = don.split(/\r?\n/); const i = L.findIndex((l) => /; number of circuit sections/.test(l));
    if (i >= 0) { const n = parseInt(L[i], 10); for (let k = 0; k < n; k++) { const t = (L[i + 2 + k * 2] ?? "").trim().split(/\s+/).map(Number); phaseCounts.push(t[2] === -1 ? 1 : Number.isFinite(t[4]) && t[4] >= 0 ? t[4] + 1 : 1); } } }
  const endpointsFor = (p: PoleState, n: number): string[] | null => {
    const atts = p.attachments;
    if (n === 1) { const c = atts.find((x) => x.kind === "insulator" && (x.props.phase === "Shield" || x.props.phase === "N")); return c ? [`ins:${c.id}`] : null; }
    const ph = atts.filter((x) => x.kind === "insulator" && /^\d+$/.test(String(x.props.phase))).sort((x, y) => Number(x.props.phase) - Number(y.props.phase));
    if (ph.length >= n) return ph.slice(0, n).map((x) => `ins:${x.id}`);
    const arm = atts.find((x) => x.kind === "crossarm" && Number(x.props.insulatorQty) >= n);
    if (!arm) return null; const q = Number(arm.props.insulatorQty);
    return Array.from({ length: n }, (_, k) => `arm:${arm.id}:${Math.round((k * (q - 1)) / (n - 1))}`);
  };
  project.sections.forEach((sec, i) => {
    const from = `${sourceId}:s${sec.fromIndex}`, to = `${sourceId}:s${sec.toIndex}`;
    if (!ids.has(from) || !ids.has(to)) { warnings.push(`Section ${i + 1} (${sec.wireFile}): end structure not restored — kept in archive.`); return; }
    const code = sec.wireFile.replace(/\.wir$/i, ""); const cls = CLS(code);
    const cable = cables.get(sec.wireFile.toLowerCase());
    const std = lookupStandardConductor(code);
    const lib = std ? CONDUCTOR_LIBRARY.find((c) => c.codeWord.toLowerCase() === std.code.toLowerCase()) : undefined;
    // Library entry only when the cable file's own diameter/weight/strength agree with it.
    const agrees = lib && cable && Math.abs(cable.diameter_in - lib.diameter_in) < 0.01 && Math.abs(cable.weight_lb_ft - lib.weight_lb_per_ft) / lib.weight_lb_per_ft < 0.02 && Math.abs(cable.rts_lb - lib.ratedStrength_lb) / lib.ratedStrength_lb < 0.02;
    const size = agrees ? lib!.id : code;
    if (!cable) warnings.push(`Section ${i + 1} (${code}): cable file not in archive — diameter, weight and strength unavailable; please enter them.`);
    else if (!agrees) warnings.push(`Section ${i + 1} (${code}): cable file properties (dia ${cable.diameter_in} in, ${cable.weight_lb_ft} lb/ft, RTS ${cable.rts_lb} lb) do not match a library conductor — kept as custom; load checks need a matching cable entry.`);
    const n = phaseCounts[i] ?? 1;
    const fa = endpointsFor(byId.get(from)!, n), ta = endpointsFor(byId.get(to)!, n);
    if (!fa || !ta) { warnings.push(`Section ${i + 1} (${code}): ${n} phase(s) but matching attachment points were not found on ${!fa ? byId.get(from)!.label : byId.get(to)!.label} — endpoint left for selection.`); }
    if (fa && ta && fa.some((r) => r.startsWith("arm:"))) warnings.push(`Section ${i + 1} (${code}): phases placed on crossarm positions in order — verify against the structure drawing.`);
    for (let k = 0; k < n; k++) {
      spans.push({ id: n === 1 ? `${sourceId}:w${i}` : `${sourceId}:w${i}p${k + 1}`, fromPoleId: from, toPoleId: to, fromRef: fa?.[k] ?? "", toRef: ta?.[k] ?? "", conductorType: cls, size, sag_ft: 0, tension_lb: 0,
        span_ft: sec.length_ft ?? 0, color: lib?.color ?? COLOR[cls], sagAuto: true, phase: n === 1 ? String(byId.get(from)!.attachments.find((x) => `ins:${x.id}` === fa?.[0])?.props.phase ?? "") : String(k + 1),
        label: `Section ${i + 1}${n > 1 ? ` phase ${k + 1}` : ""} · ${code}${cable ? ` · ${cable.description}` : ""}` });
    }
  });
  warnings.push("Conductor voltage is not recorded in the backup file — enter it for clearance checks.");
  if (spans.length) warnings.push("Section tensions are kept in the archive; spans use automatic sag in POLE X PRO.");
  return { poles, spans, warnings, project };
}
