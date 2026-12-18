import { useMemo, useState } from "react";
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { captureStructure } from '@/lib/pole-design/viewport-capture';
import { cn } from "@/lib/utils";
import { designPole } from "@/lib/pole-design/structural";
import { analyzeStructure } from "@/lib/pole-design/analysis-report";
import type { PoleState, Span } from "./types";
import type { ConstructionGrade, NescDistrictId } from "./nesc";

const tone = { pass: "text-success", warn: "text-warning", fail: "text-destructive", needs_review: "text-muted-foreground" } as const;
const label = { pass: "PASS", warn: "FAIL", fail: "FAIL", needs_review: "FAIL" } as const;
const f = (v: number | null | undefined, d = 2) => (v == null ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: d }));

export function PoleDesignPanel({ pole, spans, poles, district, grade }: { pole: PoleState; spans: Span[]; poles?: PoleState[]; district: NescDistrictId; grade: ConstructionGrade }) {
  const opts = useMemo(() => ({ district, grade, poles }), [district, grade, poles]);
  const d = useMemo(() => designPole(pole, spans, opts), [pole, spans, opts]);
  const r = useMemo(() => analyzeStructure(pole, spans, opts), [pole, spans, opts]);
  const g = d.geometry;
  const [exporting, setExporting] = useState(false);
  const exportPdf = async () => {
    setExporting(true);
    try {
      const { buildStructureAnalysisPdf } = await import("@/lib/pdf/structure-analysis-pdf");
      buildStructureAnalysisPdf(pole, spans, opts, { structureImage: captureStructure(pole.id) }).save(`structure-analysis-${pole.label.replace(/\W+/g, "_")}.pdf`);
    } catch { toast.error('Structure report could not be exported. Try again.'); } finally { setExporting(false); }
  };
  const rows: [string, string][] = [
    ["Total length", `${f(g.total_ft)} ft`], ["Top / bottom cut", `${f(g.topCut_ft)} / ${f(g.bottomCut_ft)} ft`],
    ["Effective length", `${f(g.effective_ft)} ft`], ["Embedment", `${f(g.embed_ft)} ft · ${g.embedSource}`],
    ["Above ground", `${f(g.above_ft)} ft`], ["Tip / groundline dia.", `${f(g.tipDia_in)} / ${f(g.groundDia_in)} in`],
    ["Tilt / top offset", `${f(g.tilt_deg)}° / ${f(g.topOffset_ft)} ft`],
    ["Groundline capacity", d.capacity_lbft == null ? "—" : `${f(d.capacity_lbft, 0)} lb·ft · ${d.capacitySource}`],
  ];
  return (
    <details className="mt-3 rounded-md border border-border bg-card/60" open>
      <summary className="cursor-pointer px-2 py-1.5 text-xs font-semibold">Pole Design & NESC Checks — {pole.label}</summary>
      <div className="space-y-2 px-2 pb-2 text-[11px]">
        <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1.5", r.overall === "fail" ? "border-destructive" : r.overall === "pass" ? "border-success" : "border-warning")}>
          <span className={cn("text-sm font-black tracking-wide", tone[r.overall])}>NESC {label[r.overall]}</span>
          <Button size="sm" onClick={exportPdf} disabled={exporting}>{exporting ? 'Exporting…' : 'Export Analysis PDF'}</Button>
        </div>
        {(() => { const gov = d.cases.filter(c => !c.insulatorsOnly).reduce<typeof d.cases[number] | undefined>((a, b) => !a || (b.utilization_pct ?? -1) > (a.utilization_pct ?? -1) ? b : a, undefined); const allowed = d.capacity_lbft != null && gov ? d.capacity_lbft * gov.strength.woodPole : null; return (
          <div className="grid grid-cols-4 gap-1 text-center">
            {[["Capacity", allowed == null ? "—" : `${f(allowed, 0)} lb·ft`], ["Applied", gov ? `${f(gov.factoredMoment_lbft, 0)} lb·ft` : "—"], ["Utilization", gov?.utilization_pct == null ? "—" : `${f(gov.utilization_pct, 1)}%`], ["Status", label[r.overall]]].map(([k, v]) => <div key={k} className="rounded border border-border px-1 py-1"><div className="text-muted-foreground">{k}</div><div className={cn("font-bold", k === "Status" && tone[r.overall])}>{v}</div></div>)}
          </div>); })()}
        {!spans.some(s => s.fromPoleId === pole.id || s.toPoleId === pole.id) && <p className="text-muted-foreground">Single-pole analysis: no connected spans{pole.hangingCables?.length ? `; ${pole.hangingCables.length} hanging cable(s) included` : ""}.</p>}
        <p className="text-muted-foreground">Calculated checks only; missing inputs fail validation. No assumed ratings or complete NESC certification.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[500px] text-[10px]">
          <thead className="text-muted-foreground"><tr><th className="text-left">Type</th><th className="text-left">Label</th><th>Usage %</th><th className="text-left">Load case</th><th>Result</th></tr></thead>
          <tbody>{r.components.map((c, i) => <tr key={c.group + c.label + i} className="border-t border-border"><td>{c.group}</td><td>{c.label}</td><td className="text-center">{f(c.usage_pct, 1)}</td><td>{c.loadCase}</td><td className={cn("text-center font-bold", tone[c.status])} title={c.note}>{label[c.status]}</td></tr>)}</tbody>
        </table></div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 [&_span]:break-words">
          {rows.map(([k, v]) => <div key={k} className="contents"><span className="text-muted-foreground">{k}</span><span className="text-right">{v}</span></div>)}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[550px] text-[10px]">
            <thead className="text-muted-foreground"><tr><th className="text-left">Case</th><th>Wind psf</th><th>Ice in</th><th>Wind lb</th><th>Vert. lb</th><th>Moment lb·ft</th><th>Use %</th></tr></thead>
            <tbody>{d.cases.map(c => <tr key={c.id} className="border-t border-border"><td>{c.label}</td><td className="text-center">{f(c.wind_psf, 1)}</td><td className="text-center">{f(c.ice_in)}</td><td className="text-center">{f(c.windPole_lb + c.windWires_lb + c.windEquip_lb, 0)}</td><td className="text-center">{f(c.vertical_lb, 0)}</td><td className="text-center">{f(c.factoredMoment_lbft, 0)}</td><td className="text-center font-semibold">{c.insulatorsOnly ? "ins." : f(c.utilization_pct, 1)}</td></tr>)}</tbody>
          </table>
        </div>
        <ul className="space-y-1">
          {d.checks.map(c => <li key={c.id} className="flex gap-2"><span className={cn("w-14 shrink-0 font-bold", tone[c.status])}>{label[c.status]}</span><span><b>{c.title}</b> · {c.rule}<br /><span className="text-muted-foreground">{c.message}</span></span></li>)}
        </ul>
        {d.missing.length > 0 && <p className="text-warning">Add to complete the design: {d.missing.join("; ")}.</p>}
      </div>
    </details>
  );
}
