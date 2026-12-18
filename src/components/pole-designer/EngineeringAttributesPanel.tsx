import { useEffect, useId, useState } from 'react';
import { RefreshCw, RotateCcw, Save, Sparkles } from 'lucide-react';
import { useServerFn } from '@tanstack/react-start';
import { lookupManufacturerSpecs } from '@/lib/plscadd/manufacturer-lookup.functions';
import { bestLibraryMatch, evaluateLookup, type Proposal } from '@/lib/plscadd/auto-resolve';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { PoleState, Span } from './types';
import { attributeRows, libraryPatch, type Field } from '@/lib/plscadd/attributes';
import { panelFields, savePanelAttributes } from '@/lib/plscadd/panel-attributes';
import { guyWireSizes, optionsWithSelected, ANCHOR_ROD_SIZES } from '@/lib/pole-assembly/guy-anchor';
import { findEntry, loadCatalog, type Category } from '@/lib/plscadd/library-catalog';

const inputClass = 'h-8 w-full min-w-0 rounded border border-input bg-background px-2 text-xs text-foreground';
export function EngineeringAttributesPanel({ poles, spans, poleId, attachmentId, onSave }: {
  poles: PoleState[]; spans: Span[]; poleId: string; attachmentId?: string;
  onSave: (poles: PoleState[], spans: Span[]) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const lookup = useServerFn(lookupManufacturerSpecs);
  const row = attributeRows(poles, spans).find(r => r.id === (attachmentId ? `${poleId}/${attachmentId}` : poleId));
  const catalog = loadCatalog();
  useEffect(() => { setDraft({}); setError(''); setProposals([]); }, [poleId, attachmentId]);
  if (!row) return null;
  const base = panelFields(row.tab);
  const category: Category = row.tab === 'crossarms' ? 'crossarms' : row.tab === 'insulators' ? 'insulators' : row.tab === 'guys' ? 'guys' : attachmentId ? 'equipment' : 'poles';
  const title = row.tab === 'crossarms' ? 'Crossarm Engineering Attributes' : row.tab === 'insulators' ? 'Insulator Engineering Attributes' : attachmentId ? 'Equipment Engineering Attributes' : 'Engineering Attributes';
  const hidden = new Set(['libraryValues', 'librarySource', 'librarySheet', 'materialLibraryValues', 'materialLibrarySource']);
  const extraValues = attachmentId ? poles.find(p => p.id === poleId)?.attachments.find(a => a.id === attachmentId)?.props : poles.find(p => p.id === poleId)?.attributes;
  const extras: Field[] = Object.keys(extraValues ?? {}).filter(key => !base.some(f => f.key === key) && !hidden.has(key) && !key.startsWith('_') && !['id', 'kind', 'attachments', 'attributes'].includes(key))
    .map(key => ({ key, label: key.replace(/_/g, ' '), kind: typeof row.values[key] === 'number' ? 'number' : undefined }));
  const fields = [...base, ...extras].filter(f => f.key !== 'species' || row.values.type === 'wood');
  const value = (key: string) => draft[key] ?? String(row.values[key] ?? '');
  const edit = (key: string, value: string) => { setDraft(prev => ({ ...prev, [key]: value })); setError(''); };
  const apply = (changes: Record<string, string>) => {
    try { const next = savePanelAttributes(poles, spans, poleId, attachmentId, changes, catalog); onSave(next.poles, next.spans); setDraft({}); setError(''); toast.success('Engineering attributes saved'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Attributes could not be saved.'); }
  };
  const autofill = (reset = false) => {
    const key = value('propertySet') || value('stockNumber');
    const entry = findEntry(catalog, category, key);
    const material = !attachmentId && findEntry(catalog, 'materials', value('materialPropertySet'));
    if (!entry && !material) { setError('Unresolved Library Item: select a matching property set before autofill or reset.'); return; }
    const changes: Record<string, string> = reset ? {} : { ...draft };
    if (entry) changes.propertySet = entry.label;
    if (material) changes.materialPropertySet = material.label;
    // Reset removes custom engineering overrides, never IDs, survey values or mount settings.
    if (reset) {
      const attrs = attachmentId ? poles.find(p => p.id === poleId)?.attachments.find(a => a.id === attachmentId)?.props : poles.find(p => p.id === poleId)?.attributes;
      const keys = ['modulus_ksi', 'mor_ksi', 'density_lb_ft3', 'ultimateLoad_kips', 'dragCoefficient', 'embedPercent', 'embedConstant_ft', 'pushBrace', 'baseConnect', 'inclinX_deg', 'inclinY_deg', 'weight_lb', 'windArea_ft2', 'iceArea_ft2', 'area_in2', 'ix_in4', 'iz_in4', 'sectionX_in3', 'sectionZ_in3', 'normalStress_psi', 'capacity_lb'];
      keys.forEach(k => { if (attrs?.[k] !== undefined) changes[k] = ''; });
      // Catalog fields are restored by the shared mutation before custom clears.
      if (entry) {
        const defaults = libraryPatch(entry);
        keys.forEach(k => { const v = defaults[k]; if (v !== undefined) changes[k] = String(v); });
      }
      if (material) { const defaults = libraryPatch(material); keys.forEach(k => { if (defaults[k] !== undefined) changes[k] = String(defaults[k]); }); }
    }
    apply(changes);
  };
  const autoResolve = async () => {
    setError(''); setProposals([]);
    const query = value('propertySet') || value('stockNumber') || value('name') || value('label');
    const match = bestLibraryMatch(catalog, category, query);
    if (match.entry) { toast.success(`Matched ${match.tier === 'client' ? 'client library' : 'standard reference'}: ${match.entry.label}`); apply({ ...draft, propertySet: match.entry.label }); return; }
    if (match.candidates.length > 1) { setError(`Several library items match "${query}": ${match.candidates.map(c => c.label).join(', ')}. Pick one in Property Set.`); return; }
    if (!query) { setError('Enter a part number, model or property set first.'); return; }
    const numeric = fields.filter(f => f.kind === 'number' && !f.readonly);
    const known = Object.fromEntries(fields.map(f => [f.key, value(f.key)]).filter(([, v]) => v));
    setBusy(true);
    try {
      const r = await lookup({ data: { category, query, known, fields: fields.filter(f => !f.readonly).map(f => ({ key: f.key, label: f.label })) } });
      if (r.error) { setError(r.error); return; }
      const current = Object.fromEntries(fields.map(f => [f.key, value(f.key)]));
      const list = evaluateLookup(r.items, current, new Set(numeric.map(f => f.key)));
      if (!list.length) { setError('No published values found. Nothing was filled.'); return; }
      setProposals(list); setPicked(new Set(list.filter(p => p.verdict === 'accepted').map(p => p.key)));
    } catch (e) { setError(e instanceof Error ? e.message : 'Lookup failed.'); } finally { setBusy(false); }
  };
  const acceptPicked = () => {
    const changes = { ...draft }; proposals.filter(p => picked.has(p.key) && p.verdict !== 'rejected' && !p.value.includes(' / ')).forEach(p => { changes[p.key] = p.value; });
    setProposals([]); apply(changes);
  };
  return <details open className="@container mt-3 min-w-0 border-t border-border pt-3" onKeyDown={e => e.stopPropagation()}>
    <summary className="cursor-pointer text-xs font-semibold">{title}</summary>
    <form className="mt-3 space-y-3" onSubmit={e => { e.preventDefault(); apply(draft); }}>
      <div className="grid grid-cols-1 gap-2 @min-[320px]:grid-cols-2">{fields.map(f => {
        const list = f.key === 'materialPropertySet' ? 'materials' : ['propertySet', 'stockNumber'].includes(f.key) ? category : undefined;
        const options = list ? catalog.filter(e => e.category === list) : [];
        return <label key={f.key} className="block min-w-0 space-y-1 text-[11px] text-muted-foreground"><span className="block break-words">{f.label}</span>
          {f.kind === 'enum' ? <select aria-label={f.label} className={inputClass} value={value(f.key)} onChange={e => edit(f.key, e.target.value)}><option value="">—</option>{value(f.key) && !f.options?.includes(value(f.key)) && <option>{value(f.key)}</option>}{(f.key === 'guyWireSize' ? guyWireSizes() : f.key === 'anchorRodSize' ? ANCHOR_ROD_SIZES : f.options)?.map(o => <option key={o}>{o}</option>)}</select>
            : <input aria-label={f.label} className={inputClass} type={f.kind === 'number' ? 'number' : 'text'} step="any" readOnly={f.readonly} value={value(f.key)} onChange={e => edit(f.key, e.target.value)} list={list ? `${id}-${f.key}` : undefined}/>}
          {list && <datalist id={`${id}-${f.key}`}>{options.map(e => <option key={`${e.sheet}:${e.label}`} value={f.key === 'stockNumber' ? e.stock || e.label : e.label}>{e.label}</option>)}</datalist>}
        </label>;
      })}</div>
      {proposals.length > 0 && <div className="space-y-1 rounded border border-border p-2 text-[11px]">
        <p className="font-semibold">Review web-sourced values</p>
        {proposals.map(p => <label key={p.key} className="flex items-start gap-2">
          <input type="checkbox" disabled={p.verdict === 'rejected' || p.value.includes(' / ')} checked={picked.has(p.key)} onChange={e => setPicked(prev => { const n = new Set(prev); e.target.checked ? n.add(p.key) : n.delete(p.key); return n; })}/>
          <span className="min-w-0 break-words"><b>{fields.find(f => f.key === p.key)?.label ?? p.key}</b>: {p.value} <span className={p.verdict === 'accepted' ? 'text-primary' : p.verdict === 'rejected' ? 'text-destructive' : 'text-warning'}>[{p.verdict === 'accepted' ? 'Verified' : p.verdict === 'verify' ? 'Needs check' : p.verdict === 'conflict' ? 'Conflict' : 'Rejected'} · {p.reason}]</span>
            {p.sources.filter(s => s.url).slice(0, 2).map(s => <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="ml-1 underline">{s.title || 'source'}</a>)}</span>
        </label>)}
        <div className="flex gap-1.5"><Button type="button" size="sm" disabled={!picked.size} onClick={acceptPicked}>Accept selected</Button><Button type="button" variant="ghost" size="sm" onClick={() => setProposals([])}>Discard</Button></div>
      </div>}
      {error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-1.5 [&>button]:h-auto [&>button]:min-h-8 [&>button]:max-w-full [&>button]:whitespace-normal [&>button]:px-1.5 [&>button]:text-[11px] [&>button]:break-words">
        <Button type="submit" size="sm" disabled={!Object.keys(draft).length}><Save className="size-3"/>Save Attributes</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => autofill()}><RefreshCw className="size-3"/>Autofill from Library</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void autoResolve()}><Sparkles className="size-3"/>{busy ? 'Searching sources…' : 'Smart Auto-Resolve'}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => autofill(true)}><RotateCcw className="size-3"/>Reset to Library</Button>
        {Object.keys(draft).length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => { setDraft({}); setError(''); }}>Cancel</Button>}
      </div>
    </form>
  </details>;
}