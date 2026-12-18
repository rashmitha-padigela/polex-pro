import type { PoleState, Span } from "@/components/pole-designer/types";
import { spanAttach } from "@/lib/clearance";
import { resolveCustomCable } from "@/lib/custom-cables";
import {
  calculateSag,
  type LoadCaseId,
  type LoadCaseSpec,
  type SagInput,
  type SagIssue,
  type SagResult,
} from "./load-cases";

export interface SpanAutoSagOptions {
  caseId: LoadCaseId;
  loadCase?: LoadCaseSpec;
  /** Optional custom resolver override (used in tests or offline contexts). */
  resolveCable?: typeof resolveCustomCable;
}

export interface SpanAutoSagResult {
  ok: boolean;
  sag_ft?: number;
  tension_lb?: number;
  span_ft: number;
  chord_ft: number;
  lidar: boolean;
  basis?: string;
  issues: SagIssue[];
  result: SagResult;
}

export interface ManualSagValidation {
  ok: boolean;
  error?: string;
}

export function normalizeCaseId(district: string): LoadCaseId {
  return district === "light" ? "light" : district === "heavy" ? "heavy" : "medium";
}

export function validateManualSagValue(value: number, label = "Sag"): ManualSagValidation {
  if (!Number.isFinite(value)) return { ok: false, error: `${label} must be a valid number.` };
  if (value < 0) return { ok: false, error: `${label} cannot be negative.` };
  return { ok: true };
}

/** Compute automatic NESC catenary sag & horizontal tension for one span. */
export function computeSpanAutoSag(
  span: Span,
  poles: PoleState[],
  opts: SpanAutoSagOptions,
): SpanAutoSagResult {
  const a = poles.find((p) => p.id === span.fromPoleId);
  const b = poles.find((p) => p.id === span.toPoleId);
  let span_ft = span.span_ft;
  let chord_ft = span.span_ft;
  let lidar = false;

  if (a && b) {
    const d = Math.hypot(b.layoutX_ft - a.layoutX_ft, (b.layoutZ_ft ?? 0) - (a.layoutZ_ft ?? 0));
    if (d > 1) {
      span_ft = Math.round(d * 10) / 10;
      chord_ft = span_ft;
    }
    if (
      d > 1 &&
      a.elevationSource === "pointcloud" &&
      b.elevationSource === "pointcloud" &&
      a.groundElevation_ft != null &&
      b.groundElevation_ft != null
    ) {
      const dy = spanAttach(b, span.toRef).y - spanAttach(a, span.fromRef).y;
      if (Number.isFinite(dy)) {
        chord_ft = Math.round(Math.hypot(d, dy) * 10) / 10;
        lidar = true;
      }
    }
  }

  const rc = (opts.resolveCable ?? resolveCustomCable)(span.size);
  const input: SagInput = {
    conductorId: span.size,
    span_ft: chord_ft,
    caseId: opts.caseId,
    ...(opts.loadCase ? { loadCase: opts.loadCase } : {}),
    ...(rc?.spec ? { spec: rc.spec } : {}),
    ...(rc?.missing ? { specMissing: rc.missing } : {}),
  };
  const result = calculateSag(input);

  if (!result.ok || result.designSag_ft == null) {
    return { ok: false, span_ft, chord_ft, lidar, issues: result.issues, result };
  }

  const sag_ft = Math.round(result.designSag_ft * 100) / 100;
  const tension_lb = Math.round(result.designTension_lb ?? span.tension_lb);
  const caseName = opts.loadCase ? opts.loadCase.label : `NESC ${opts.caseId} district`;
  const basis = `Auto · ${caseName} · ${result.conductor?.id ?? span.size} · ${span_ft} ft span${
    lidar ? ` · ${chord_ft} ft inclined (LiDAR ground)` : " · ground not from LiDAR"
  } · final sag @ ${result.temperature.clearance_F}°F`;

  return { ok: true, sag_ft, tension_lb, span_ft, chord_ft, lidar, basis, issues: result.issues, result };
}

/**
 * Recalculate every span whose `sagAuto` flag is true.
 * Spans with manual overrides (`sagAuto !== true`) are preserved untouched.
 */
export function recalculateAutoSpans(
  spans: Span[],
  poles: PoleState[],
  opts: SpanAutoSagOptions,
): { spans: Span[]; changed: boolean } {
  let changed = false;
  const next = spans.map((s) => {
    if (s.sagAuto !== true) return s;
    const calc = computeSpanAutoSag(s, poles, opts);
    if (!calc.ok || calc.sag_ft == null || calc.tension_lb == null || !calc.basis) return s;
    if (
      s.sag_ft === calc.sag_ft &&
      s.tension_lb === calc.tension_lb &&
      s.span_ft === calc.span_ft &&
      s.sagBasis === calc.basis
    ) {
      return s;
    }
    changed = true;
    return { ...s, sag_ft: calc.sag_ft, tension_lb: calc.tension_lb, span_ft: calc.span_ft, sagBasis: calc.basis };
  });
  return { spans: changed ? next : spans, changed };
}

/** Build a validated patch that switches a span to Manual Override mode. */
export function buildManualSagOverridePatch(
  span: Span,
  patch: { sag_ft?: number; tension_lb?: number; reason?: string },
): { ok: true; patch: Partial<Span> } | { ok: false; error: string } {
  const nextSag = patch.sag_ft ?? span.sag_ft;
  const nextTension = patch.tension_lb ?? span.tension_lb;
  const sagCheck = validateManualSagValue(nextSag, "Sag");
  if (!sagCheck.ok) return { ok: false, error: sagCheck.error ?? "Invalid sag." };
  const tensionCheck = validateManualSagValue(nextTension, "Tension");
  if (!tensionCheck.ok) return { ok: false, error: tensionCheck.error ?? "Invalid tension." };

  const sag_ft = Math.round(nextSag * 100) / 100;
  const tension_lb = Math.round(nextTension);
  const sagBasis = patch.reason
    ? `Manual override · ${patch.reason}`
    : `Manual override · ${sag_ft.toFixed(2)} ft sag · ${tension_lb.toLocaleString()} lb tension`;

  return {
    ok: true,
    patch: { sag_ft, tension_lb, sagAuto: false, sagBasis, _manualEdit: true },
  };
}

/** Switch a span to Automatic Sag mode and immediately compute its catenary values when possible. */
export function buildEnableAutoSagPatch(
  span: Span,
  poles: PoleState[],
  opts: SpanAutoSagOptions,
): { patch: Partial<Span>; computed: SpanAutoSagResult } {
  const computed = computeSpanAutoSag({ ...span, sagAuto: true }, poles, opts);
  if (computed.ok && computed.sag_ft != null && computed.tension_lb != null && computed.basis) {
    return {
      computed,
      patch: {
        sagAuto: true,
        sag_ft: computed.sag_ft,
        tension_lb: computed.tension_lb,
        span_ft: computed.span_ft,
        sagBasis: computed.basis,
      },
    };
  }
  return { computed, patch: { sagAuto: true } };
}

/** Apply a calculation or manual override coming from the NESC Load Case panel. */
export function applySpanSagFromLoadCase(
  span: Span,
  payload: { sag_ft: number; tension_lb: number; sagAuto: boolean; sagBasis?: string },
): { ok: true; patch: Partial<Span> } | { ok: false; error: string } {
  if (!payload.sagAuto) {
    return buildManualSagOverridePatch(span, {
      sag_ft: payload.sag_ft,
      tension_lb: payload.tension_lb,
      ...(payload.sagBasis ? { reason: payload.sagBasis } : {}),
    });
  }
  const sagCheck = validateManualSagValue(payload.sag_ft, "Sag");
  if (!sagCheck.ok) return { ok: false, error: sagCheck.error ?? "Invalid sag." };
  const tensionCheck = validateManualSagValue(payload.tension_lb, "Tension");
  if (!tensionCheck.ok) return { ok: false, error: tensionCheck.error ?? "Invalid tension." };
  return {
    ok: true,
    patch: {
      sagAuto: true,
      sag_ft: Math.round(payload.sag_ft * 100) / 100,
      tension_lb: Math.round(payload.tension_lb),
      ...(payload.sagBasis ? { sagBasis: payload.sagBasis } : {}),
      _manualEdit: true,
    },
  };
}