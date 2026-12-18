import { Fragment, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Upload, Save, Download, ChevronDown, ChevronRight } from 'lucide-react';
import { CATEGORIES, CATEGORY_LABELS, canMapManually, findDuplicates, matchCatalog, type CatalogCategory, type ItemMatch, type UniversalItem, type Verdict } from '@/lib/catalogs/matching';
import { itemsFromLibrary, parseCatalogFile } from '@/lib/catalogs/adapters';
import { itemKey, loadStore, saveStore, type SavedMapping } from '@/lib/catalogs/store';
import { standardConductorItems } from '@/lib/catalogs/standard-conductors';
import { loadCatalog } from '@/lib/plscadd/library-catalog';
import { designParts, type DesignPart } from '@/lib/catalogs/design-items';
import type { PoleState, Span } from '@/components/pole-designer/types';

const TONE: Record<Verdict | 'missing', string> = {
  exact: 'bg-success/10 text-success', compatible: 'bg-info/10 text-info', review: 'bg-warning/10 text-warning',
  conflict: 'bg-destructive/10 text-destructive', incompatible: 'bg-destructive/10 text-destructive', missing: 'bg-muted text-muted-foreground',
};
const LABEL: Record<Verdict | 'missing', string> = { exact: 'Exact part', compatible: 'Compatible', review: 'Needs review', conflict: 'Conflict', incompatible: 'Incompatible', missing: 'Missing' };

export function CatalogMatchingDialog({ open, onClose, poles = [], spans = [] }: { open: boolean; onClose: () => void; poles?: PoleState[]; spans?: Span[] }) {
  const [source, setSource] = useState<{ name: string; items: UniversalItem[]; warnings: string[]; unclassified: number } | null>(null);
  const [extraRef, setExtraRef] = useState<{ name: string; items: UniversalItem[] } | null>(null);
  const [store, setStore] = useState(loadStore);
  const [cat, setCat] = useState<CatalogCategory | 'all'>('all');
  const [filter, setFilter] = useState<Verdict | 'missing' | 'all'>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const srcRef = useRef<HTMLInputElement>(null), refRef = useRef<HTMLInputElement>(null);

  const reference = useMemo(() => [...itemsFromLibrary(loadCatalog()), ...standardConductorItems(), ...store.catalogs.flatMap(c => c.items), ...(extraRef?.items ?? [])], [store, extraRef]);
  const matches = useMemo(() => (source ? matchCatalog(source.items, reference) : []), [source, reference]);
  const dupes = useMemo(() => (source ? findDuplicates(source.items) : []), [source]);
  const savedMap = useMemo(() => new Map(store.mappings.map(m => [m.sourceKey, m])), [store]);
  const refById = useMemo(() => new Map(reference.map(r => [r.id, r])), [reference]);

  const effective = (m: ItemMatch) => {
    const chosen = manual[m.item.id] ?? savedMap.get(itemKey(m.item))?.targetId;
    const r = chosen ? m.candidates.find(c => c.targetId === chosen) : undefined;
    return r ? { result: r, status: r.verdict as Verdict, manual: true } : { result: m.best, status: m.status, manual: false };
  };
  const rows = matches.filter(m => (cat === 'all' || m.item.category === cat) && (filter === 'all' || effective(m).status === filter));
  const counts = matches.reduce<Record<string, number>>((a, m) => { const s = effective(m).status; a[s] = (a[s] ?? 0) + 1; return a; }, {});

  function useDesign() {
    const items = designParts(poles, spans);
    if (!items.length) { toast.error('The design has no poles, wires or equipment yet.'); return; }
    setSource({ name: 'Current design', items, warnings: [], unclassified: 0 }); setManual({}); setFilter('all');
    toast.success(`${items.length} distinct part(s) found in ${poles.length} pole(s) and ${spans.length} wire(s)`);
  }
  async function load(file: File | undefined, target: 'source' | 'ref') {
    if (!file) return;
    try {
      const p = await parseCatalogFile(file);
      if (!p.items.length) throw new Error('No component records with a recognizable category.');
      if (target === 'source') { setSource({ name: file.name, items: p.items, warnings: p.warnings, unclassified: p.unclassified.length }); setManual({}); }
      else setExtraRef({ name: file.name, items: p.items });
      toast.success(`${p.items.length} items read from ${file.name} (${p.format})`);
      p.warnings.slice(0, 3).forEach(w => toast.warning(w));
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not read catalog'); }
  }
  function saveAll() {
    if (!source) return;
    const mappings: SavedMapping[] = [...store.mappings];
    let n = 0;
    for (const m of matches) {
      const e = effective(m);
      if (!e.result || !['exact', 'compatible'].includes(e.status) && !e.manual) continue;
      if (!canMapManually(e.result)) continue;
      const k = itemKey(m.item); const i = mappings.findIndex(x => x.sourceKey === k);
      const rec = { sourceKey: k, targetId: e.result.targetId, verdict: e.result.verdict, manual: e.manual, at: Date.now() };
      if (i >= 0) mappings[i] = rec; else mappings.push(rec); n++;
    }
    const catalogs = [...store.catalogs.filter(c => c.name !== source.name), { id: crypto.randomUUID(), name: source.name, items: source.items, savedAt: Date.now() }];
    const next = { catalogs, mappings }; saveStore(next); setStore(next);
    toast.success(`Saved catalog and ${n} confirmed mappings for reuse in every project.`);
  }
  async function exportXlsx() {
    const XLSX = await import('xlsx');
    const out = matches.map(m => { const e = effective(m); const t = e.result ? refById.get(e.result.targetId) : undefined; return {
      Category: CATEGORY_LABELS[m.item.category], Item: m.item.label, Manufacturer: m.item.manufacturer ?? '', Model: m.item.model ?? '', Status: LABEL[e.status], Manual: e.manual ? 'Yes' : 'No',
      'Matched item': t?.label ?? '', 'Matched source': t?.source ?? '', Score: e.result?.score ?? '',
      Checks: e.result?.checks.map(c => `${c.key}: ${c.source ?? '—'} vs ${c.target ?? '—'} (${c.note})`).join('; ') ?? '',
      ...Object.fromEntries(Object.entries(m.item.specs).map(([k, v]) => [`spec ${k}`, v])) }; });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(out), 'Matches');
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(source!.items.map(i => ({ Category: i.category, Label: i.label, ...i.raw }))), 'Original data');
    XLSX.writeFile(book, `${source!.name.replace(/\.[^.]+$/, '')}_catalog_matching.xlsx`);
  }
  function exportJson() {
    const blob = new Blob([JSON.stringify({ format: 'polex-universal-catalog', version: 1, items: source!.items }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${source!.name.replace(/\.[^.]+$/, '')}_universal.json`; a.click(); URL.revokeObjectURL(a.href);
  }

  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-hidden flex flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Engineering Catalog Matching</DialogTitle>
          <DialogDescription>Items match only when material, dimensions and ratings agree. Names never count; uncertain matches wait for your review.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button size="sm" onClick={() => srcRef.current?.click()}><Upload /> Import catalog</Button>
          <Button size="sm" variant="secondary" onClick={useDesign}>Check design parts</Button>
          <Button size="sm" variant="outline" onClick={() => refRef.current?.click()}><Upload /> Add reference catalog</Button>
          <input ref={srcRef} type="file" hidden accept=".json,.spida,.calc,.xml,.pplc,.xlsx,.xls,.csv" onChange={e => { load(e.target.files?.[0], 'source'); e.target.value = ''; }} />
          <input ref={refRef} type="file" hidden accept=".json,.spida,.calc,.xml,.pplc,.xlsx,.xls,.csv" onChange={e => { load(e.target.files?.[0], 'ref'); e.target.value = ''; }} />
          <span className="text-muted-foreground">Reference: {reference.length} items (built-in library{store.catalogs.length ? ` + ${store.catalogs.length} saved` : ''}{extraRef ? ` + ${extraRef.name}` : ''})</span>
          {source && <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={saveAll}><Save /> Save for reuse</Button>
            <Button size="sm" variant="outline" onClick={exportXlsx}><Download /> Excel</Button>
            <Button size="sm" variant="outline" onClick={exportJson}><Download /> JSON</Button>
          </div>}
        </div>
        {!source ? <div className="rounded-md border border-dashed border-border p-10 text-center text-sm text-muted-foreground">Click “Check design parts” to match the poles, wires and equipment in this design, or import a pole, conductor, insulator, crossarm, hardware, attachment or structure catalog (JSON, XML, PPLC, XLSX, CSV).</div> : <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {([['Exact matches', (counts.exact ?? 0) + (counts.compatible ?? 0), 'exact'], ['Needs review', counts.review ?? 0, 'review'], ['Conflicts', counts.conflict ?? 0, 'conflict'], ['Unmatched', counts.missing ?? 0, 'missing']] as const).map(([l, n, f]) => (
              <button key={l} onClick={() => setFilter(f)} className={`rounded border border-border p-2 text-left ${TONE[f]}`}><div className="text-lg font-semibold tabular-nums">{n}</div><div>{l}</div></button>))}
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(['all', 'exact', 'compatible', 'review', 'conflict', 'missing'] as const).map(s => (
              <button key={s} onClick={() => setFilter(s)} className={`rounded px-2 py-1 border border-border ${filter === s ? 'bg-accent' : ''}`}>{s === 'all' ? `All ${matches.length}` : `${LABEL[s]} ${counts[s] ?? 0}`}</button>))}
            <select value={cat} onChange={e => setCat(e.target.value as CatalogCategory | 'all')} className="ml-auto h-7 rounded border border-border bg-background px-2">
              <option value="all">All categories</option>{CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
            </select>
          </div>
          {(source.warnings.length > 0 || dupes.length > 0) && <div className="rounded border border-warning/40 bg-warning/10 p-2 text-xs space-y-0.5 max-h-24 overflow-auto">
            {dupes.map((g, i) => <div key={i}>Duplicate specs: {g.map(x => x.label).join(' = ')}</div>)}
            {source.warnings.map((w, i) => <div key={`w${i}`}>{w}</div>)}
          </div>}
          <div className="flex-1 overflow-auto rounded border border-border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface text-left text-muted-foreground"><tr><th className="p-2 w-6" /><th className="p-2">Imported item</th><th className="p-2">Category</th><th className="p-2">Status</th><th className="p-2">Matched to</th><th className="p-2">Manual mapping</th></tr></thead>
              <tbody>{rows.map(m => { const e = effective(m); const t = e.result ? refById.get(e.result.targetId) : undefined; const open = expanded === m.item.id; return (<Fragment key={m.item.id}>
                <tr className="border-t border-border align-top">
                  <td className="p-2"><button aria-label="Show checks" onClick={() => setExpanded(open ? null : m.item.id)}>{open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</button></td>
                  <td className="p-2"><div className="font-medium">{m.item.label}</div><div className="text-muted-foreground">{[m.item.manufacturer, m.item.model].filter(Boolean).join(' · ')}</div>{'usedBy' in m.item && <div className="text-muted-foreground">Used on {(m.item as DesignPart).usedBy.length}: {(m.item as DesignPart).usedBy.slice(0, 6).join(', ')}{(m.item as DesignPart).usedBy.length > 6 ? '…' : ''}</div>}</td>
                  <td className="p-2">{CATEGORY_LABELS[m.item.category]}</td>
                  <td className="p-2"><span className={`rounded px-1.5 py-0.5 ${TONE[e.status]}`}>{LABEL[e.status]}{e.manual ? ' (manual)' : ''}</span></td>
                  <td className="p-2">{t ? <><div>{t.label}</div><div className="text-muted-foreground">{t.source} · {e.result!.score}%</div></> : <span className="text-muted-foreground">No technically compatible item</span>}</td>
                  <td className="p-2"><select className="h-7 max-w-48 rounded border border-border bg-background px-1" value={manual[m.item.id] ?? ''} onChange={ev => setManual(s => ({ ...s, [m.item.id]: ev.target.value }))}>
                    <option value="">Automatic</option>
                    {m.candidates.filter(canMapManually).slice(0, 25).map(c => <option key={c.targetId} value={c.targetId}>{refById.get(c.targetId)?.label} — {LABEL[c.verdict]}</option>)}
                  </select></td>
                </tr>
                {open && <tr className="bg-muted/40"><td /><td colSpan={5} className="p-2">
                  {e.result ? <div className="grid grid-cols-[auto_auto_auto_1fr] gap-x-4">{e.result.checks.map(c => <Fragment key={c.key}><span className="font-mono">{c.key}</span><span>{String(c.source ?? '—')}</span><span>{String(c.target ?? '—')}</span><span className={c.ok === false ? 'text-destructive' : c.ok === null ? 'text-warning' : 'text-success'}>{c.note}</span></Fragment>)}</div>
                    : <div>Required for a match: {Object.entries(m.item.specs).map(([k, v]) => `${k}=${v}`).join(', ') || 'no technical specifications were found in this record'}.</div>}
                </td></tr>}
              </Fragment>); })}</tbody>
            </table>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}
