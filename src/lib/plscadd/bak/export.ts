// Exports a backup archive: the imported original is repacked verbatim
// (byte-identical inner stream) and design differences are reported, since
// edited values are not written into the original engineering records.
import type { PoleState, Span } from "@/components/pole-designer/types";
import { readBakFile, writeBakFile, packBakStream } from "./container";
import { readBakProject } from "./project";
import { loadBakSource } from "./store";
import { generateBak } from "./generate";

export function bakSourceIdOf(poles: PoleState[]): string | undefined {
  const ids = new Set(poles.map((p) => p.attributes?.bakSourceId).filter((v): v is string => typeof v === "string"));
  return ids.size === 1 ? [...ids][0] : undefined;
}

export function designDifferences(original: { label: string; station_ft: number; index: number }[], poles: PoleState[], spans: Span[], sectionCount: number): string[] {
  const notes: string[] = [];
  const byIdx = new Map(poles.map((p) => [Number(p.attributes?.bakStructureIndex), p]));
  for (const s of original) {
    const p = byIdx.get(s.index);
    if (!p) { notes.push(`${s.label} is not in the design; the archive keeps it unchanged.`); continue; }
    if (Math.abs(p.layoutX_ft - s.station_ft) > 1e-6) notes.push(`${p.label}: station moved in POLE X PRO; archive keeps ${s.station_ft} ft.`);
    if (p.label !== s.label) notes.push(`${p.label}: renamed; archive keeps "${s.label}".`);
  }
  const extra = poles.filter((p) => p.attributes?.bakStructureIndex == null).length;
  if (extra) notes.push(`${extra} pole(s) added in POLE X PRO are not written into the archive.`);
  const imported = spans.filter((s) => s.id.includes(":w")).length;
  if (spans.length - imported) notes.push(`${spans.length - imported} new span(s) are not written into the archive.`);
  if (imported < sectionCount) notes.push(`${sectionCount - imported} imported section(s) removed in POLE X PRO remain in the archive.`);
  return notes;
}

export async function exportBak(poles: PoleState[], spans: Span[], projectName?: string): Promise<{ bytes: Uint8Array; name: string; notes: string[]; generated?: boolean }> {
  const id = bakSourceIdOf(poles);
  // Designs created in POLE X PRO (no imported archive): build a new archive from the design.
  if (!id) { const g = await generateBak(poles, spans, projectName); return { bytes: g.bytes, name: g.name, notes: g.notes, generated: true }; }
  const src = await loadBakSource(id);
  if (!src) throw new Error("The original backup archive is no longer stored in this browser. Re-import the .bak file to export it.");
  const archive = await readBakFile(src.bytes);
  const project = readBakProject(archive);
  const bytes = await writeBakFile(archive);
  // Verify: the repacked file must reopen to the identical record stream.
  const check = packBakStream(await readBakFile(bytes)), orig = packBakStream(archive);
  if (check.length !== orig.length || check.some((b, i) => b !== orig[i])) throw new Error("Round-trip verification failed; export cancelled.");
  return { bytes, name: src.name, notes: designDifferences(project.structures, poles, spans, project.sections.length) };
}
