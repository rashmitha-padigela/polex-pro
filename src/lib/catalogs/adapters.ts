// Reads catalog files into UniversalItem lists, keeping every raw field.
import type { CatalogCategory, SpecValue, UniversalItem } from './matching';

const key = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** canonical key -> [header aliases (normalized, unit-free), unit of canonical]. */
const ALIASES: Record<string, string[]> = {
  material: ['material', 'materialtype', 'poletype', 'armmaterial'],
  species: ['species', 'woodspecies'],
  class: ['class', 'poleclass', 'ansiclass'],
  stranding: ['stranding', 'strand', 'conductortype', 'conductorcode', 'codeword', 'size'],
  type: ['type', 'insulatortype', 'hardwaretype', 'kind', 'guytype', 'anchortype'],
  grade: ['grade', 'strandgrade'],
  framing: ['framing', 'framingcode', 'construction', 'assembly', 'structurecode'],
  height_ft: ['height', 'length', 'polelength', 'poleheight', 'totalheight'],
  tip_circ_in: ['tipcircumference', 'topcircumference', 'tipcirc'],
  groundline_circ_in: ['groundlinecircumference', 'groundcircumference', 'glcircumference'],
  top_diameter_in: ['topdiameter', 'tipdiameter'],
  butt_diameter_in: ['buttdiameter', 'basediameter'],
  mor_psi: ['mor', 'modulusofrupture', 'fiberstress', 'designfiberstress'],
  ultimate_load_lb: ['ultimateload', 'horizontalload', 'tiploadcapacity'],
  diameter_in: ['diameter', 'outsidediameter', 'od', 'conductordiameter', 'strandingdiameter'],
  weight_lb_ft: ['weight', 'unitweight', 'weightperfoot', 'linearweight'],
  area_kcmil: ['area', 'kcmil', 'crosssectionalarea'],
  rts_lb: ['rts', 'ratedtensilestrength', 'breakingstrength', 'ultimatetensilestrength', 'mbs'],
  voltage_kv: ['voltage', 'ratedvoltage', 'voltageclass', 'kv'],
  length_in: ['insulatorlength', 'bolt length', 'boltlength', 'sectionlength'],
  cantilever_lb: ['cantilever', 'cantileverstrength', 'specifiedcantileverload', 'scl'],
  tension_lb: ['tension', 'tensionstrength', 'specifiedmechanicalload', 'sml'],
  compression_lb: ['compression', 'compressionstrength'],
  length_ft: ['armlength', 'crossarmlength'],
  width_in: ['width', 'armwidth'],
  depth_in: ['depth', 'armdepth', 'thickness'],
  moment_ftlb: ['moment', 'momentcapacity', 'allowablemoment'],
  vertical_lb: ['verticalcapacity', 'verticalload'],
  transverse_lb: ['transversecapacity', 'transverseload'],
  ultimate_lb: ['ultimatestrength', 'ultimate', 'ratedstrength'],
  working_lb: ['workingload', 'workingloadlimit', 'wll'],
  holding_lb: ['holdingcapacity', 'holdingstrength'],
  phase_spacing_ft: ['phasespacing'],
  arm_length_ft: ['structurearmlength'],
};
const TEXT_KEYS = new Set(['material', 'species', 'class', 'stranding', 'type', 'grade', 'framing']);
const CANON_UNIT: Record<string, string> = {}; for (const k of Object.keys(ALIASES)) CANON_UNIT[k] = TEXT_KEYS.has(k) ? '' : k.split('_').slice(1).join('_');

/** Converts value with header unit hint to the canonical unit; undefined when unit is unknown/incompatible. */
function toCanonical(value: number, unit: string, canon: string): number | undefined {
  const u = unit.replace(/[^a-z/]/g, '');
  if (!u) return value;
  const F: Record<string, Record<string, number>> = {
    ft: { ft: 1, feet: 1, m: 3.28084, in: 1 / 12, mm: 0.00328084, cm: 0.0328084 },
    in: { in: 1, inch: 1, inches: 1, mm: 1 / 25.4, cm: 1 / 2.54, ft: 12, m: 39.3701 },
    lb: { lb: 1, lbs: 1, lbf: 1, kg: 2.20462, kgf: 2.20462, kn: 224.809, n: 0.224809, kip: 1000, kips: 1000 },
    lb_ft: { lbft: 1, 'lb/ft': 1, kgm: 0.671969, 'kg/m': 0.671969, 'kg/km': 0.000671969 },
    psi: { psi: 1, ksi: 1000, mpa: 145.038 },
    kv: { kv: 1, v: 0.001 },
    kcmil: { kcmil: 1, mcm: 1, mm2: 1.97352 },
    ftlb: { ftlb: 1, 'ft-lb': 1, knm: 737.562 },
  };
  const table = F[canon];
  const f = table?.[u] ?? table?.[u.replace('/', '')];
  return f == null ? undefined : value * f;
}

function lookup(): Map<string, string> { const m = new Map<string, string>(); for (const [c, list] of Object.entries(ALIASES)) list.forEach(a => m.set(key(a), c)); return m; }
const ALIAS_MAP = lookup();

export interface NormalizeReport { mapped: string[]; unmapped: string[]; rejected: string[] }
/** Maps raw fields to canonical specs; unknown fields stay only in raw, unit-ambiguous numbers are rejected. */
export function normalizeRecord(raw: Record<string, unknown>, category: CatalogCategory): { specs: Record<string, SpecValue>; report: NormalizeReport } {
  const specs: Record<string, SpecValue> = {};
  const report: NormalizeReport = { mapped: [], unmapped: [], rejected: [] };
  for (const [header, value] of Object.entries(raw)) {
    if (value == null || value === '') continue;
    const m = /^(.*?)[\s_]*(?:\(([^)]+)\)|\[([^\]]+)\]|_(ft|in|m|mm|cm|lb|lbs|kg|kn|n|psi|ksi|mpa|kv|kcmil|mm2))$/i.exec(header.trim());
    const name = key(m ? m[1] : header), unit = (m ? (m[2] ?? m[3] ?? m[4]) : '')?.toLowerCase() ?? '';
    let canon = ALIAS_MAP.get(name);
    if (canon === 'height_ft' && category === 'crossarm') canon = 'length_ft';
    if (canon === 'height_ft' && category === 'hardware') canon = 'length_in';
    if (canon === 'tension_lb' && category === 'conductor') canon = 'rts_lb';
    if (!canon) { report.unmapped.push(header); continue; }
    if (TEXT_KEYS.has(canon)) { specs[canon] = String(value).trim(); report.mapped.push(header); continue; }
    const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
    if (!Number.isFinite(n)) { report.rejected.push(`${header}: not numeric`); continue; }
    const c = toCanonical(n, unit, CANON_UNIT[canon]);
    if (c == null) { report.rejected.push(`${header}: unit "${unit}" not convertible`); continue; }
    specs[canon] = Math.round(c * 1e6) / 1e6; report.mapped.push(header);
  }
  return { specs, report };
}

const CATEGORY_HINTS: [RegExp, CatalogCategory][] = [
  [/crossarm|cross arm|xarm/i, 'crossarm'], [/insulator/i, 'insulator'], [/conductor|wire|cable/i, 'conductor'],
  [/guy|anchor|attach/i, 'attachment'], [/hardware|bolt|clamp|bracket|equipment/i, 'hardware'],
  [/structure|framing|assembly/i, 'structure'], [/pole/i, 'pole'],
];
export function categoryFromText(s: string): CatalogCategory | undefined { return CATEGORY_HINTS.find(([r]) => r.test(s))?.[1]; }

const first = (raw: Record<string, unknown>, names: string[]) => { for (const [k, v] of Object.entries(raw)) if (names.includes(key(k)) && v != null && v !== '') return String(v); };

export interface ParsedCatalog { items: UniversalItem[]; unclassified: Record<string, unknown>[]; warnings: string[] }
export function buildItems(records: { raw: Record<string, unknown>; hint: string }[], source: string): ParsedCatalog {
  const items: UniversalItem[] = [], unclassified: Record<string, unknown>[] = [], warnings: string[] = [];
  const unmapped = new Set<string>();
  records.forEach(({ raw, hint }, i) => {
    const category = categoryFromText(String(first(raw, ['category', 'componenttype', 'objecttype']) ?? '')) ?? categoryFromText(hint);
    if (!category) { unclassified.push(raw); return; }
    const { specs, report } = normalizeRecord(raw, category);
    report.unmapped.forEach(u => unmapped.add(u));
    report.rejected.forEach(r => warnings.push(`Row ${i + 1}: ${r}`));
    const label = first(raw, ['label', 'name', 'description', 'propertyset', 'stocknumber', 'partnumber', 'catalogname']) ?? `${category} ${i + 1}`;
    items.push({ id: `${source}#${i}`, category, label, manufacturer: first(raw, ['manufacturer', 'mfr', 'vendor', 'maker']), model: first(raw, ['model', 'modelnumber', 'partnumber', 'catalognumber', 'stocknumber']), specs, raw, source });
  });
  if (unclassified.length) warnings.push(`${unclassified.length} records have no recognizable component category; kept unmatched for review.`);
  if (unmapped.size) warnings.push(`Kept but not used for matching: ${[...unmapped].slice(0, 12).join(', ')}${unmapped.size > 12 ? '…' : ''}`);
  return { items, unclassified, warnings };
}

/** Flattens JSON client catalogs: arrays of records, or objects whose array keys name the category. */
export function recordsFromJson(data: unknown): { raw: Record<string, unknown>; hint: string }[] {
  const out: { raw: Record<string, unknown>; hint: string }[] = [];
  const flat = (o: Record<string, unknown>) => { const r: Record<string, unknown> = {}; const walk = (x: Record<string, unknown>, p: string) => { for (const [k, v] of Object.entries(x)) { if (v && typeof v === 'object' && !Array.isArray(v)) { const u = v as Record<string, unknown>; if ('value' in u && 'unit' in u) r[`${p}${k} (${u.unit})`] = u.value; else walk(u, `${p}${k}.`); } else if (!Array.isArray(v)) r[p ? `${p}${k}` : k] = v; } }; walk(o, ''); return r; };
  const visit = (v: unknown, hint: string) => {
    if (Array.isArray(v)) { v.forEach(x => x && typeof x === 'object' && !Array.isArray(x) ? out.push({ raw: flat(x as Record<string, unknown>), hint }) : undefined); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x && typeof x === 'object') visit(x, `${hint} ${k}`);
  };
  visit(data, '');
  // flattened keys like "dimensions.diameter" -> use leaf names for aliasing
  return out.map(r => ({ hint: r.hint, raw: Object.fromEntries(Object.entries(r.raw).map(([k, v]) => [k.split('.').pop()!, v])) }));
}

/** XML catalogs: every element carrying attributes is one record, its tag names the category. */
export function recordsFromXml(text: string): { raw: Record<string, unknown>; hint: string }[] {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML catalog could not be parsed.');
  const out: { raw: Record<string, unknown>; hint: string }[] = [];
  const all = doc.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.attributes.length < 2 || !categoryFromText(el.tagName)) continue;
    const raw: Record<string, unknown> = {};
    for (let j = 0; j < el.attributes.length; j++) raw[el.attributes[j].name] = el.attributes[j].value;
    out.push({ raw, hint: el.tagName });
  }
  return out;
}

export async function parseCatalogFile(file: File): Promise<ParsedCatalog & { format: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!file.size) throw new Error('The selected file is empty.');
  if (ext === 'json' || ext === 'spida' || ext === 'calc') {
    let data: unknown; try { data = JSON.parse(await file.text()); } catch { throw new Error('File is not valid JSON.'); }
    const recs = recordsFromJson(data); if (!recs.length) throw new Error('No catalog records found in JSON.');
    return { ...buildItems(recs, file.name), format: 'JSON catalog' };
  }
  if (ext === 'xml' || ext === 'pplc') {
    const recs = recordsFromXml(await file.text()); if (!recs.length) throw new Error('No catalog elements with attributes found.');
    return { ...buildItems(recs, file.name), format: 'XML catalog' };
  }
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    const XLSX = await import('xlsx');
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const recs: { raw: Record<string, unknown>; hint: string }[] = [];
    for (const name of book.SheetNames) XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets[name], { defval: null }).forEach(raw => recs.push({ raw, hint: ext === 'csv' ? file.name : name }));
    if (!recs.length) throw new Error('No rows found in spreadsheet.');
    return { ...buildItems(recs, file.name), format: 'Spreadsheet catalog' };
  }
  throw new Error('Choose a JSON, XML, PPLC, XLSX or CSV catalog file.');
}

/** Built-in/uploaded component library entries as universal items. */
export function itemsFromLibrary(entries: { category: string; label: string; stock: string; sheet: string; source: string; values: Record<string, unknown> }[]): UniversalItem[] {
  const map: Record<string, CatalogCategory> = { poles: 'pole', crossarms: 'crossarm', insulators: 'insulator', guys: 'attachment', equipment: 'hardware' };
  return entries.flatMap((e, i) => {
    const category = map[e.category]; if (!category) return [];
    const { specs } = normalizeRecord(e.values, category);
    return [{ id: `lib:${e.sheet}:${e.label}:${i}`, category, label: e.label, model: e.stock || undefined, specs, raw: e.values, source: e.source }];
  });
}
