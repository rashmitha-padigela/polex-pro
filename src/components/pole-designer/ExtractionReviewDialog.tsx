// Review step for PDF / photo driven pole creation.
//
// Everything the source actually contained is shown with a "From PDF" /
// "From image" badge; anything that could not be read is shown with a
// "Not detected" badge and the engineering default it will use unless the
// engineer corrects it here. Nothing is generated until Confirm is pressed.

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, FileText, Camera, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AssemblyExtraction } from "@/lib/pole-assembly/extract.functions";
import { assemblyFromExtraction } from "@/lib/pole-assembly/from-extraction";
import { reframe } from "@/lib/pole-assembly/framing";
import {
  DEAD_END_LAYOUTS, PHASE_CONFIGS, PROVENANCE_LABEL, provenanceOf,
  type DeadEndLayout, type PhaseConfig, type PoleAssemblyConfig,
} from "@/lib/pole-assembly/model";
import { INSULATOR_TYPE_IDS } from "@/components/pole-designer/insulators";
import type { PoleType } from "@/components/pole-designer/types";

const inputCx = "w-full rounded-md border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary";
const POLE_TYPES: PoleType[] = ["wood", "concrete", "steel", "iron"];

function Field({ label, field, cfg, children }: {
  label: string; field?: string; cfg?: PoleAssemblyConfig; children: React.ReactNode;
}) {
  const prov = field && cfg ? provenanceOf(cfg, field) : undefined;
  return (
    <label className="block">
      <div className="flex items-center justify-between gap-1 mb-0.5">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</span>
        {prov && (
          <span className={cn(
            "text-[9px] px-1 py-px rounded",
            prov === "default" ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-primary/10 text-primary",
          )}>
            {PROVENANCE_LABEL[prov]}
          </span>
        )}
      </div>
      {children}
    </label>
  );
}

interface Props {
  open: boolean;
  source: "pdf" | "photo";
  sourceName?: string;
  extraction: AssemblyExtraction | null;
  onCancel: () => void;
  onConfirm: (configs: PoleAssemblyConfig[]) => void;
}

export function ExtractionReviewDialog({ open, source, sourceName, extraction, onCancel, onConfirm }: Props) {
  const [configs, setConfigs] = useState<PoleAssemblyConfig[]>([]);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (!open || !extraction) return;
    setConfigs(extraction.assemblies.map((a, i) =>
      assemblyFromExtraction(a, source, `Pole ${String.fromCharCode(65 + i)}`)));
    setIdx(0);
  }, [open, extraction, source]);

  const cfg = configs[idx];
  const undetected = useMemo(() => (cfg ? cfg.undetected : []), [cfg]);

  if (!open || !extraction) return null;

  const patch = (p: Partial<PoleAssemblyConfig>) =>
    setConfigs((prev) => prev.map((c, i) => {
      if (i !== idx) return c;
      const next = { ...c, ...p };
      for (const k of Object.keys(p)) next.provenance[k] = "manual";
      next.undetected = next.undetected.filter((f) => !Object.keys(p).includes(f));
      return next;
    }));

  const reframeTo = (p: { phases?: PhaseConfig; neutral?: boolean; deadEnd?: DeadEndLayout; crossarm_ft?: number; phaseSpacing_in?: number; insulatorType?: string }) =>
    setConfigs((prev) => prev.map((c, i) => {
      if (i !== idx) return c;
      const next = reframe(c, p);
      for (const k of ["phases", "neutral", "deadEnd"]) if (k in p) next.provenance[k] = "manual";
      next.undetected = next.undetected.filter((f) => !(f in p) && f !== "framing");
      return next;
    }));

  const Icon = source === "pdf" ? FileText : Camera;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 backdrop-blur-sm" onClick={onCancel}>
      <div
        className="w-[720px] max-w-[94vw] max-h-[92vh] overflow-y-auto rounded-xl border border-border bg-surface shadow-elevation-2 p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-3">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1">
              <Icon className="w-3 h-3" /> {source === "pdf" ? "PDF extraction" : "Image recreation"}
            </div>
            <h3 className="text-base font-semibold">Review extracted design</h3>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {sourceName ? <span className="font-medium">{sourceName}</span> : null}
              {sourceName ? " · " : ""}
              {configs.length} structure(s) · confidence {(extraction.confidence * 100).toFixed(0)}%.
              Values that could not be read are marked and use a default until you correct them.
            </p>
          </div>
          <button onClick={onCancel} className="text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
        </div>

        {extraction.drawingScale && (
          <div className="mb-3 text-[11px] rounded-md border border-primary/30 bg-primary/5 px-2 py-1">
            Drawing scale detected: <span className="font-medium">{extraction.drawingScale}</span> — dimensions were converted from it.
          </div>
        )}

        {extraction.warnings.length > 0 && (
          <ul className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] space-y-0.5">
            {extraction.warnings.map((w, i) => (
              <li key={i} className="flex gap-1.5"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-amber-500" />{w}</li>
            ))}
          </ul>
        )}

        {configs.length === 0 ? (
          <div className="text-[12px] text-muted-foreground py-6 text-center">
            No pole structures could be read from this source. Nothing was created — try a clearer drawing or build the pole manually.
          </div>
        ) : (
          <>
            {configs.length > 1 && (
              <div className="flex flex-wrap gap-1 mb-3">
                {configs.map((c, i) => (
                  <button
                    key={c.label + i}
                    onClick={() => setIdx(i)}
                    className={cn("px-2 py-1 text-[11px] rounded-md border",
                      i === idx ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent")}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}

            {cfg && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Label" field="label" cfg={cfg}>
                    <input className={inputCx} value={cfg.label} onChange={(e) => patch({ label: e.target.value })} />
                  </Field>
                  <Field label="Material" field="type" cfg={cfg}>
                    <select className={inputCx} value={cfg.type} onChange={(e) => patch({ type: e.target.value as PoleType })}>
                      {POLE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Field>
                  <Field label="Height (ft)" field="height_ft" cfg={cfg}>
                    <input className={inputCx} type="number" value={cfg.height_ft}
                      onChange={(e) => patch({ height_ft: Number(e.target.value) || cfg.height_ft })} />
                  </Field>
                  <Field label="Class" field="poleClass" cfg={cfg}>
                    <input className={inputCx} value={cfg.poleClass} onChange={(e) => patch({ poleClass: e.target.value })} />
                  </Field>
                  <Field label="Species" field="species" cfg={cfg}>
                    <input className={inputCx} value={cfg.species} onChange={(e) => patch({ species: e.target.value })} />
                  </Field>
                  <Field label="Setting depth (ft)" field="groundEmbed_ft" cfg={cfg}>
                    <input className={inputCx} type="number" value={cfg.groundEmbed_ft}
                      onChange={(e) => patch({ groundEmbed_ft: e.target.value === "" ? cfg.groundEmbed_ft : Math.max(0, Number(e.target.value)) })} />
                  </Field>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <Field label="Phase configuration" field="phases" cfg={cfg}>
                    <select className={inputCx} value={cfg.phases} onChange={(e) => reframeTo({ phases: e.target.value as PhaseConfig })}>
                      {PHASE_CONFIGS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Dead-end arrangement" field="deadEnd" cfg={cfg}>
                    <select className={inputCx} value={cfg.deadEnd} onChange={(e) => reframeTo({ deadEnd: e.target.value as DeadEndLayout })}>
                      {DEAD_END_LAYOUTS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Neutral" field="neutral" cfg={cfg}>
                    <select className={inputCx} value={cfg.neutral ? "yes" : "no"} onChange={(e) => reframeTo({ neutral: e.target.value === "yes" })}>
                      <option value="yes">With neutral</option>
                      <option value="no">No neutral</option>
                    </select>
                  </Field>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <Field label="Crossarm length (ft)" field="crossarms.0.length_ft" cfg={cfg}>
                    <input className={inputCx} type="number" value={cfg.crossarms[0]?.length_ft ?? 0}
                      onChange={(e) => reframeTo({ crossarm_ft: Number(e.target.value) || undefined })} />
                  </Field>
                  <Field label="Phase spacing (in)" field="crossarms.0.phaseSpacing_in" cfg={cfg}>
                    <input className={inputCx} type="number" value={cfg.crossarms[0]?.phaseSpacing_in ?? 0}
                      onChange={(e) => reframeTo({ phaseSpacing_in: Number(e.target.value) || undefined })} />
                  </Field>
                  <Field label="Insulator type" field="insulators.0.type" cfg={cfg}>
                    <select className={inputCx} value={cfg.insulators[0]?.type ?? ""} onChange={(e) => reframeTo({ insulatorType: e.target.value })}>
                      {INSULATOR_TYPE_IDS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Field>
                </div>

                <div className="rounded-md border border-border p-2 text-[11px] space-y-1">
                  <div className="font-medium">Components that will be created</div>
                  <div className="text-muted-foreground">
                    {cfg.crossarms.length} crossarm(s) · {cfg.insulators.length} insulator(s) ·{" "}
                    {cfg.equipment.length} equipment item(s)
                    {cfg.equipment.length > 0 && (
                      <span> — {cfg.equipment.map((e) => e.name).join(", ")}</span>
                    )}
                  </div>
                </div>

                {undetected.length > 0 && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px]">
                    <div className="font-medium mb-0.5 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 text-amber-500" /> {undetected.length} value(s) were not in the source
                    </div>
                    <div className="text-muted-foreground">{undetected.join(", ")} — defaults shown above; edit any of them before generating.</div>
                  </div>
                )}

                {cfg.notes.length > 0 && (
                  <ul className="text-[10px] text-muted-foreground list-disc pl-4 space-y-0.5">
                    {cfg.notes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                )}
              </div>
            )}
          </>
        )}

        <div className="flex items-center justify-end gap-2 mt-4">
          <button onClick={onCancel} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-accent">Cancel</button>
          <button
            disabled={configs.length === 0}
            onClick={() => onConfirm(configs)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary-hover font-medium disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" /> Generate {configs.length > 1 ? `${configs.length} poles` : "pole"}
          </button>
        </div>
      </div>
    </div>
  );
}
