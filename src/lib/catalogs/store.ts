// Saved catalogs and confirmed mappings, reusable across projects (browser storage).
import type { UniversalItem, Verdict } from './matching';
export interface SavedMapping { sourceKey: string; targetId: string; verdict: Verdict; manual: boolean; at: number }
export interface SavedCatalog { id: string; name: string; items: UniversalItem[]; savedAt: number }
const KEY = 'polex:catalog-matching:v1';
interface Shape { catalogs: SavedCatalog[]; mappings: SavedMapping[] }
export function loadStore(): Shape {
  if (typeof window === 'undefined') return { catalogs: [], mappings: [] };
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return s && Array.isArray(s.catalogs) && Array.isArray(s.mappings) ? s : { catalogs: [], mappings: [] }; } catch { return { catalogs: [], mappings: [] }; }
}
export function saveStore(s: Shape) { localStorage.setItem(KEY, JSON.stringify(s)); }
/** Stable key for an item across files: category + manufacturer/model, else label + source. */
export const itemKey = (i: UniversalItem) => `${i.category}|${(i.manufacturer ?? '').toLowerCase()}|${(i.model ?? '').toLowerCase()}|${i.model ? '' : i.label.toLowerCase()}`;
