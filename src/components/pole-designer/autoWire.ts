// Phase-preserving conductor pairing shared by Snap Attach and the Auto Fix
// wizard. Endpoints are grouped by phase, sorted top→bottom by their existing
// height on the pole (stable ordinal), then paired index-by-index within the
// same phase. This guarantees Phase A on pole A always connects to Phase A on
// pole B — never A→C, never conductor crossings — matching the behavior of
// professional utility design tools (O-Calc, PoleForeman, SPIDAcalc).

import type { Attachment, ConductorClass, PoleState, Span } from "./types";

export type NetworkKind =
  | "primary"
  | "secondary"
  | "neutral"
  | "communication"
  | "groundwire";

export const NETWORK_LABELS: Record<NetworkKind, string> = {
  primary: "Primary",
  secondary: "Secondary",
  neutral: "Neutral",
  communication: "Communication",
  groundwire: "Ground Wire",
};

export interface OrdinalEndpoint {
  id: string;               // ref used in Span.fromRef/toRef
  phase: string;            // "A" | "B" | "C" | "N" | ...
  heightFromTop: number;    // ft — used only for stable ordinal sort
  network: NetworkKind;
  label: string;
}

const SLOT_PHASES = ["A", "B", "C", "N", "A", "B"];

function classify(a: Attachment, phase: string): NetworkKind {
  const cls = String(a.props.conductorClass || a.props.class || "").toLowerCase();
  if (cls === "secondary") return "secondary";
  if (cls === "communication" || cls === "comm") return "communication";
  if (a.kind === "groundwire") return "groundwire";
  if (phase === "N" || cls === "neutral") return "neutral";
  return "primary";
}

// Walk attachments in definition order (which is also visual slot order on
// crossarms) and emit one endpoint per attachable slot. Height is used for
// display + ordinal tiebreak only — pairing itself uses definition order,
// so top slot on pole A always maps to top slot on pole B for that phase.
export function listOrdinalEndpoints(pole: PoleState): OrdinalEndpoint[] {
  const out: OrdinalEndpoint[] = [];
  for (const a of pole.attachments) {
    if (a.kind === "insulator") {
      const phase = String(a.props.phase || "A");
      out.push({
        id: `ins:${a.id}`,
        phase,
        heightFromTop: a.heightFromTop,
        network: classify(a, phase),
        label: `${a.name} · Φ${phase}`,
      });
    } else if (a.kind === "crossarm") {
      // Explicit insulator attachments own the real conductor terminals. Do
      // not also expose legacy arm slots, which would duplicate endpoints.
      const hasExplicitInsulators = pole.attachments.some(
        (candidate) => candidate.kind === "insulator" && String(candidate.props.crossarmId) === a.id,
      );
      const qty = Number(a.props.insulatorQty ?? 0);
      if (a.props.armSlots !== undefined || hasExplicitInsulators || !(qty > 0)) continue;
      for (let i = 0; i < qty; i++) {
        const phase = String(a.props.phase || SLOT_PHASES[i] || "A");
        out.push({
          id: `arm:${a.id}:${i}`,
          phase,
          heightFromTop: a.heightFromTop,
          network: classify(a, phase),
          label: `${a.name} · slot ${i + 1} (Φ${phase})`,
        });
      }
    } else if (a.kind === "ringbolt" || a.kind === "bolt") {
      // Bolts declare their network via boltClass; fall back to phase for
      // legacy data that pre-dates the bolt-class system.
      const bc = String(a.props.boltClass || "").toLowerCase();
      const network: NetworkKind =
        bc === "primary" || bc === "secondary" || bc === "neutral" || bc === "communication"
          ? (bc as NetworkKind)
          : classify(a, String(a.props.phase || "N"));
      const phase = String(a.props.phase || (network === "neutral" ? "N" : network === "secondary" ? "S" : network === "communication" ? "C" : "A"));
      out.push({
        id: `${a.kind === "bolt" ? "bolt" : "ring"}:${a.id}`,
        phase,
        heightFromTop: a.heightFromTop,
        network,
        label: `${a.name} · Φ${phase}`,
      });
    } else if (a.kind === "groundwire") {
      out.push({
        id: `gw:${a.id}`,
        phase: "G",
        heightFromTop: a.heightFromTop,
        network: "groundwire",
        label: `${a.name} · ground`,
      });
    } else if (a.kind === "transformer") {
      out.push({
        id: `xfmr:${a.id}`,
        phase: "A",
        heightFromTop: a.heightFromTop,
        network: "secondary",
        label: `${a.name} bushing`,
      });
    }
  }
  return out;
}

export interface PairedEndpoint {
  fromRef: string;
  toRef: string;
  phase: string;
  network: NetworkKind;
}

// Pair endpoints between two poles for a specific network. Groups by phase,
// sorts each group by height-from-top ascending, then pairs by ordinal index.
export function pairEndpointsByPhaseOrdinal(
  fromPole: PoleState,
  toPole: PoleState,
  network: NetworkKind,
): PairedEndpoint[] {
  const from = listOrdinalEndpoints(fromPole).filter((e) => e.network === network);
  const to = listOrdinalEndpoints(toPole).filter((e) => e.network === network);
  const phases = Array.from(new Set([...from.map((e) => e.phase), ...to.map((e) => e.phase)])).sort();
  const pairs: PairedEndpoint[] = [];
  for (const ph of phases) {
    const a = from.filter((e) => e.phase === ph).sort((x, y) => x.heightFromTop - y.heightFromTop);
    const b = to.filter((e) => e.phase === ph).sort((x, y) => x.heightFromTop - y.heightFromTop);
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      pairs.push({ fromRef: a[i].id, toRef: b[i].id, phase: ph, network });
    }
  }
  return pairs;
}

export interface WireResult {
  created: Span[];
  modified: Span[];       // existing spans that will be overwritten
  unchanged: Span[];      // existing spans preserved
  removed: Span[];        // existing on this leg+network but with no valid pair anymore
}

const CONDUCTOR_BY_NETWORK: Record<NetworkKind, { type: ConductorClass; size: string; sag: number; tension: number; color: string }> = {
  primary:       { type: "primary",       size: "336 ACSR", sag: 2.0, tension: 2500, color: "#16a34a" },
  secondary:     { type: "secondary",     size: "1/0 ACSR", sag: 1.5, tension: 1500, color: "#f97316" },
  neutral:       { type: "neutral",       size: "1/0 ACSR", sag: 1.5, tension: 1500, color: "#64748b" },
  communication: { type: "communication", size: "COMM",     sag: 1.0, tension:  800, color: "#a855f7" },
  groundwire:    { type: "neutral",       size: "#4 CU",    sag: 0.8, tension:  600, color: "#78716c" },
};

// Build new spans for one (fromPole → toPole) leg for the given networks, and
// classify existing spans on that leg into modified / preserved / removed so
// the caller can prompt the user before overwriting anything.
export function planLegWiring(opts: {
  fromPole: PoleState;
  toPole: PoleState;
  networks: NetworkKind[];
  existing: Span[];
  colorForSize?: (size: string) => string;
  uid: () => string;
}): WireResult {
  const { fromPole, toPole, networks, existing, colorForSize, uid } = opts;

  const legExisting = existing.filter(
    (s) => s.fromPoleId === fromPole.id && s.toPoleId === toPole.id,
  );
  const untouched = existing.filter(
    (s) => !(s.fromPoleId === fromPole.id && s.toPoleId === toPole.id),
  );

  const created: Span[] = [];
  const modified: Span[] = [];
  const preservedOnLeg: Span[] = [];

  const claimedExisting = new Set<string>();
  const dx = Math.abs(toPole.layoutX_ft - fromPole.layoutX_ft);
  const spanFt = Math.max(20, dx);

  for (const net of networks) {
    const pairs = pairEndpointsByPhaseOrdinal(fromPole, toPole, net);
    const defaults = CONDUCTOR_BY_NETWORK[net];
    for (const p of pairs) {
      const prev = legExisting.find(
        (s) => s.fromRef === p.fromRef && s.toRef === p.toRef && classifySpan(s) === net,
      );
      if (prev) {
        claimedExisting.add(prev.id);
        // Only refresh geometry; preserve size / color / tension overrides.
        modified.push({
          ...prev,
          span_ft: spanFt,
        });
      } else {
        const size = defaults.size;
        created.push({
          id: uid(),
          fromPoleId: fromPole.id,
          toPoleId: toPole.id,
          fromRef: p.fromRef,
          toRef: p.toRef,
          conductorType: defaults.type,
          size,
          sag_ft: defaults.sag,
          tension_lb: defaults.tension,
          span_ft: spanFt,
          color: colorForSize ? colorForSize(size) : defaults.color,
          sagAuto: true,
        });
      }
    }
    // Existing spans of this network on this leg that weren't matched by any
    // pair anymore are candidates for removal (endpoints deleted / moved).
    for (const s of legExisting) {
      if (claimedExisting.has(s.id)) continue;
      if (classifySpan(s) !== net) continue;
      claimedExisting.add(s.id);
      // We keep them — caller can decide via confirmation whether to prune.
      preservedOnLeg.push(s);
    }
  }

  // Anything on this leg not touched by any requested network is preserved.
  for (const s of legExisting) {
    if (!claimedExisting.has(s.id)) preservedOnLeg.push(s);
  }

  return {
    created,
    modified,
    unchanged: [...untouched, ...preservedOnLeg],
    removed: [],
  };
}

function classifySpan(s: Span): NetworkKind {
  if (s.conductorType === "secondary") return "secondary";
  if (s.conductorType === "communication") return "communication";
  if (s.conductorType === "neutral") return "neutral";
  return "primary";
}

// Convenience: merge a set of per-leg WireResults into a new spans array.
export function applyWireResults(prev: Span[], results: WireResult[]): Span[] {
  const modifiedById = new Map<string, Span>();
  const created: Span[] = [];
  for (const r of results) {
    for (const s of r.modified) modifiedById.set(s.id, s);
    for (const s of r.created) created.push(s);
  }
  const next = prev.map((s) => modifiedById.get(s.id) ?? s);
  return [...next, ...created];
}
