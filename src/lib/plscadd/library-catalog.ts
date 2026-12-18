import * as XLSX from 'xlsx';
import reference from './reference.json';

export type Value = string | number | null;
export type Tables = Record<string, Value[][]>;
export type Category = 'poles' | 'materials' | 'crossarms' | 'insulators' | 'guys' | 'equipment';
export interface CatalogEntry { category: Category; label: string; stock: string; sheet: string; source: string; values: Record<string, Value> }
export const normalize = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Punctuation distinguishes real library labels, including paired strand variants.
const identity = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
export const REFERENCE = reference as Tables;
export const SHEETS = Object.keys(REFERENCE);

export function categoryFor(sheet: string): Category | undefined {
  const n = normalize(sheet);
  if (n.includes('woodpolesp')) return 'poles';
  if (n.includes('materialproper')) return 'materials';
  if (n.includes('crossarmprop')) return 'crossarms';
  if (n.includes('insulator')) return 'insulators';
  if (n.includes('guy')) return 'guys';
  if (n.includes('equipment')) return 'equipment';
}

/** Spreadsheets turn pole stock numbers such as "4-40" into dates; restore them only when class and length confirm it. */
function repairStock(category: Category, stock: string, values: Record<string, Value>): string {
  const m = /^(\d{4})-(\d{2})-\d{2}T00:00:00/.exec(stock);
  if (category !== 'poles' || !m) return stock;
  const cls = String(values.poleclass ?? ''), len = Number(values.lengthft);
  return Number(m[2]) === Number(cls) && Number(m[1]) % 100 === len % 100 ? `${cls}-${len}` : stock;
}
/** Mixed connectivity/catalog sheets contain a second header after Property Set. */
export function catalogFromTables(tables: Tables, source: string): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  for (const [sheet, rows] of Object.entries(tables)) {
    const category = categoryFor(sheet);
    if (!category) continue;
    const mixed = !['poles', 'materials', 'crossarms'].includes(category);
    const marker = rows.findIndex(r => normalize(r[0]) === 'propertyset');
    const start = mixed ? (marker < 0 ? rows.findIndex(r => r.some(v => ['stocknumber', 'stochnumber'].includes(normalize(v)))) : marker + 1) : 0;
    if (start < 0) continue;
    const headers = rows[start];
    if (!headers) continue;
    for (const row of rows.slice(start + 1)) {
      if (typeof row[0] !== 'string' || !row[0].trim()) continue;
      const values: Record<string, Value> = {};
      headers.forEach((h, i) => { if (h != null && String(h).trim()) values[normalize(h)] = row[i] ?? null; });
      const stockIndex = headers.findIndex(h => ['stocknumber', 'stochnumber'].includes(normalize(h)));
      const stock = repairStock(category, stockIndex < 0 ? '' : String(row[stockIndex] ?? ''), values);
      if (stockIndex >= 0) values[normalize(headers[stockIndex])] = stock;
      entries.push({ category, label: row[0].trim(), stock, values, sheet, source });
    }
  }
  return entries;
}
export const BUILTIN = catalogFromTables(REFERENCE, 'PLS_CADD_ATTRIBUTION-2.xlsx');
export function parseLibrary(data: ArrayBuffer | string, filename: string): { tables: Tables; entries: CatalogEntry[] } {
  const book = XLSX.read(data, { type: typeof data === 'string' ? 'string' : 'array' });
  const tables: Tables = {};
  for (const sheet of book.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Value[]>(book.Sheets[sheet], { header: 1, defval: null, blankrows: false });
    let name = sheet;
    if (filename.toLowerCase().endsWith('.csv')) {
      const h = (rows[0] ?? []).map(normalize);
      name = h.some(v => v.includes('woodpolepropertylabel')) ? 'Wood pole sp-ansi_2017' : h.some(v => v.includes('crossarmpropertylabel') || v.includes('xinertia')) ? 'Cross Arm Properties' : h.some(v => v.includes('materiallabel')) ? 'Material proper ansi_05.1.2008' : filename.replace(/\.csv$/i, '');
    }
    tables[name] = rows;
  }
  const entries = catalogFromTables(tables, filename);
  if (!entries.length) throw new Error('No recognized property-set rows. Use the reference workbook headings; CSV filenames must identify the component category.');
  const keys = new Set<string>();
  for (const e of entries) {
    const key = `${e.category}:${e.sheet}:${identity(e.label)}`;
    if (keys.has(key)) throw new Error(`Duplicate property set: ${e.label}`);
    keys.add(key);
  }
  return { tables, entries };
}
export function findEntry(entries: CatalogEntry[], category: Category, key: string, sheet?: string) {
  const matches = entries.filter(e => e.category === category && (!sheet || e.sheet === sheet) && [e.label, e.stock].some(v => v && identity(v) === identity(key)));
  return matches.length === 1 ? matches[0] : undefined;
}
export function mergeCatalog(base: CatalogEntry[], added: CatalogEntry[]) {
  const map = new Map(base.map(e => [`${e.category}:${e.sheet}:${identity(e.label)}`, e]));
  added.forEach(e => map.set(`${e.category}:${e.sheet}:${identity(e.label)}`, e));
  return [...map.values()];
}
export function valueOf(e: CatalogEntry, ...headers: string[]) {
  for (const h of headers) { const v = e.values[normalize(h)]; if (v != null && v !== '') return v; }
}
export function loadCatalog(): CatalogEntry[] {
  if (typeof window === 'undefined') return BUILTIN;
  try {
    const saved = JSON.parse(localStorage.getItem('polex:attribution-library:v1') ?? '[]');
    return Array.isArray(saved) && saved.every(e => e && e.label && e.sheet && e.values) ? mergeCatalog(BUILTIN, saved) : BUILTIN;
  } catch { return BUILTIN; }
}