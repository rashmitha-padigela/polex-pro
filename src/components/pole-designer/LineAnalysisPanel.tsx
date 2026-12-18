import { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { analyzeLine, lineTables, lineCsv } from '@/lib/pole-design/line-analysis';
import { captureStructure } from '@/lib/pole-design/viewport-capture';
import type { StructuralOptions } from '@/lib/pole-design/structural';
import type { PoleState, Span } from './types';

const format = (v: unknown) => typeof v === 'number' ? Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—' : v == null ? '—' : String(v);
export function LineAnalysisPanel({ poles, allPoles, spans, opts, scopeLabel, onSelect }: { poles: PoleState[]; allPoles?: PoleState[]; spans: Span[]; opts: StructuralOptions; scopeLabel?: string; onSelect: (s: { poleId: string; attachmentId?: string; spanId?: string }) => void }) {
  const analysisOpts = useMemo(() => (allPoles?.length ? { ...opts, poles: allPoles } : opts), [opts, allPoles]);
  const r = useMemo(() => analyzeLine(poles, spans, analysisOpts), [poles, spans, analysisOpts]);
  const [busy, setBusy] = useState(false);
  const fileSlug = scopeLabel ? scopeLabel.replace(/\W+/g, '_').toLowerCase() : 'line';
  const exportPdf = async () => {
    setBusy(true);
    try {
      const { buildLineAnalysisPdf } = await import('@/lib/pdf/line-analysis-pdf');
      const images = new Map(poles.map(p => [p.id, captureStructure(p.id)]));
      buildLineAnalysisPdf(r, images).save(`pole-x-pro-${fileSlug}-analysis.pdf`);
    } catch { toast.error('Line report could not be exported. Try again.'); } finally { setBusy(false); }
  };
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob(['\uFEFF', lineCsv(r)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `pole-x-pro-${fileSlug}-analysis.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const heading = scopeLabel ? `Pole Analysis · ${scopeLabel}` : 'Line Analysis';
  const spanText = scopeLabel ? `${r.spans.length} connected span${r.spans.length === 1 ? '' : 's'}` : `${r.spans.length} span${r.spans.length === 1 ? '' : 's'}`;
  return <section className="min-w-0 space-y-3" aria-label={scopeLabel ? `Selected Pole Analysis (${scopeLabel})` : 'Full Line Analysis'}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
      <div><h3 className="text-sm font-semibold">{heading}</h3><p className="text-xs text-muted-foreground">{poles.length} {poles.length === 1 ? 'pole' : 'poles'} · {spanText} · Grade {opts.grade} · {opts.district}</p></div>
      <strong className={cn('text-lg', r.status === 'pass' ? 'text-success' : 'text-destructive')}>{r.status.toUpperCase()}</strong>
      <div className="flex flex-wrap gap-1"><Button size="sm" variant="outline" onClick={exportCsv}><Download />CSV</Button><Button size="sm" onClick={exportPdf} disabled={busy}><FileText />{busy ? 'Exporting…' : scopeLabel ? 'Pole PDF' : 'Line PDF'}</Button></div>
    </header>
    <div className="grid grid-cols-2 gap-2 text-xs">
      {[['Pole', r.governingPole], ['Span', r.governingSpan], ['Guy', r.governingGuy], ['Crossarm', r.governingCrossarm]].map(([name, c]) => <div key={String(name)} className="min-w-0 border-l-2 border-primary pl-2"><span className="text-muted-foreground">Governing {String(name)}</span><div className="break-words font-semibold">{typeof c === 'object' && c ? `${c.label} · ${format(c.usage_pct)}%` : '—'}</div></div>)}
    </div>
    <p className="text-[11px] text-muted-foreground">Calculated checks only. Missing inputs fail validation; no assumed ratings. Guy demands are independent, with no pole relief. Anchor holding, bolt/shear/torsion, weather-dependent tension and complete NESC certification are outside this calculation.</p>
    <details><summary className="cursor-pointer text-xs font-medium">Validation & failed checks ({r.issues.length})</summary><ul className="mt-2 space-y-1 text-[11px] text-destructive">{!poles.length && <li>No poles available.</li>}{r.issues.map(i => <li key={i} className="break-words">{i}</li>)}</ul></details>
    {lineTables(r).map(t => <details key={t.title} open><summary className="cursor-pointer border-b border-border py-2 text-xs font-semibold">{t.title} ({t.rows.length})</summary><div className="max-h-80 overflow-auto"><table className="w-full min-w-[1100px] text-[11px]"><thead className="sticky top-0 bg-muted"><tr>{t.head.map(h => <th key={h} className="max-w-40 px-2 py-2 text-left font-medium">{h}</th>)}</tr></thead><tbody>{t.rows.map((row, i) => <tr key={i} className="border-b border-border hover:bg-accent">{row.map((cell, j) => <td key={j} className={cn('max-w-44 break-words px-2 py-2', cell === 'FAIL' ? 'font-bold text-destructive' : cell === 'PASS' ? 'font-bold text-success' : '')}>{j === 0 ? <Button variant="link" size="sm" className="h-auto whitespace-normal p-0 text-left text-[11px]" onClick={() => { const selected = t.selection[i]; if (selected) onSelect(selected); }}>{format(cell)}</Button> : format(cell)}</td>)}</tr>)}</tbody></table>{!t.rows.length && <p className="py-3 text-xs text-muted-foreground">No {t.title.toLowerCase()} in this design.</p>}</div></details>)}
  </section>;
}