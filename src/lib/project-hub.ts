import type { PoleState, Span } from '@/components/pole-designer/types';
import type { LocalProjectPayload } from './local-project-file';
import type { ImportResult } from './importers/types';
import type { CatalogEntry } from './plscadd/library-catalog';
import type { ProjectCrsConfig } from './crs/persistence';
import { analyzeLine } from './pole-design/line-analysis';

export const PROJECT_STATUSES = {
  planning: { label: 'Not Started', phase: 'Scoping & Field Survey', tone: 'text-muted-foreground bg-muted' },
  active: { label: 'In Progress', phase: 'Structural Analysis & Loading', tone: 'text-info bg-info/10' },
  on_hold: { label: 'Under Review', phase: 'NESC Clearance & Audit', tone: 'text-warning bg-warning/10' },
  completed: { label: 'Completed', phase: 'Engineering Sign-off', tone: 'text-success bg-success/10' },
  archived: { label: 'Archived', phase: 'As-Built Record', tone: 'text-muted-foreground bg-muted' },
} as const;
export type ProjectStatus = keyof typeof PROJECT_STATUSES;
export const DIVISIONS = { distribution: 'Distribution', transmission: 'Transmission', communication: 'Communication' } as const;
export type Division = keyof typeof DIVISIONS;
export type HubDesign = LocalProjectPayload & { projectCrs?: ProjectCrsConfig | null; importedDataset?: ImportResult | null; libraryEntries?: CatalogEntry[]; savedAt?: number; constructionGrade?: 'B' | 'C' | 'N' };

export function validateProjectDesign(design: LocalProjectPayload): void {
  const ids = new Set<string>();
  for (const raw of design.poles) {
    const p = raw as PoleState;
    if (!p || typeof p.id !== 'string' || ids.has(p.id) || typeof p.label !== 'string' || !['wood','concrete','steel','iron'].includes(p.type) || !Number.isFinite(p.height_ft) || p.height_ft <= 0 || !Number.isFinite(p.groundEmbed_ft) || p.groundEmbed_ft < 0 || p.groundEmbed_ft >= p.height_ft || !Number.isFinite(p.layoutX_ft) || !Array.isArray(p.attachments)) throw new Error('Invalid pole geometry or duplicate pole IDs. No project data was changed.');
    ids.add(p.id);
    const attachments = new Set<string>();
    for (const a of p.attachments) {
      if (!a || typeof a.id !== 'string' || attachments.has(a.id) || !Number.isFinite(a.heightFromTop) || !a.props) throw new Error('Invalid attachment data.');
      attachments.add(a.id);
    }
  }
  const spans = new Set<string>();
  for (const raw of design.spans) {
    const s = raw as Span;
    if (!s || typeof s.id !== 'string' || spans.has(s.id) || !ids.has(s.fromPoleId) || !ids.has(s.toPoleId) || typeof s.fromRef !== 'string' || typeof s.toRef !== 'string' || !Number.isFinite(s.sag_ft) || s.sag_ft < 0 || !Number.isFinite(s.tension_lb) || s.tension_lb < 0) throw new Error('Invalid span or missing endpoint pole.');
    spans.add(s.id);
  }
}

export async function parseProjectImport(file: File): Promise<{ name: string; design: HubDesign; warnings: string[]; format: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const name = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  if (!file.size) throw new Error('The selected file is empty.');
  if (file.size > 80 * 1024 * 1024) throw new Error('Project import limit is 80 MB.');
  if (['json','polex','psi','poleproj'].includes(ext)) {
    const { parseLocalProjectFile } = await import('./local-project-file');
    const text = await file.text();
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid project file: expected a design object.');
    const parsed = parseLocalProjectFile(text);
    validateProjectDesign(parsed.design);
    return { name: parsed.projectName || name, design: parsed.design, warnings: [], format: 'Native design' };
  }
  if (ext === 'spida' || ext === 'calc') {
    const { parseSpidaProject } = await import('./spida/spida-import');
    const r = parseSpidaProject(await file.text());
    const design: HubDesign = { poles: r.poles, spans: r.spans };
    validateProjectDesign(design);
    return { name: r.projectName || name, design, warnings: r.warnings, format: 'Structural analysis exchange' };
  }
  if (ext === 'bak') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { readBakFile } = await import('./plscadd/bak/container');
    const { bakToDesign } = await import('./plscadd/bak/project');
    const { saveBakSource } = await import('./plscadd/bak/store');
    const archive = await readBakFile(bytes);
    const sourceId = crypto.randomUUID();
    const { embeddedDesign } = await import('./plscadd/bak/generate');
    const r = bakToDesign(archive, sourceId);
    // Archives written by POLE X PRO carry the full design: restore it verbatim.
    const own = embeddedDesign(archive);
    if (own) { r.poles = own.poles.map(p => ({ ...p, attributes: { ...p.attributes, bakSourceId: sourceId } })); r.spans = own.spans; r.warnings = ['Complete POLE X PRO design restored from the archive without loss.']; }
    if (!r.poles.length) throw new Error('The backup archive has no structures that can be restored.');
    const design: HubDesign = { poles: r.poles, spans: r.spans };
    validateProjectDesign(design);
    await saveBakSource(sourceId, bytes, file.name);
    return { name, design, warnings: [`${archive.entries.length} archive records preserved for lossless export.`, ...r.warnings], format: 'Line design backup archive' };
  }
  if (ext === 'pplx') {
    const { importFile } = await import('./importers');
    const result = await importFile(file);
    const payload = result.metadata?.pplx as { poles?: unknown[]; spans?: unknown[] } | undefined;
    if (!payload || !Array.isArray(payload.poles) || !payload.poles.length) throw new Error('This PPLX file contains no restorable poles.');
    const design: HubDesign = { poles: payload.poles as PoleState[], spans: (payload.spans ?? []) as Span[], importedDataset: result };
    validateProjectDesign(design);
    return { name, design, warnings: result.warnings.map(w => w.message), format: 'Engineering PPLX' };
  }
  if (ext === 'xlsx') {
    const buffer = await file.arrayBuffer();
    const { readAttribution } = await import('./plscadd/workbook');
    const XLSX = await import('xlsx');
    const book = XLSX.read(buffer, { type: 'array' });
    if (book.SheetNames.includes('_POLEX_Design')) {
      const design = readAttribution(buffer); validateProjectDesign(design);
      return { name, design, warnings: [], format: 'Attribution workbook' };
    }
    const { parseLibrary } = await import('./plscadd/library-catalog');
    const { entries } = parseLibrary(buffer, file.name);
    if (!entries.length) throw new Error('No compatible component property sets found.');
    return { name, design: { poles: [], spans: [], libraryEntries: entries }, warnings: [`${entries.length} component property sets. Library-only file: no pole geometry or connectivity supplied.`], format: 'Component library' };
  }
  if (!['kml','kmz','dxf'].includes(ext)) throw new Error('Choose JSON, POLEX, PSI, SPIDA, CALC, PPLX, BAK, XLSX, KML, KMZ or DXF.');
  const { importFile } = await import('./importers');
  const result = await importFile(file);
  const warnings = result.warnings.map(w => w.message);
  const { hasKmzNetwork, reconstructNetworkFromKml } = await import('./importers/kmz-network');
  let design: HubDesign = { poles: [], spans: [], importedDataset: result };
  if (hasKmzNetwork(result.featureCollection)) {
    const rebuilt = reconstructNetworkFromKml(result.featureCollection, () => crypto.randomUUID());
    design = { ...design, poles: rebuilt.poles, spans: rebuilt.spans };
    warnings.push(...rebuilt.report.issues);
  } else warnings.push('Imported drawing retained as reference geometry. Engineering poles and connectivity are not inferred from unverified markers.');
  if (!result.featureCollection.features.length) throw new Error('No drawing geometry found.');
  return { name, design, warnings, format: ext.toUpperCase() };
}

export function projectMetrics(design: HubDesign | null) {
  if (!design) return null;
  const poles = design.poles as PoleState[]; const spans = design.spans as Span[];
  const materials = [...new Set(poles.map(p => p.type))].join(' / ');
  const lengths = spans.map(s => s.span_ft);
  const route_ft = spans.length && lengths.every(v => Number.isFinite(v) && v > 0) ? lengths.reduce((a,b) => a+b, 0) : null;
  const district = design.nescDistrict;
  const grade = design.constructionGrade;
  const analysis = poles.length && grade && (district === 'heavy' || district === 'medium' || district === 'light') ? analyzeLine(poles, spans, { district, grade }) : null;
  const usages = analysis?.components.filter(c => c.group === 'Pole').map(c => c.usage_pct) ?? [];
  const maxUsage = usages.length && usages.every(v => v !== null && Number.isFinite(v)) ? Math.max(...usages.filter((v): v is number => v !== null)) : null;
  const progress = analysis ? Math.round(100 * analysis.structures.filter(s => s.report.overall === 'pass').length / poles.length) : null;
  return { poles: poles.length, spans: spans.length, materials, route_ft, features: design.importedDataset?.featureCollection.features.length ?? 0, library: design.libraryEntries?.length ?? 0, analysis: analysis?.status ?? null, maxUsage, progress, criteria: analysis ? `NESC ${district} / Grade ${grade}` : null };
}