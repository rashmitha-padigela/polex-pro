// NESC 2023 load-case module UI: Area -> Load case -> Auto temperature ->
// Auto sag -> results. Manual overrides are available for temperature and sag
// and are always labelled so the engineer can see what was computed.
import { resolveCustomCable } from "@/lib/custom-cables";
import { loadCriteriaSets, getActiveCriteria, setActiveCriteria, useActiveCriteria, type CriteriaSet } from "@/lib/custom-criteria";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { CONDUCTOR_IDS } from "@/lib/conductors";
import {
  LOAD_CASE_IDS, NESC_2023_LOAD_CASES, TENSION_LIMITS,
  calculateSag, resolveLoadCaseForArea, type LoadCaseId, type LoadCaseReport,
} from "@/lib/nesc/load-cases";

const inputCx = "w-full h-8 rounded-md border border-input bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring";

function Tag({ auto }: { auto: boolean }) {
  return (
    <span className={cn("text-[9px] px-1 py-px rounded font-semibold uppercase tracking-wide",
      auto ? "bg-primary/10 text-primary" : "bg-warning/15 text-warning")}>
      {auto ? "Auto" : "Manual"}
    </span>
  );
}

function Row({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-0.5">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <span className="text-[11px] font-medium text-foreground text-right">
        {value}{hint && <span className="ml-1 text-[9px] text-muted-foreground font-normal">{hint}</span>}
      </span>
    </div>
  );
}

export interface LoadCasePanelProps {
  lat?: number;
  lng?: number;
  /** Selected span context (optional — manual entry is used when absent). */
  span?: { id: string; size: string; span_ft: number; sag_ft: number; tension_lb: number; sagAuto?: boolean } | null;
  caseId: LoadCaseId;
  caseAuto: boolean;
  onCaseChange: (id: LoadCaseId, auto: boolean) => void;
  onApply?: (v: { sag_ft: number; tension_lb: number; sagAuto: boolean; sagBasis?: string }) => void;
  /** Emits the current panel state so exporters (PDF) can include it. */
  onReportChange?: (r: LoadCaseReport) => void;
}

export function LoadCasePanel({ lat, lng, span, caseId, caseAuto, onCaseChange, onApply, onReportChange }: LoadCasePanelProps) {
  const crit = useActiveCriteria();
  const [critSets, setCritSets] = useState<CriteriaSet[]>([]);
  const [critSel, setCritSel] = useState("");
  useEffect(() => {
    const f = () => { setCritSets(loadCriteriaSets()); const a = getActiveCriteria(); setCritSel(a ? `${a.setId}|${a.caseIndex}` : ""); };
    f(); window.addEventListener("poleshight-criteria-change", f); return () => window.removeEventListener("poleshight-criteria-change", f);
  }, []);
  const area = useMemo(() => resolveLoadCaseForArea(lat, lng), [lat, lng]);

  const [tempAuto, setTempAuto] = useState(true);
  const [manualTemp, setManualTemp] = useState<string>("");
  const [sagAuto, setSagAuto] = useState(() => (span ? span.sagAuto !== false : true));
  const [manualSag, setManualSag] = useState<string>(() => (span && span.sagAuto === false ? String(span.sag_ft) : ""));
  const [maxOperating, setMaxOperating] = useState<string>("");
  const [tensionPct, setTensionPct] = useState<number>(TENSION_LIMITS.loaded * 100);
  const [fallbackSize, setFallbackSize] = useState<string>(CONDUCTOR_IDS[0]);
  const [fallbackSpan, setFallbackSpan] = useState<string>("200");

  // Keep local auto/manual sag mode aligned when the engineer selects a different span.
  useEffect(() => {
    if (!span) return;
    const isAuto = span.sagAuto === true;
    setSagAuto(isAuto);
    if (!isAuto) setManualSag(String(span.sag_ft));
  }, [span?.id, span?.sagAuto, span?.sag_ft]);

  // Area drives the load case whenever auto mode is on.
  useEffect(() => {
    if (caseAuto && area.caseId !== caseId) onCaseChange(area.caseId, true);
  }, [area.caseId, caseAuto, caseId, onCaseChange]);

  const conductorId = span?.size ?? fallbackSize;
  const span_ft = span ? span.span_ft : Number(fallbackSpan);

  const result = useMemo(() => { const rc = resolveCustomCable(conductorId); return calculateSag({
    conductorId, spec: rc?.spec, specMissing: rc?.missing,
    span_ft,
    caseId, loadCase: crit?.spec,
    manualTemperature_F: tempAuto || manualTemp === "" ? undefined : Number(manualTemp),
    maxOperating_F: maxOperating === "" ? undefined : Number(maxOperating),
    tensionLimitPct: tensionPct / 100,
  }); }, [conductorId, span_ft, caseId, crit, tempAuto, manualTemp, maxOperating, tensionPct]);

  const lc = crit?.spec ?? NESC_2023_LOAD_CASES[caseId];
  const errors = [
    ...(crit && !crit.spec ? [{ level: "error" as const, message: `Criteria "${crit.label}" is missing ${crit.missing.join(", ")} — add it to your criteria file.` }] : []),
    ...result.issues.filter((i) => i.level === "error"),
  ];
  const warns = result.issues.filter((i) => i.level === "warn");
  const manualSagValue = Number(manualSag);
  const manualSagInvalid = !sagAuto && (manualSag === "" || !Number.isFinite(manualSagValue) || manualSagValue < 0);
  const finalSag = sagAuto ? result.clearanceSag_ft : (manualSagInvalid ? undefined : manualSagValue);

  // Publish the panel state (values + auto/manual choices) for PDF export.
  const report = useMemo<LoadCaseReport>(() => ({
    areaBasis: area.basis,
    lat, lng,
    caseId, caseLabel: lc.label, caseAuto, rule: lc.rule,
    radialIce_in: lc.radialIce_in, wind_psf: lc.wind_psf, wind_mph: lc.wind_mph,
    kConstant_lbft: lc.kConstant_lbft,
    conductorId, span_ft,
    spanLabel: span ? `Selected span ${span.id.slice(0, 8)}` : "Manual span entry (no span selected)",
    temperatureAuto: tempAuto,
    designTemperature_F: result.designTemperature_F,
    clearanceTemperature_F: result.temperature.clearance_F,
    stringingTemperature_F: result.temperature.stringing_F,
    temperatureBasis: result.temperature.basis,
    sagAuto,
    governingSag_ft: finalSag,
    loadedSag_ft: result.loadedSag_ft,
    clearanceSag_ft: result.clearanceSag_ft,
    stringingSag_ft: result.stringingSag_ft,
    loadedTension_lb: result.loadedTension_lb,
    clearanceTension_lb: result.clearanceTension_lb,
    percentRTS_loaded: result.percentRTS_loaded,
    percentRTS_final: result.percentRTS_final,
    tensionLimitPct: tensionPct,
    issues: result.issues,
  }), [area.basis, lat, lng, caseId, caseAuto, lc, conductorId, span_ft, span,
       tempAuto, sagAuto, finalSag, result, tensionPct]);

  useEffect(() => { onReportChange?.(report); }, [report, onReportChange]);



  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">NESC 2023 Load Case</h3>
        <span className="text-[9px] text-muted-foreground">{lc.rule}</span>
      </div>

      {/* Criteria source */}
      <div className="rounded-md border border-border p-2 space-y-1">
        <label className="text-[10px] text-muted-foreground space-y-1 block">
          <span>Loading criteria source</span>
          <select value={critSel} className={inputCx}
            onChange={(e) => { const v = e.target.value; setCritSel(v);
              if (!v) setActiveCriteria(null); else { const [setId, i] = v.split("|"); setActiveCriteria({ setId, caseIndex: Number(i) }); } }}>
            <option value="">Built-in NESC 2023 cases</option>
            {critSets.map((s) => (
              <optgroup key={s.id} label={s.name}>
                {s.cases.map((c, i) => <option key={i} value={`${s.id}|${i}`}>{c.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {crit && <div className="text-[9px] text-primary">Using loaded file: {crit.label} — {crit.source}</div>}
        {!critSets.length && <div className="text-[9px] text-muted-foreground">Load criteria files in Engineering Library → Loading criteria.</div>}
      </div>

      {/* 1 — Area */}
      <div className="rounded-md border border-border p-2 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">1 · Area</span>
          <Tag auto={caseAuto} />
          {!caseAuto && (
            <button type="button" onClick={() => onCaseChange(area.caseId, true)}
              className="ml-auto text-[9px] px-1 py-px rounded border border-border hover:bg-accent">reset auto</button>
          )}
        </div>
        <div className="text-[10px] text-muted-foreground">
          {lat != null && lng != null
            ? `${lat.toFixed(5)}, ${lng.toFixed(5)}`
            : "No coordinates on the active pole — set latitude/longitude to drive the district automatically."}
        </div>
        <div className="text-[10px] text-foreground/80">{area.basis}</div>
      </div>

      {/* 2 — Load case */}
      <div className="rounded-md border border-border p-2 space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">2 · Load case</div>
        <div className="grid grid-cols-3 gap-1">
          {LOAD_CASE_IDS.map((id) => {
            const c = NESC_2023_LOAD_CASES[id];
            return (
              <button key={id} type="button" onClick={() => onCaseChange(id, false)}
                className={cn("rounded-md border px-1 py-1.5 text-[10px] leading-tight",
                  caseId === id ? "border-primary bg-primary/10 text-primary font-semibold" : "border-border hover:bg-accent")}>
                {c.label}
                <div className="text-[9px] font-normal text-muted-foreground">{c.radialIce_in}″ · {c.wind_psf} psf</div>
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-x-3 pt-1">
          <Row label="Radial ice" value={`${lc.radialIce_in.toFixed(2)} in`} />
          <Row label="Wind" value={`${lc.wind_psf.toFixed(1)} psf`} hint={`≈${lc.wind_mph} mph`} />
          <Row label="Rule 250B temp" value={`${lc.temperature_F} °F`} />
          <Row label="Constant K" value={`${lc.kConstant_lbft.toFixed(2)} lb/ft`} />
        </div>
      </div>

      {/* Conductor / span context */}
      {!span && (
        <div className="rounded-md border border-dashed border-border p-2 grid grid-cols-2 gap-2">
          <label className="text-[10px] text-muted-foreground space-y-1">
            <span>Conductor</span>
            <select value={fallbackSize} onChange={(e) => setFallbackSize(e.target.value)} className={inputCx}>
              {CONDUCTOR_IDS.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
          <label className="text-[10px] text-muted-foreground space-y-1">
            <span>Span (ft)</span>
            <input type="number" min={1} step={1} value={fallbackSpan}
              onChange={(e) => setFallbackSpan(e.target.value)} className={inputCx} />
          </label>
          <div className="col-span-2 text-[9px] text-muted-foreground">Select a span in the model to calculate against it directly.</div>
        </div>
      )}

      {/* 3 — Temperature */}
      <div className="rounded-md border border-border p-2 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">3 · Temperature</span>
          <Tag auto={tempAuto} />
          <button type="button" onClick={() => setTempAuto((v) => !v)}
            className="ml-auto text-[9px] px-1 py-px rounded border border-border hover:bg-accent">
            {tempAuto ? "switch to manual" : "switch to auto"}
          </button>
        </div>
        {tempAuto ? (
          <>
            <Row label="Loaded (Rule 250B)" value={`${result.temperature.loading_F} °F`} />
            <Row label="Final sag (Rule 232A)" value={`${result.temperature.clearance_F} °F`} />
            <Row label="Stringing reference" value={`${result.temperature.stringing_F} °F`} />
            <div className="text-[9px] text-muted-foreground">{result.temperature.basis}</div>
          </>
        ) : (
          <label className="text-[10px] text-muted-foreground space-y-1 block">
            <span>Conductor temperature at the loaded case (°F)</span>
            <input type="number" step={1} value={manualTemp} placeholder={`${lc.temperature_F}`}
              onChange={(e) => setManualTemp(e.target.value)} className={inputCx} />
          </label>
        )}
        <label className="text-[10px] text-muted-foreground space-y-1 block">
          <span>Max operating temperature (°F, optional)</span>
          <input type="number" step={1} value={maxOperating} placeholder="120"
            onChange={(e) => setMaxOperating(e.target.value)} className={inputCx} />
        </label>
      </div>

      {/* 4 — Sag */}
      <div className="rounded-md border border-border p-2 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">4 · Sag</span>
          <Tag auto={sagAuto} />
          <button type="button" onClick={() => setSagAuto((v) => !v)}
            className="ml-auto text-[9px] px-1 py-px rounded border border-border hover:bg-accent">
            {sagAuto ? "switch to manual" : "switch to auto"}
          </button>
        </div>

        {errors.length > 0 ? (
          <ul className="space-y-1">
            {errors.map((e, i) => (
              <li key={i} className="rounded border border-destructive/40 bg-destructive/5 p-1.5 text-[10px] text-destructive">{e.message}</li>
            ))}
          </ul>
        ) : (
          <>
            {!sagAuto && (
              <label className="text-[10px] text-muted-foreground space-y-1 block">
                <span>Manual sag (ft)</span>
                <input type="number" min={0} step={0.1} value={manualSag}
                  placeholder={result.clearanceSag_ft?.toFixed(2)}
                  onChange={(e) => setManualSag(e.target.value)} className={inputCx} />
                {manualSagInvalid && <span className="text-destructive">Enter a sag of 0 ft or more.</span>}
              </label>
            )}
            <div className="grid grid-cols-2 gap-x-3">
              <Row label="Conductor" value={conductorId} />
              <Row label="Span" value={`${span_ft.toFixed(1)} ft`} />
              <Row label="Bare weight" value={`${result.loads!.bare_lbft.toFixed(4)} lb/ft`} />
              <Row label="Ice weight" value={`${result.loads!.ice_lbft.toFixed(4)} lb/ft`} />
              <Row label="Wind load" value={`${result.loads!.wind_lbft.toFixed(4)} lb/ft`} />
              <Row label="Resultant + K" value={`${result.loads!.resultant_lbft.toFixed(4)} lb/ft`} />
              <Row label="Loaded tension" value={`${Math.round(result.loadedTension_lb!).toLocaleString()} lb`} hint={`${result.percentRTS_loaded!.toFixed(0)}% RTS`} />
              <Row label="Loaded sag" value={`${result.loadedSag_ft!.toFixed(2)} ft`} hint={`@ ${result.designTemperature_F} °F`} />
              <Row label="Final tension" value={`${Math.round(result.clearanceTension_lb!).toLocaleString()} lb`} hint={`${result.percentRTS_final!.toFixed(0)}% RTS`} />
              <Row label="Final sag" value={`${result.clearanceSag_ft!.toFixed(2)} ft`} hint={`@ ${result.temperature.clearance_F} °F`} />
              <Row label="Stringing sag" value={`${result.stringingSag_ft!.toFixed(2)} ft`} hint="@ 60 °F" />
              <Row label="Design tension limit" value={`${tensionPct.toFixed(0)}% RTS`} />
            </div>
            <label className="text-[10px] text-muted-foreground space-y-1 block">
              <span>Design tension limit (% RTS, Rule 261H ≤ 60)</span>
              <input type="number" min={5} max={70} step={1} value={tensionPct}
                onChange={(e) => setTensionPct(Number(e.target.value))} className={inputCx} />
            </label>
            {warns.map((w, i) => (
              <div key={i} className="rounded border border-warning/40 bg-warning/5 p-1.5 text-[10px] text-warning">{w.message}</div>
            ))}
          </>
        )}
      </div>

      {/* 5 — Result / apply */}
      {errors.length === 0 && (
        <div className="rounded-md border border-primary/40 bg-primary/5 p-2 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">5 · Final values</div>
          <Row label="Governing sag" value={finalSag != null ? `${finalSag.toFixed(2)} ft` : "—"} hint={sagAuto ? "auto" : "manual"} />
          <Row label="Horizontal tension" value={`${Math.round(result.clearanceTension_lb!).toLocaleString()} lb`} />
          <button
            type="button"
            disabled={!span || finalSag == null}
            onClick={() => {
              if (finalSag == null) return;
              const keepAuto = sagAuto && tempAuto && maxOperating === "" && tensionPct === TENSION_LIMITS.loaded * 100;
              const sagBasis = keepAuto
                ? `Auto · ${lc.label} · ${conductorId} · ${span_ft.toFixed(1)} ft span · final sag @ ${result.temperature.clearance_F}°F`
                : sagAuto
                  ? `${lc.label} (${result.designTemperature_F}°F / ${tensionPct.toFixed(0)}% RTS)`
                  : `NESC ${lc.label} manual sag (${finalSag.toFixed(2)} ft)`;
              onApply?.({
                sag_ft: +finalSag.toFixed(2),
                tension_lb: Math.round(result.clearanceTension_lb!),
                sagAuto: keepAuto,
                sagBasis,
              });
            }}
            className="w-full py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary-hover disabled:opacity-40"
          >
            {span ? (sagAuto ? "Apply auto sag to span" : "Apply manual override to span") : "Select a span to apply"}
          </button>
        </div>
      )}
    </div>
  );
}

export default LoadCasePanel;
