// Asset-type inference for PLS-CADD exports.
//
// PLS-CADD does not label members: a structure folder contains one Placemark
// per physical member and a section folder contains the conductor curves. We
// classify from the folder naming convention, the "Set" name (COND vs N /
// shield), style colour, and geometry metrics (vertical vs horizontal extent,
// altitude band inside the structure).

import type { PlsAsset, PlsAssetType, PlsIssue, PlsSectionInfo } from "./types";
import { decodeEntities, metersBetween } from "./parse";

// PLS-CADD names a structure sub-folder "Structure 'N'", and falls back to
// "invalid secno N" when the structure has no valid section number — both hold
// the same per-member geometry, so both count as structure folders.
const STRUCTURE_FOLDERS = [
  /^Structure\s+'(.+)'\s*$/i,
  /^Structure\s+(\S+)\s*$/i,
  /^invalid\s+secno\s+(\S+)\s*$/i,
];
const SECTION_FOLDER = /^Section\s*#?\s*(\S+?)\s*,/i;

export interface ClassifyResult {
  extraAssets: PlsAsset[];
}

export function classifyAssets(
  assets: PlsAsset[],
  issues: PlsIssue[],
  makeId: (p: string) => string,
): ClassifyResult {
  // Structure altitude bands, so members can be judged relative to the pole.
  const bands = new Map<string, { min: number; max: number }>();
  for (const a of assets) {
    const s = structureNameOf(a);
    if (!s || a.minAltitude == null || a.maxAltitude == null) continue;
    const b = bands.get(s) ?? { min: Infinity, max: -Infinity };
    b.min = Math.min(b.min, a.minAltitude);
    b.max = Math.max(b.max, a.maxAltitude);
    bands.set(s, b);
  }

  for (const a of assets) {
    if (a.type !== "other") continue; // overlays / links already typed
    const folder = a.folderPath[a.folderPath.length - 1] ?? "";
    const structureName = structureNameOf(a);
    const sectionFolder = a.folderPath.find((f) => SECTION_FOLDER.test(decodeEntities(f)));

    if (structureName) a.parentStructure = structureName;

    if (/structure locations/i.test(folder)) {
      a.type = "structure";
      a.parentStructure = a.name;
      continue;
    }
    if (sectionFolder) {
      const info = parseSectionFolder(decodeEntities(sectionFolder));
      a.section = info;
      a.attributes = { ...info, ...a.attributes };
      const isPoint = a.geometries.every((g) => g.kind === "Point");
      if (isPoint) { a.type = "span"; continue; }
      a.type = isShieldSet(info) ? "groundwire" : "conductor";
      a.parentStructure = info.fromStructure;
      continue;
    }
    if (structureName) {
      a.type = classifyStructureMember(a, bands.get(structureName));
      continue;
    }
    if (/tour|centerline|center line|offset/i.test(a.name) || /alignment|centerline/i.test(folder)) {
      a.type = "centerline";
      continue;
    }
    a.type = fallbackType(a);
  }

  // Equipment naming overrides geometry heuristics.
  for (const a of assets) {
    const hay = `${a.name} ${JSON.stringify(a.attributes).slice(0, 400)}`;
    if (/transformer|\bxfmr\b|\bxfr\b|\bkva\b/i.test(hay)) a.type = "transformer";
    else if (/guy|anchor|down\s?guy/i.test(a.name)) a.type = "guy";
    else if (/insulator|\bpost\b|\bbell\b|string/i.test(a.name) && a.type === "hardware") a.type = "insulator";
    else if (/cross\s?arm|crossarm|davit|\barm\b/i.test(a.name) && a.type === "hardware") a.type = "crossarm";
    else if (/shield|static|ground\s?wire|neutral/i.test(a.name) && a.type === "conductor") a.type = "groundwire";
  }

  // PLS-CADD leaves member placemarks unnamed; give them a readable label from
  // their type and parent so the tree and inspector are usable.
  const seq = new Map<string, number>();
  for (const a of assets) {
    if (a.name && !/^(\(unnamed\)|Placemark|Untitled\w*)$/i.test(a.name)) continue;
    const base = a.section?.sectionNo
      ? `Section ${a.section.sectionNo}${a.section.setName ? ` '${a.section.setName}'` : ""}`
      : `${a.type[0].toUpperCase()}${a.type.slice(1)}${a.parentStructure ? ` @ ${a.parentStructure}` : ""}`;
    const n = (seq.get(base) ?? 0) + 1;
    seq.set(base, n);
    a.name = n > 1 ? `${base} (${n})` : base;
  }

  // Attachment points: the structure-side ends of every wire.
  const structures = assets.filter((a) => a.type === "structure" && a.centroid);
  const extraAssets: PlsAsset[] = [];
  for (const wire of assets) {
    if (wire.type !== "conductor" && wire.type !== "groundwire") continue;
    for (const g of wire.geometries) {
      if (g.kind !== "LineString" && g.kind !== "Track") continue;
      const ends = [g.coordinates[0], g.coordinates[g.coordinates.length - 1]];
      for (const end of ends) {
        if (!end) continue;
        const near = nearestStructure(structures, end);
        extraAssets.push({
          id: makeId("asset"),
          type: "attachment",
          name: `${wire.type === "groundwire" ? "Shield" : "Conductor"} attachment${near ? ` @ ${near.name}` : ""}`,
          folderPath: [...wire.folderPath, "Attachment points"],
          parentStructure: near?.name ?? wire.parentStructure,
          parentAssetId: wire.id,
          geometries: [{ kind: "Point", coordinates: [end], altitudeMode: g.altitudeMode }],
          bbox: [end[0], end[1], end[0], end[1]],
          centroid: [end[0], end[1], end[2] ?? 0],
          altitudeMode: g.altitudeMode,
          minAltitude: end[2],
          maxAltitude: end[2],
          attributes: {
            attachedWire: wire.name,
            wireType: wire.type,
            set: wire.section?.setName,
            cable: wire.section?.cable,
            phase: wire.section?.setName,
            elevation_m: end[2],
            distanceToStructure_m: near ? Number(metersBetween(near.centroid!, end).toFixed(3)) : undefined,
          },
          raw: {},
          resources: [],
          section: wire.section,
        });
      }
    }
  }

  const unresolved = assets.filter((a) => a.type === "other").length;
  if (unresolved) {
    issues.push({
      level: "warn",
      message: `${unresolved} object(s) could not be matched to a known utility asset type — imported as "Other KMZ Objects" with all attributes preserved.`,
    });
  }
  return { extraAssets };
}

function structureNameOf(a: PlsAsset): string | undefined {
  for (let i = a.folderPath.length - 1; i >= 0; i -= 1) {
    const name = decodeEntities(a.folderPath[i]);
    if (/^structure locations$/i.test(name) || /^Section\b/i.test(name)) continue;
    for (const re of STRUCTURE_FOLDERS) {
      const m = name.match(re);
      if (m) return m[1];
    }
  }
  return undefined;
}

function isShieldSet(info: PlsSectionInfo): boolean {
  const set = (info.setName ?? "").toUpperCase();
  return /^N\d*$/.test(set) || /SHIELD|STATIC|OPGW|NEUTRAL/.test(set);
}

export function parseSectionFolder(name: string): PlsSectionInfo {
  const info: PlsSectionInfo = {};
  const no = name.match(/Section\s*#?\s*([^,]+),/i);
  if (no) info.sectionNo = no[1].trim();
  const kv = name.match(/([\d.]+)\s*kV/i);
  if (kv) info.voltage_kV = Number(kv[1]);
  const cable = name.match(/'([^']+)'\s*,\s*from/i);
  if (cable) info.cable = cable[1];
  const from = name.match(/from Str\.\s*#?([^,]*?)\s*Set\s*(\S+)\s*'([^']*)'/i);
  if (from) { info.fromStructure = from[1].trim(); info.fromSet = from[2]; info.setName = from[3]; }
  const to = name.match(/to Str\.\s*#?([^,]*?)\s*Set\s*(\S+)\s*'([^']*)'/i);
  if (to) { info.toStructure = to[1].trim(); info.toSet = to[2]; info.setName = info.setName ?? to[3]; }
  const cond = name.match(/Section at\s*(.+?)\s*'([^']*)'/i);
  if (cond) info.condition = `${cond[1]} '${cond[2]}'`;
  return info;
}

/**
 * Members inside a `Structure 'X'` folder. Metrics are metres.
 * - tall + slim  -> pole shaft; tall + wide -> lattice tower
 * - flat + wide near the top -> crossarm
 * - short vertical drop in the upper band -> insulator string
 * - line that descends to the base and runs away horizontally -> guy
 */
function classifyStructureMember(
  a: PlsAsset,
  band?: { min: number; max: number },
): PlsAssetType {
  const vert = a.verticalExtent_m ?? 0;
  const horiz = a.horizontalExtent_m ?? 0;
  const hasPoly = a.geometries.some((g) => g.kind === "Polygon");
  const onlyLines = a.geometries.every((g) => g.kind === "LineString" || g.kind === "Track");
  const top = band?.max ?? a.maxAltitude ?? 0;
  const base = band?.min ?? a.minAltitude ?? 0;
  const height = Math.max(1, top - base);
  const upperFraction = a.maxAltitude != null ? (a.maxAltitude - base) / height : 0;

  if (onlyLines) {
    const reachesBase = (a.minAltitude ?? top) - base < height * 0.25;
    // Guys run from the shaft down to an anchor a few metres away; anything
    // that runs far horizontally is a span/jumper, not a guy.
    if (reachesBase && horiz > 2 && horiz < 25 && vert > 2) return "guy";
    if (vert > height * 0.6 && horiz < 1.5) return "pole";       // simple stick model
    if (vert <= 4 && upperFraction > 0.45) return "insulator";   // hanging string
    if (horiz > 6) return "conductor";                            // jumper / span leftover
    return "hardware";
  }

  if (hasPoly) {
    if (vert > 4 && horiz <= 3) return "pole";
    if (vert > 4 && horiz > 3) return "tower";
    if (vert <= 1.5 && horiz >= 1.2 && upperFraction > 0.4) return "crossarm";
    if (vert > 0.15 && vert <= 4 && horiz < 2 && upperFraction > 0.35) return "insulator";
    if (vert <= 1.5 && horiz >= 1.2) return "crossarm";
  }
  return "hardware";
}

function fallbackType(a: PlsAsset): PlsAssetType {
  const kinds = new Set(a.geometries.map((g) => g.kind));
  if (kinds.has("Model")) return "hardware";
  if (kinds.has("Point") && kinds.size === 1) return "structure";
  if ((a.horizontalExtent_m ?? 0) > 20) return "conductor";
  return "other";
}

function nearestStructure(structures: PlsAsset[], pt: number[]): PlsAsset | undefined {
  let best: PlsAsset | undefined;
  let bestD = Infinity;
  for (const s of structures) {
    const d = metersBetween(s.centroid!, pt);
    if (d < bestD) { bestD = d; best = s; }
  }
  return bestD <= 60 ? best : undefined;
}
