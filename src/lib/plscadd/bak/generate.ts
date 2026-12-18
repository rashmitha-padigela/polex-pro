// Builds a backup archive (.bak) directly from a POLE X PRO design that was not
// imported from one. Records follow the layouts read by project.ts (alignment
// .num, project .don, attachment-model .stk per structure, cable .wir), and the
// complete design is embedded verbatim as a JSON record so a POLE X PRO
// re-import restores every attribute without loss. Values missing from the
// design are reported, never invented.
import proj4 from "proj4";
import type { PoleState, Span } from "@/components/pole-designer/types";
import { aboveGroundHeight } from "@/components/pole-designer/types";
import { getConductorSpec } from "@/lib/conductors";
import { writeBakFile, type BakArchive, type BakEntry } from "./container";
import STK_TRAILER from "./stk-trailer.txt?raw";

export const DESIGN_RECORD = "polexpro-design.json";
export const DESIGN_FORMAT = "polexpro-bak-design";

/** NAD83 state plane zones (US survey feet) the generator can write, keyed by archive zone code. */
export const GEN_ZONES: Record<string, { name: string; epsg: string; def: string; lon: number; lat: [number, number] }> = {
  "4204": { name: "Texas South Central", epsg: "EPSG:2278", lon: -99, lat: [27.8, 30.3], def: "+proj=lcc +lat_0=27.8333333333333 +lon_0=-99 +lat_1=30.2833333333333 +lat_2=28.3833333333333 +x_0=600000 +y_0=3999999.9998984 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs" },
  "1301": { name: "Indiana East", epsg: "EPSG:2965", lon: -85.6666666666667, lat: [37.7, 41.8], def: "+proj=tmerc +lat_0=37.5 +lon_0=-85.6666666666667 +k=0.999966667 +x_0=99999.9998984 +y_0=249999.9998984 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs" },
  "1302": { name: "Indiana West", epsg: "EPSG:2966", lon: -87.0833333333333, lat: [37.7, 41.8], def: "+proj=tmerc +lat_0=37.5 +lon_0=-87.0833333333333 +k=0.999966667 +x_0=900000 +y_0=249999.9998984 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs" },
};

export function pickZone(lat: number, lng: number): string | undefined {
  let best: string | undefined; let d = Infinity;
  for (const [code, z] of Object.entries(GEN_ZONES)) {
    if (lat < z.lat[0] || lat > z.lat[1]) continue;
    const dd = Math.abs(lng - z.lon); if (dd < 1.6 && dd < d) { d = dd; best = code; }
  }
  return best;
}

const f4 = (n: number) => (Number.isFinite(n) ? n : 0).toFixed(4);
const safe = (s: string) => s.replace(/[\\/:*?"<>|']/g, "-").trim() || "structure";
const enc = (s: string) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); u[i] = c < 256 ? c : 63; } return u; };
const utf8 = (s: string) => new TextEncoder().encode(s);

function record(root: string, sub: string, name: string, payload: Uint8Array, when: Date, mode = "text"): BakEntry {
  const path = `${root}\\${sub ? sub + "\\" : ""}${name}`;
  const ts = `${when.getUTCFullYear()} ${when.getUTCMonth() + 1} ${when.getUTCDate()} ${when.getUTCHours()} ${when.getUTCMinutes()} ${when.getUTCSeconds()}`;
  const head = `TYPE='***PLSBACKUPFILE***' VERSION='3.1' UNITS='US' SOURCE='POLE X PRO' USER='' FILENAME='${path}'\n${path}\n${String(payload.length).padStart(12)} ${mode} 1\n${ts}\n`;
  return { path, name, ext: name.includes(".") ? name.split(".").pop()!.toLowerCase() : "", mode, timestamp: ts, header: enc(head), payload };
}

export interface GeneratedBak { archive: BakArchive; bytes: Uint8Array; name: string; notes: string[] }

export async function generateBak(poles: PoleState[], spans: Span[], projectName = "pole-project", when = new Date()): Promise<GeneratedBak> {
  if (!poles.length) throw new Error("The design has no poles to export.");
  const notes: string[] = [];
  const proj = safe(projectName); const root = `C:\\POLEXPRO\\${proj}`;
  const hdr = (type: string, ver: number, file: string) => `TYPE='${type}' VERSION='${ver}' UNITS='US' SOURCE='POLE X PRO' USER='' FILENAME='${root}\\${file}'`;

  // ---- plan coordinates: state plane when GPS is available, else local layout feet.
  const gpsPole = poles.find((p) => Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng));
  const zoneCode = gpsPole ? pickZone(gpsPole.gpsLat!, gpsPole.gpsLng!) : undefined;
  const zone = zoneCode ? GEN_ZONES[zoneCode] : undefined;
  if (gpsPole && !zone) notes.push("Pole GPS is outside the supported state plane zones; local layout coordinates (ft) were written instead.");
  if (!gpsPole) notes.push("No pole GPS coordinates; local layout coordinates (ft) were written.");
  const xy = poles.map((p) => {
    if (zone && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)) { const [x, y] = proj4("EPSG:4326", zone.def, [p.gpsLng!, p.gpsLat!]); return { x, y }; }
    if (zone) notes.push(`${p.label}: no GPS — placed by layout offset from the first located pole.`);
    return { x: p.layoutX_ft, y: -(p.layoutZ_ft ?? 0) };
  });
  const z = poles.map((p) => (Number.isFinite(p.groundElevation_ft) ? p.groundElevation_ft! : 0));
  if (poles.some((p) => !Number.isFinite(p.groundElevation_ft))) notes.push("Some poles have no ground elevation; 0 ft was written for their alignment Z (shown as missing on re-import).");

  // ---- alignment: PI at each distinct pole position, in design order.
  const pis: { x: number; y: number; z: number }[] = []; const station: number[] = []; let run = 0;
  poles.forEach((_, i) => {
    const last = pis[pis.length - 1];
    if (last) { const d = Math.hypot(xy[i].x - last.x, xy[i].y - last.y); if (d < 1e-6) { station.push(run); return; } run += d; }
    pis.push({ ...xy[i], z: z[i] }); station.push(run);
  });
  if (pis.length < 2) { pis.push({ x: pis[0].x + 1, y: pis[0].y, z: pis[0].z }); notes.push("Single-location design: a 1 ft alignment tangent was added so the structure has a station."); }
  const dir = (Math.atan2(pis[1].y - pis[0].y, pis[1].x - pis[0].x) * 180) / Math.PI;
  const bearingAt = (i: number) => { const k = Math.min(pis.length - 2, Math.max(0, pis.findIndex((p) => Math.hypot(p.x - xy[i].x, p.y - xy[i].y) < 1e-6))); return (Math.atan2(pis[k + 1].x - pis[k].x, pis[k + 1].y - pis[k].y) * 180) / Math.PI; };
  const num = [hdr("NUM FILE", 15, `${proj}.num`), "1 0 0 -1 -1 0 0 1 0", `${pis.length} ; number of PI points`,
    ...pis.flatMap((p) => [`${p.x.toFixed(16)} ${p.y.toFixed(16)} ${p.z.toFixed(16)} 0.0000 0.0000 0 16711680l 0 16711935 0 ''`, "0.0000000000000000 0.0000000000000000 2 65280"]),
    `0.0000 ${f4(pis[0].x)} ${f4(pis[0].y)} ${dir.toFixed(6)} ; start_station start_x start_y start_direction`,
    "0.1000 50.0000 ; max_ground_offset max_prof_offset", "0 ; num_sideprofs", "0 ; number station equations",
    zone ? `'nad83' '${zoneCode}' '${zone.name}' '' 1 0 0.000000 0 ''` : "'local' '' 'Local coordinates (ft)' '' 1 0 0.000000 0 ''", "100.0000 100.0000", ""].join("\n");

  // ---- cables: one .wir per conductor size with library-backed properties.
  const sizes = [...new Set(spans.map((s) => s.size || "unknown"))];
  const wirName = (size: string) => `${safe(size).replace(/\s+/g, "_").toLowerCase()}.wir`;
  const wirs = sizes.map((size) => {
    const spec = getConductorSpec(size);
    if (!spec) notes.push(`Cable "${size}" is not in the conductor library — its cable file carries no diameter, weight or strength; enter them in the line program.`);
    const body = [`TYPE='CABLE FILE' VERSION='9' UNITS='US' SOURCE='POLE X PRO' USER='' FILENAME=''`,
      spec ? `${spec.size} ${spec.stranding} ${spec.codeWord} ${spec.material}` : `${size} (properties not recorded)`, wirName(size).replace(/\.wir$/, ""), "2 10000",
      "0", spec ? String(spec.diameter_in) : "0", spec ? String(spec.weight_lb_per_ft) : "0", spec ? String(spec.ratedStrength_lb) : "0", ""].join("\n");
    return record(root, "cable", wirName(size), enc(body), when);
  });

  // ---- structures: attachment-model (.stk) per pole. One attachment set per wire
  // endpoint (insulator or crossarm slot referenced by a span); distances are below
  // the pole top, offsets transverse. Layout and trailer records follow the reference
  // attachment-model files so the line program can load the strength definitions.
  const idx = new Map(poles.map((p, i) => [p.id, i]));
  const setRefs: string[][] = poles.map((p) => {
    const refs = p.attachments.filter((a) => a.kind === "insulator").map((a) => `ins:${a.id}`);
    for (const s of spans) {
      if (s.fromPoleId === p.id && s.fromRef && !refs.includes(s.fromRef)) refs.push(s.fromRef);
      if (s.toPoleId === p.id && s.toRef && !refs.includes(s.toRef)) refs.push(s.toRef);
    }
    return refs.length ? refs : ["top"];
  });
  const refPoint = (p: PoleState, ref: string) => {
    const id = ref.split(":")[1];
    const a = p.attachments.find((x) => x.id === id);
    if (!a) { notes.push(`${p.label}: wire endpoint "${ref}" has no attachment — placed at the pole top.`); return { x: 0, d: 0, name: ref }; }
    const x = Number(a.props?.attachOffset_ft ?? 0) || 0;
    return { x, d: a.heightFromTop, name: a.name };
  };
  const stkNames: string[] = [];
  const stks = poles.map((p, i) => {
    let name = `${safe(p.label)}.stk`; while (stkNames.includes(name)) name = name.replace(/\.stk$/, "_.stk"); stkNames.push(name);
    if (aboveGroundHeight(p) <= 0) notes.push(`${p.label}: no height above ground.`);
    const lines = [hdr("STRUCT FILE", 13, `structure\\${name}`), safe(p.label), "", "", `${p.height_ft} ${p.groundEmbed_ft} 0`, String(setRefs[i].length)];
    for (const ref of setRefs[i]) {
      const pt = ref === "top" ? { x: 0, d: 0 } : refPoint(p, ref);
      lines.push(`'' 'C' 'N' 'N' 1 1`, `${f4(pt.x)} ${f4(pt.d)} 0 'UNDEF' 'UNDEF' 0 0 0 0`);
    }
    const guys = p.attachments.filter((a) => a.kind === "guy").length;
    if (guys) notes.push(`${p.label}: ${guys} guy(s) and their anchors are kept in the embedded design only; attachment-model structures do not carry guys.`);
    return record(root, "structure", name, enc(lines.join("\n") + "\n" + STK_TRAILER), when);
  });
  const setOf = (poleId: string, ref: string) => Math.max(0, setRefs[idx.get(poleId)!].indexOf(ref));

  // ---- sections: one section per span (single phase), linked to the end-pole attachment sets.
  const secs: Span[] = [];
  for (const s of spans) {
    if (!idx.has(s.fromPoleId) || !idx.has(s.toPoleId)) { notes.push(`Span ${s.id}: end pole missing — not written.`); continue; }
    secs.push(s);
  }
  const circuit = [hdr("CIRCUIT LABELS", 2, `${proj}.don`), "1 ; number of circuit labels", "Circuit 1", "", "51400 0", "A1", "255 1 0.000000"];
  const don: string[] = [hdr("DON FILE", 72, `${proj}.don`), "", "300 4.44822048939322 100 100000000 3", "0 0", ...circuit,
    hdr("CABLE LIST", 1, `${proj}.don`), `${wirs.length} ; number of cable files`, ...wirs.map((w) => w.path), "0 -1 0 0 1",
    "0 ; General Data List", "1 0 0 ;# of lines", "", "1 0 255 255 255 1 1 0 0 'C' ''", "0.000000 0 0 0 0 0.000000 ''",
    "1 -1 -2 -2 -2 -2 -2 -2 -2 -2 -2 -2 -2 -2 -2 -2 -1 -2 -2 -2 -2 -2 -2 -2 -2 -2 -1 -2 -2 -2 -2 0 1 1 0 1 0 1 1 0 1 0 42495 0 0 2",
    `${poles.length};# structures`, `${secs.length};# sections`];
  poles.forEach((p, i) => {
    const n = setRefs[i].length;
    don.push(stks[i].path, `${f4(bearingAt(i))} ${station[i].toFixed(10)} 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000 863 ${n} 0 0 ${f4(xy[i].x)} ${f4(xy[i].y)} ${f4(z[i])} 0.0000 0.0000 773  ;orientation,station,heightadjust,offsetadjust,textds,textdz,textdx,textdy,m_cSets,m_bLockXY,m_bLockZ,X,Y,Z`,
      ...Array.from({ length: n }, () => "0 0 0 0  ;counterwgt,ignored"), "0 0 ; number of additional parts, and default items status", "0 ; variable parts resolve list", "0 0", p.label,
      ...Array(49).fill(""), "0  ; number of manually assigned structure groups", "1-999", "0  ; number of jumpers that follow");
  });
  secs.forEach((s) => {
    const a = idx.get(s.fromPoleId)!, b = idx.get(s.toPoleId)!;
    const len = s.span_ft || Math.abs(station[b] - station[a]);
    don.push(wirs[sizes.indexOf(s.size || "unknown")].path, `${s.tension_lb || 0} 0 1 60 0 0 3 1000 0 3 0 ${len} 0 ${a + 1} ${b + 1} 16711680 1 1 I 0 0 2 '' 0 0.000000 0`, "1", "M", "Maximum Operating");
  });
  secs.forEach(() => don.push("0", "0", "0"));
  const phaseLine = "1 0 0 0 0 0 1 2 0 0 0 0.0000 '' \"\" \"\" 0.0000000000 0.0000000000 0.0000000000 0.0000000000 0.0000000000 0.0000000000 -1.0000 -1.0000 -1.0000 -1.0000 -1.0000 -1.0000  0.0000 0.0000 0.0000 0.0000 0.0000 0.0000  0.0000 0.0000 0.0000 0.0000 0.0000 0.0000  0.0000 0.0000 0.0000 0.0000 0.0000 0.0000 0 0 0 0 -273.000000 -273.000000 -273.000000";
  secs.forEach(() => don.push(phaseLine));
  don.push(hdr("CIRCUIT SECTION LINK LIST", 1, `${proj}.don`), `${secs.length} ; number of circuit sections`);
  secs.forEach((s) => { don.push(`${idx.get(s.fromPoleId)} ${setOf(s.fromPoleId, s.fromRef)} ${idx.get(s.toPoleId)} ${setOf(s.toPoleId, s.toRef)} -1 1 0 0 0 -1`, "0 0 -1 1 -1 2"); });
  don.push(root, root, "", "", "", "", "1 1 2 0", "0 0 1 2 2", "2", "", "", '"" "" "" "" "" ', "0 0 0 0 0", "0 0 0 0 0 0 0", "0 0 1", "'' '' '' '' ''",
    hdr("DXF ATTACHMENTS", 5, `${proj}.don`), "0 ; number dxf/shp files attached",
    hdr("BMP ATTACHMENTS", 7, `${proj}.don`), "0 3.000000 ; number bmp files attached, minimum pixel size", "");

  // ---- companion records the line program expects beside the project file.
  const stkPaths = stks.map((e) => e.path);
  const str = [hdr("STR FILE", 6, `${proj}.STR`), ...stkPaths.map((q) => `"${q}" 0.000000 0 0.000000 -1 0 0.000000 0.000000 0.000000 0.000000 0 0.000000 0.000000`), ""].join("\n");
  const con = [hdr("CON FILE", 1.4, `${proj}.con`), "", ""].join("\n");
  const brk = [hdr("BRK FILE", 1, `${proj}.brk`), "", ""].join("\n");
  // Terrain points (.xyz, binary v5, internal units = metres): one ground point per pole with a recorded elevation.
  const US_FT = 1200 / 3937;
  const ground = poles.map((p, i) => ({ p, i })).filter(({ p }) => Number.isFinite(p.groundElevation_ft));
  if (ground.length < poles.length) notes.push(`${poles.length - ground.length} pole(s) have no ground elevation and were left out of the terrain point file.`);
  const xyzHead = enc(hdr("XYZ FILE", 5, `${proj}.xyz`).replace("UNITS='US'", "UNITS='INTERNAL'") + "\n");
  const xyzTail = enc(hdr("XYZ INACTIVE FILE", 5, `${proj}.xyz`).replace("UNITS='US'", "UNITS='INTERNAL'") + "\n");
  const xyzBytes = new Uint8Array(xyzHead.length + ground.length * 39 + 1 + xyzTail.length + 1);
  xyzBytes.set(xyzHead, 0);
  const dv = new DataView(xyzBytes.buffer);
  ground.forEach(({ p, i }, k) => {
    const o = xyzHead.length + k * 39;
    dv.setFloat64(o + 1, xy[i].x * US_FT, true); dv.setFloat64(o + 9, xy[i].y * US_FT, true); dv.setFloat64(o + 17, p.groundElevation_ft! * US_FT, true);
    dv.setInt32(o + 33, 100, true); // GROUND feature code
  });
  xyzBytes.set(xyzTail, xyzHead.length + ground.length * 39 + 1); // closing empty descriptor, as in reference point files
  notes.push("Design criteria, terrain triangulation, drawing settings and feature-code records are not generated; the line program uses its defaults for them.");

  // ---- complete design, verbatim, for a lossless POLE X PRO restore.
  const design = record(root, "", DESIGN_RECORD, utf8(JSON.stringify({ format: DESIGN_FORMAT, version: 1, projectName, poles, spans })), when);
  const archive: BakArchive = { innerName: `${proj}.bak`, trailer: new Uint8Array(0),
    entries: [record(root, "", "", new Uint8Array(0), when), ...wirs, ...stks,
      record(root, "", `${proj}.don`, enc(don.join("\n")), when), record(root, "", `${proj}.num`, enc(num), when),
      record(root, "", `${proj}.STR`, enc(str), when), record(root, "", `${proj}.con`, enc(con), when), record(root, "", `${proj}.brk`, enc(brk), when),
      record(root, "", `${proj}.xyz`, xyzBytes, when, "binary"), design] };
  notes.push(...[...new Set(spans.filter((s) => !s.size).map(() => "Some spans have no cable size."))]);
  return { archive, bytes: await writeBakFile(archive), name: `${proj}.bak`, notes };
}

/** Embedded POLE X PRO design, when the archive was written by POLE X PRO. */
export function embeddedDesign(a: BakArchive): { poles: PoleState[]; spans: Span[] } | null {
  const e = a.entries.find((x) => x.name === DESIGN_RECORD); if (!e) return null;
  try { const d = JSON.parse(new TextDecoder().decode(e.payload)); return d?.format === DESIGN_FORMAT && Array.isArray(d.poles) && Array.isArray(d.spans) ? { poles: d.poles, spans: d.spans } : null; }
  catch { return null; }
}
