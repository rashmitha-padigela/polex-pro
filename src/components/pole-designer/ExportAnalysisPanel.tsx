import { useMemo, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Download, FileText, Pencil, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import type { PoleState, Span } from './types';
import type { StructuralOptions } from '@/lib/pole-design/structural';
import { attributeRows } from '@/lib/plscadd/attributes';
import { loadCatalog } from '@/lib/plscadd/library-catalog';
import { lookupManufacturerSpecs } from '@/lib/plscadd/manufacturer-lookup.functions';
import { applyCorrections, auditDesign, exactLibraryCorrections, fieldsForRow, newAuditSession, safeWebCorrections, type AuditSession, type Correction } from '@/lib/plscadd/export-audit';
import { auditExcelBlob, buildAuditPdf, deliverAuditBlob } from '@/lib/plscadd/export-audit-download';

export function ExportAnalysisPanel({ poles, spans, opts, session, scopePoleIds, scopeLabel, onChange, onSession }: { poles: PoleState[]; spans: Span[]; opts: StructuralOptions; session: AuditSession | null; scopePoleIds?: string[] | null; scopeLabel?: string; onChange: (p: PoleState[], s: Span[]) => void; onSession: (s: AuditSession | null) => void }) {
  const scopeSet = useMemo(() => (scopePoleIds?.length ? new Set(scopePoleIds) : null), [scopePoleIds]);
  const scopedPoles = useMemo(() => (scopeSet ? poles.filter(p => scopeSet.has(p.id)) : poles), [poles, scopeSet]);
  const scopedSpans = useMemo(() => (scopeSet ? spans.filter(s => scopeSet.has(s.fromPoleId) || scopeSet.has(s.toPoleId)) : spans), [spans, scopeSet]);
  const scopedOpts = useMemo(() => (scopeSet ? { ...opts, poles } : opts), [opts, poles, scopeSet]);
  const current = useMemo(() => auditDesign(scopedPoles, scopedSpans, scopedOpts), [scopedPoles, scopedSpans, scopedOpts]);
  const latest = useRef({ poles, spans, opts, session }); latest.current = { poles, spans, opts, session };
  const lookup = useServerFn(lookupManufacturerSpecs);
  const [filter, setFilter] = useState('fail'), [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ rowId: string; key: string } | null>(null), [value, setValue] = useState('');
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState(''), [error, setError] = useState('');
  const stop = useRef(false);
  const reportSession = session ?? newAuditSession(poles, spans, opts);
  const scopedBefore = useMemo(() => {
    if (!scopeSet) return reportSession.before;
    const origPoles = reportSession.original.poles.filter(p => scopeSet.has(p.id));
    const origSpans = reportSession.original.spans.filter(s => scopeSet.has(s.fromPoleId) || scopeSet.has(s.toPoleId));
    return auditDesign(origPoles, origSpans, { ...opts, poles: reportSession.original.poles });
  }, [reportSession, scopeSet, opts]);
  const scopedReportSession = useMemo(() => (scopeSet ? { ...reportSession, before: scopedBefore } : reportSession), [reportSession, scopeSet, scopedBefore]);
  const rows = useMemo(() => attributeRows(scopedPoles, scopedSpans), [scopedPoles, scopedSpans]);
  const visible = current.checks.filter(c => (filter === 'all' || c.status === filter) && `${c.feature} ${c.label} ${c.reason}`.toLowerCase().includes(search.toLowerCase()));
  const commit = (corrections: Correction[], automatic: boolean) => {
    const state = latest.current;
    const result = applyCorrections(state.poles, state.spans, corrections, state.opts, automatic);
    const base = state.session ?? newAuditSession(state.poles, state.spans, state.opts);
    onSession({ ...base, history: [...base.history, result.event] }); onChange(result.poles, result.spans);
    return result;
  };
  const manual = () => {
    if (!editing) return;
    try { commit([{ ...editing, value, source: 'Manual entry; user supplied', urls: [] }], false); setEditing(null); setError(''); toast.success('Saved and revalidated'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Correction failed.'); }
  };
  const automatic = async () => {
    setBusy(true); setError(''); stop.current = false;
    const started = latest.current, fingerprint = JSON.stringify([started.poles, started.spans]);
    const proposals: Correction[] = [];
    const eligible = rows.filter(r => current.checks.some(c => c.rowId === r.id && c.status === 'fail'));
    let attempted = 0;
    try {
      for (let i = 0; i < eligible.length; i++) {
        if (stop.current) break;
        const row = eligible[i]; setProgress(`${i + 1} / ${eligible.length} · ${row.values.label || row.values.name || row.id}`);
        const local = exactLibraryCorrections(row, loadCatalog()); proposals.push(...local);
        if (local.length || row.tab === 'spans' || row.tab === 'joints') continue;
        const query = String(row.values.stockNumber || row.values.propertySet || '').trim();
        if (!query) continue;
        const fields = fieldsForRow(row).filter(f => !f.readonly && current.checks.some(c => c.rowId === row.id && c.key === f.key && c.status === 'fail') && !String(row.values[f.key] ?? '').trim());
        if (!fields.length) continue;
        attempted++;
        const result = await lookup({ data: { category: row.tab, query, known: row.values, fields: fields.map(f => ({ key: f.key, label: f.label })) } });
        if (result.error) throw new Error(result.error); // All lookup failures stop the batch, never retry or switch models.
        proposals.push(...safeWebCorrections(row, result.items));
      }
      if (stop.current) { setProgress('Stopped; no changes applied.'); return; }
      if (JSON.stringify([latest.current.poles, latest.current.spans]) !== fingerprint) throw new Error('Design changed during lookup. No corrections applied; run again.');
      if (!proposals.length) {
        const base = latest.current.session ?? newAuditSession(started.poles, started.spans, started.opts);
        onSession({ ...base, history: [...base.history, { at: new Date().toISOString(), mode: 'automatic', changes: [], beforeFailed: current.failed, afterFailed: current.failed, note: `No safe values found; ${attempted} official-source searches. Existing values preserved.` }] });
        setProgress('No verified correction available. Remaining failures need source data or engineering review.'); return;
      }
      const result = commit(proposals, true); setProgress(`${proposals.length} verified missing values applied · ${result.after.failed} failures remain`); toast.success('Corrections applied and revalidated');
    } catch (e) { setError(e instanceof Error ? e.message : 'Automatic correction failed. No changes applied.'); }
    finally { setBusy(false); }
  };
  const download = (kind: 'pdf' | 'excel') => {
    try { const blob = kind === 'pdf' ? buildAuditPdf(current, scopedReportSession).output('blob') : auditExcelBlob(current, scopedReportSession); deliverAuditBlob(blob, `pole-x-pro-export-analysis.${kind === 'pdf' ? 'pdf' : 'xlsx'}`); }
    catch (e) { setError(e instanceof Error ? e.message : 'Report could not be downloaded.'); }
  };
  const restore = () => {
    if (!session || !window.confirm('Restore the original design captured before corrections? Current changes will be replaced.')) return;
    const after = auditDesign(session.original.poles, session.original.spans, opts);
    onSession({ ...session, history: [...session.history, { at: new Date().toISOString(), mode: 'restore', changes: [], beforeFailed: current.failed, afterFailed: after.failed, note: 'Restored the preserved original design.' }] });
    onChange(structuredClone(session.original.poles), structuredClone(session.original.spans));
  };
  const editRow = editing ? rows.find(r => r.id === editing.rowId) : undefined;
  return <section aria-label="Export Analysis & Correction" className="min-w-0 space-y-3 border-b border-border pb-4" onKeyDown={e => e.stopPropagation()}>
    <header className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-primary"/>Export Analysis & Correction{scopeLabel ? ` · ${scopeLabel}` : ''}</h3><strong className={current.status === 'pass' ? 'text-success' : 'text-destructive'}>{current.status.toUpperCase()}</strong></header>
    <div className="grid grid-cols-3 gap-2 text-xs">{[['Passed', scopedBefore.passed, current.passed], ['Failed', scopedBefore.failed, current.failed], ['Not applicable', scopedBefore.notApplicable, current.notApplicable]].map(([title, before, after]) => <div key={String(title)} className="min-w-0 border-l-2 border-primary pl-2"><p className="break-words text-muted-foreground">{title}</p><p className="font-semibold">{before} → {after}</p><p className="text-[10px] text-muted-foreground">Before → After</p></div>)}</div>
    <div className="flex flex-wrap gap-1.5"><Button size="sm" disabled={busy || !current.failed} onClick={() => void automatic()}><Sparkles className="size-3"/>{busy ? 'Validating sources…' : 'Automatic Correction'}</Button>{busy && <Button size="sm" variant="outline" onClick={() => { stop.current = true; }}>Stop after current search</Button>}<Button size="sm" variant="outline" disabled={busy} onClick={() => { onSession(newAuditSession(poles, spans, opts)); setProgress('Analysis regenerated from current design.'); }}>Start new comparison</Button><Button size="sm" variant="ghost" disabled={!session || busy} onClick={restore}><RotateCcw className="size-3"/>Restore Original</Button></div>
    <p className="text-[11px] text-muted-foreground">Automatic corrections fill missing values only; existing geometry and conflicting values remain unchanged. AI web values require two agreeing official references. Searches use AI credits. PASS covers listed checks, not complete NESC certification.</p>
    {progress && <p role="status" className="break-words text-xs text-primary">{progress}</p>}{error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2"><input aria-label="Search export checks" className="h-8 min-w-0 flex-1 rounded border border-input bg-background px-2 text-xs" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search attributes and failures"/><select aria-label="Export check status" className="h-8 rounded border border-input bg-background px-2 text-xs" value={filter} onChange={e => setFilter(e.target.value)}><option value="fail">Failed</option><option value="pass">Passed</option><option value="all">All checks</option><option value="not-applicable">Not applicable</option></select></div>
    <div className="max-h-96 overflow-auto"><table className="w-full min-w-[720px] text-[11px]"><thead className="sticky top-0 bg-muted"><tr>{['Feature / attribute', 'Value', 'Result', 'Reason / solution', 'Correction'].map(h => <th key={h} className="px-2 py-2 text-left">{h}</th>)}</tr></thead><tbody>{visible.map(c => <tr key={c.id} className="border-b border-border"><td className="max-w-40 break-words px-2 py-2"><b>{c.feature}</b><p>{c.label}</p></td><td className="max-w-28 break-words px-2">{c.value || '—'}</td><td className={c.status === 'fail' ? 'px-2 text-destructive' : c.status === 'pass' ? 'px-2 text-success' : 'px-2 text-muted-foreground'}>{c.status.toUpperCase()}</td><td className="max-w-72 break-words px-2 py-2"><p>{c.reason}</p>{c.solution && <p className="mt-1 text-muted-foreground">{c.solution}</p>}</td><td className="px-2">{c.status === 'fail' && <Button aria-label={`Manual correction ${c.feature} ${c.label}`} variant="outline" size="sm" disabled={busy || !rows.some(r => r.id === c.rowId)} onClick={() => { const row = rows.find(r => r.id === c.rowId); const field = row && fieldsForRow(row).find(f => f.key === c.key && !f.readonly); const first = field ?? (row && fieldsForRow(row).find(f => !f.readonly)); if (!first) return; setEditing({ rowId: c.rowId, key: first.key }); setValue(String(row?.values[first.key] ?? '')); }}><Pencil className="size-3"/>Manual</Button>}</td></tr>)}</tbody></table>{!visible.length && <p className="py-3 text-xs text-muted-foreground">No matching checks.</p>}</div>
    {editing && editRow && <form aria-label="Manual attribute correction" className="space-y-2 border-t border-border pt-3" onSubmit={e => { e.preventDefault(); manual(); }}><p className="text-xs font-semibold">{editRow.values.label || editRow.values.name || editRow.id}</p><div className="flex flex-wrap gap-2"><select aria-label="Attribute to correct" className="h-8 max-w-full rounded border border-input bg-background px-2 text-xs" value={editing.key} onChange={e => { setEditing({ ...editing, key: e.target.value }); setValue(String(editRow.values[e.target.value] ?? '')); }}>{fieldsForRow(editRow).filter(f => !f.readonly).map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select><input aria-label="Corrected attribute value" className="h-8 min-w-0 flex-1 rounded border border-input bg-background px-2 text-xs" value={value} onChange={e => setValue(e.target.value)}/><Button size="sm" type="submit">Save & Revalidate</Button><Button size="sm" variant="ghost" type="button" onClick={() => setEditing(null)}>Cancel</Button></div></form>}
    <details><summary className="cursor-pointer text-xs font-semibold">Correction history ({session?.history.length ?? 0})</summary><ul className="mt-2 space-y-2 text-[11px]">{session?.history.map((e, i) => <li key={`${e.at}:${i}`} className="break-words"><b>{e.mode.toUpperCase()}</b> · {e.at} · {e.beforeFailed} → {e.afterFailed} failures{e.note && <p>{e.note}</p>}{e.changes.map(c => <p key={`${c.rowId}:${c.key}`}>{c.rowId} / {c.key}: {c.before || 'missing'} → {c.after} · {c.source}{c.urls.map(url => <a key={url} href={url} target="_blank" rel="noreferrer" className="ml-2 text-primary underline">Source</a>)}</p>)}</li>)}</ul></details>
    <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => download('pdf')}><FileText className="size-3"/>Analysis PDF</Button><Button variant="outline" size="sm" onClick={() => download('excel')}><Download className="size-3"/>Analysis Excel</Button></div>
  </section>;
}