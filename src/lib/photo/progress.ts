// Pure progress/ETA maths for batch photo analysis.
export interface BatchProgressInput {
  total: number;
  done: number;            // completed (success or error)
  durationsMs: number[];   // durations of completed analyses
  activeElapsedMs: number; // elapsed on the image currently analysing (0 if none)
  fallbackMs?: number;     // per-image estimate before any completes
}
export interface BatchProgress { percent: number; remaining: number; etaMs: number | null; }

export function batchProgress(i: BatchProgressInput): BatchProgress {
  const total = Math.max(0, i.total);
  if (total === 0) return { percent: 0, remaining: 0, etaMs: null };
  const done = Math.min(total, Math.max(0, i.done));
  const remaining = total - done;
  if (remaining === 0) return { percent: 100, remaining: 0, etaMs: 0 };
  const avg = i.durationsMs.length
    ? i.durationsMs.reduce((a, b) => a + b, 0) / i.durationsMs.length
    : (i.fallbackMs ?? 15000);
  // Active image fraction: time-based, capped at 95% until it actually finishes.
  const activeFrac = Math.min(0.95, Math.max(0, i.activeElapsedMs) / avg);
  const percent = Math.min(99, Math.floor(((done + activeFrac) / total) * 100));
  const etaMs = Math.max(0, Math.round(avg * remaining - Math.min(i.activeElapsedMs, avg * 0.95)));
  return { percent, remaining, etaMs };
}

export function formatEta(ms: number | null): string {
  if (ms === null) return "Estimating…";
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `~${s}s remaining`;
  return `~${Math.floor(s / 60)}m ${s % 60}s remaining`;
}
