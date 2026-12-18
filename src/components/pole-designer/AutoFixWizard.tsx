// Auto Fix wizard — guides the user through picking a From pole, a To pole,
// which network(s) to fix (Primary/Secondary/Neutral/Communication/Ground
// Wire/All), and confirms before overwriting any existing conductor. Uses
// the shared phase-ordinal pairing so no conductors ever cross phases.

import { useMemo, useState } from "react";
import { X, ChevronRight, ChevronLeft, CheckCircle2, AlertTriangle, Cable } from "lucide-react";
import type { PoleState, Span } from "./types";
import {
  planLegWiring,
  applyWireResults,
  NETWORK_LABELS,
  type NetworkKind,
  type WireResult,
} from "./autoWire";

const ALL_NETWORKS: NetworkKind[] = ["primary", "secondary", "neutral", "communication", "groundwire"];

interface Props {
  open: boolean;
  onClose: () => void;
  poles: PoleState[];
  spans: Span[];
  onApply: (nextSpans: Span[], summary: string) => void;
  colorForSize?: (size: string) => string;
  uid: () => string;
}

type Step = 1 | 2 | 3 | 4;

export function AutoFixWizard({ open, onClose, poles, spans, onApply, colorForSize, uid }: Props) {
  const [step, setStep] = useState<Step>(1);
  const [fromId, setFromId] = useState<string>(poles[0]?.id ?? "");
  const [toId, setToId] = useState<string>(poles[1]?.id ?? "");
  const [nets, setNets] = useState<NetworkKind[]>(["primary", "neutral"]);

  const fromPole = poles.find((p) => p.id === fromId);
  const toPole = poles.find((p) => p.id === toId);

  const plan = useMemo<WireResult | null>(() => {
    if (!fromPole || !toPole || nets.length === 0) return null;
    return planLegWiring({
      fromPole,
      toPole,
      networks: nets,
      existing: spans,
      colorForSize,
      uid,
    });
  }, [fromPole, toPole, nets, spans, colorForSize, uid]);

  if (!open) return null;

  const canNext =
    (step === 1 && !!fromId) ||
    (step === 2 && !!toId && toId !== fromId) ||
    (step === 3 && nets.length > 0) ||
    step === 4;

  function apply() {
    if (!plan || !fromPole || !toPole) return;
    const next = applyWireResults(spans, [plan]);
    const parts: string[] = [];
    if (plan.created.length) parts.push(`${plan.created.length} new`);
    if (plan.modified.length) parts.push(`${plan.modified.length} updated`);
    const summary = `Auto Fix ${fromPole.label} → ${toPole.label}: ${parts.join(", ") || "no changes"}`;
    onApply(next, summary);
    onClose();
    setStep(1);
  }

  function toggleNet(n: NetworkKind, all = false) {
    if (all) {
      setNets(nets.length === ALL_NETWORKS.length ? [] : [...ALL_NETWORKS]);
      return;
    }
    setNets((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]));
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-xl bg-surface border border-border shadow-elevation-3 overflow-hidden">
        <header className="flex items-center justify-between px-5 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Cable className="w-4 h-4 text-primary" />
            <h2 className="font-semibold text-sm">Auto Fix Wizard · Step {step} of 4</h2>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-accent"><X className="w-4 h-4" /></button>
        </header>

        <div className="p-5 min-h-[240px]">
          {step === 1 && (
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Select Start Pole</label>
              <div className="mt-2 grid gap-1 max-h-64 overflow-auto">
                {poles.map((p) => (
                  <label key={p.id} className={`flex items-center gap-2 px-3 py-2 rounded-md border cursor-pointer text-sm ${fromId === p.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}>
                    <input type="radio" name="from" checked={fromId === p.id} onChange={() => setFromId(p.id)} />
                    <span className="font-medium">{p.label}</span>
                    <span className="text-muted-foreground text-xs">· {p.type} · {p.height_ft}ft · x={p.layoutX_ft}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Select End Pole</label>
              <div className="mt-2 grid gap-1 max-h-64 overflow-auto">
                {poles.filter((p) => p.id !== fromId).map((p) => (
                  <label key={p.id} className={`flex items-center gap-2 px-3 py-2 rounded-md border cursor-pointer text-sm ${toId === p.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}>
                    <input type="radio" name="to" checked={toId === p.id} onChange={() => setToId(p.id)} />
                    <span className="font-medium">{p.label}</span>
                    <span className="text-muted-foreground text-xs">· {p.type} · {p.height_ft}ft · x={p.layoutX_ft}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">What would you like to Auto Fix?</label>
              <div className="mt-2 grid gap-1">
                <label className="flex items-center gap-2 px-3 py-2 rounded-md border border-border cursor-pointer text-sm hover:bg-accent">
                  <input type="checkbox" checked={nets.length === ALL_NETWORKS.length} onChange={() => toggleNet("primary", true)} />
                  <span className="font-medium">All networks</span>
                </label>
                {ALL_NETWORKS.map((n) => (
                  <label key={n} className={`flex items-center gap-2 px-3 py-2 rounded-md border cursor-pointer text-sm ${nets.includes(n) ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}>
                    <input type="checkbox" checked={nets.includes(n)} onChange={() => toggleNet(n)} />
                    <span>{NETWORK_LABELS[n]}</span>
                  </label>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-muted-foreground">
                Each network is processed independently. Phase order is preserved — Phase A always connects to Phase A, B to B, C to C.
              </p>
            </div>
          )}

          {step === 4 && plan && fromPole && toPole && (
            <div>
              <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Confirm</div>
              <div className="mt-2 rounded-md border border-border p-3 text-sm">
                <div className="font-medium">{fromPole.label} → {toPole.label}</div>
                <div className="text-muted-foreground text-xs mt-0.5">Networks: {nets.map((n) => NETWORK_LABELS[n]).join(", ")}</div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <Stat label="New" value={plan.created.length} tone="ok" />
                  <Stat label="Updated" value={plan.modified.length} tone={plan.modified.length ? "warn" : "muted"} />
                  <Stat label="Preserved" value={plan.unchanged.filter((s) => s.fromPoleId === fromPole.id && s.toPoleId === toPole.id).length} tone="muted" />
                </div>
                {plan.modified.length > 0 && (
                  <div className="mt-3 flex items-start gap-2 rounded-md bg-amber-500/10 border border-amber-500/30 p-2 text-xs">
                    <AlertTriangle className="w-4 h-4 text-amber-600 flex-none mt-0.5" />
                    <span>This operation will modify {plan.modified.length} existing conductor(s). Their endpoints will be re-anchored; size, tension, and color overrides are preserved.</span>
                  </div>
                )}
                {plan.created.length === 0 && plan.modified.length === 0 && (
                  <div className="mt-3 flex items-start gap-2 rounded-md bg-muted/50 border border-border p-2 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-muted-foreground flex-none mt-0.5" />
                    <span>Nothing to change — every matching phase is already wired on this leg.</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between px-5 py-3 border-t border-border bg-muted/30">
          <button
            onClick={() => setStep((s) => (s > 1 ? ((s - 1) as Step) : s))}
            disabled={step === 1}
            className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md border border-border hover:bg-accent disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Back
          </button>
          <div className="text-[11px] text-muted-foreground">
            {step === 1 && "Choose the pole where routing starts"}
            {step === 2 && "Choose the destination pole"}
            {step === 3 && "Choose which networks to fix"}
            {step === 4 && "Review, then apply"}
          </div>
          {step < 4 ? (
            <button
              onClick={() => setStep((s) => (s < 4 ? ((s + 1) as Step) : s))}
              disabled={!canNext}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              onClick={apply}
              disabled={!plan || (plan.created.length === 0 && plan.modified.length === 0)}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Apply Auto Fix
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: "ok" | "warn" | "muted" }) {
  const toneCx =
    tone === "ok" ? "text-emerald-600" : tone === "warn" ? "text-amber-600" : "text-muted-foreground";
  return (
    <div className="rounded-md bg-background border border-border py-2">
      <div className={`text-lg font-semibold ${toneCx}`}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
    </div>
  );
}
