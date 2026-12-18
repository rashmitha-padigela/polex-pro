// Conductor crossing detection and resolution.
//
// Uses a 2D projection: each span endpoint = (poleX, endpointHeight).
// Two spans between the SAME two poles cross iff their endpoint-height
// ordering flips between the two poles.
//
// Resolution: for each pole pair, group spans by phase, then sort
// endpoints top-to-bottom on both sides — reassigning `fromRef`/`toRef`
// so slot k on the "from" pole always connects to slot k on the "to"
// pole. This preserves phase, size, sag, tension, color: only the
// endpoint references (attachment points) are swapped.

import type { Attachment, PoleState, Span } from "./types";

export interface Crossing {
  aId: string;
  bId: string;
  fromPoleId: string;
  toPoleId: string;
}

interface EndpointInfo {
  ref: string;
  heightFromTop: number;
  phase?: string;
}

function endpointMap(attachments: Attachment[]): Map<string, EndpointInfo> {
  const m = new Map<string, EndpointInfo>();
  for (const a of attachments) {
    if (a.kind === "insulator" || a.kind === "ringbolt" || a.kind === "transformer") {
      m.set(a.id, { ref: a.id, heightFromTop: a.heightFromTop, phase: String(a.props.phase ?? "") });
    } else if (a.kind === "crossarm") {
      const slots = Math.max(1, Number(a.props.insulatorQty) || 1);
      for (let i = 0; i < slots; i++) {
        m.set(`${a.id}#${i}`, {
          ref: `${a.id}#${i}`,
          heightFromTop: a.heightFromTop,
          phase: undefined,
        });
      }
    }
  }
  return m;
}

function pairKey(a: string, b: string) {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

/**
 * Find all crossing pairs. Two spans cross if they share a pole pair and
 * their endpoint heights swap order between the two poles.
 */
export function detectCrossings(poles: PoleState[], spans: Span[]): Crossing[] {
  const byPole = new Map(poles.map((p) => [p.id, endpointMap(p.attachments)]));
  const groups = new Map<string, Span[]>();
  for (const s of spans) {
    const key = pairKey(s.fromPoleId, s.toPoleId);
    const list = groups.get(key) ?? [];
    list.push(s); groups.set(key, list);
  }
  const out: Crossing[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        // Normalize so both spans go from same pole to same pole
        const fromPoleId = a.fromPoleId;
        const toPoleId = a.toPoleId;
        const aFromH = byPole.get(fromPoleId)?.get(a.fromRef)?.heightFromTop;
        const aToH = byPole.get(toPoleId)?.get(a.toRef)?.heightFromTop;
        let bFromRef = b.fromRef, bToRef = b.toRef;
        if (b.fromPoleId !== fromPoleId) { bFromRef = b.toRef; bToRef = b.fromRef; }
        const bFromH = byPole.get(fromPoleId)?.get(bFromRef)?.heightFromTop;
        const bToH = byPole.get(toPoleId)?.get(bToRef)?.heightFromTop;
        if (aFromH == null || aToH == null || bFromH == null || bToH == null) continue;
        // Height increases downward from top; two spans cross when the
        // ordering flips between the endpoints.
        if ((aFromH - bFromH) * (aToH - bToH) < 0) {
          out.push({ aId: a.id, bId: b.id, fromPoleId, toPoleId });
        }
      }
    }
  }
  return out;
}

/**
 * Swap two spans' attachment points (only endpoint refs), preserving every
 * other property (type, size, sag, tension, color, phase, manual flags).
 */
export function swapSpans(spans: Span[], aId: string, bId: string): Span[] {
  const a = spans.find((s) => s.id === aId);
  const b = spans.find((s) => s.id === bId);
  if (!a || !b) return spans;
  // Determine common pole pair orientation
  const sameOrientation = a.fromPoleId === b.fromPoleId && a.toPoleId === b.toPoleId;
  const flipped = a.fromPoleId === b.toPoleId && a.toPoleId === b.fromPoleId;
  if (!sameOrientation && !flipped) return spans;
  return spans.map((s) => {
    if (s.id === aId) {
      return { ...s, fromRef: sameOrientation ? b.fromRef : b.toRef, toRef: sameOrientation ? b.toRef : b.fromRef };
    }
    if (s.id === bId) {
      return { ...s, fromRef: sameOrientation ? a.fromRef : a.toRef, toRef: sameOrientation ? a.toRef : a.fromRef };
    }
    return s;
  });
}

/**
 * Automatically remove ALL crossings by reassigning endpoint refs per
 * pole pair. Ordering rule: sort the "from" side endpoints top-to-bottom
 * (heightFromTop asc), and re-map each span to the "to" endpoint that
 * matches the same slot after sorting the "to" side top-to-bottom.
 *
 * Preserves: conductor type, size, sag, tension, color, phase, manual flags.
 * Modifies:  fromRef / toRef only.
 */
export function autoFixCrossings(poles: PoleState[], spans: Span[]): { spans: Span[]; swapped: number } {
  const byPole = new Map(poles.map((p) => [p.id, endpointMap(p.attachments)]));
  const groups = new Map<string, Span[]>();
  for (const s of spans) {
    const key = pairKey(s.fromPoleId, s.toPoleId);
    const list = groups.get(key) ?? [];
    list.push(s); groups.set(key, list);
  }
  let swapped = 0;
  const patch = new Map<string, Partial<Span>>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    // Normalize direction to the first span's direction
    const fromPoleId = list[0].fromPoleId;
    const toPoleId = list[0].toPoleId;
    const fromEps = byPole.get(fromPoleId);
    const toEps = byPole.get(toPoleId);
    if (!fromEps || !toEps) continue;
    const rows = list.map((s) => {
      const forward = s.fromPoleId === fromPoleId;
      const fRef = forward ? s.fromRef : s.toRef;
      const tRef = forward ? s.toRef : s.fromRef;
      return {
        s, forward, fRef, tRef,
        fH: fromEps.get(fRef)?.heightFromTop ?? Number.POSITIVE_INFINITY,
        tH: toEps.get(tRef)?.heightFromTop ?? Number.POSITIVE_INFINITY,
      };
    });
    // Sort by the FROM side (top-to-bottom)
    const sortedFrom = [...rows].sort((a, b) => a.fH - b.fH);
    // Sort the TO refs alone (top-to-bottom) and reassign in order
    const sortedToRefs = [...rows].sort((a, b) => a.tH - b.tH).map((r) => r.tRef);
    for (let i = 0; i < sortedFrom.length; i++) {
      const r = sortedFrom[i];
      const newT = sortedToRefs[i];
      if (newT !== r.tRef) {
        swapped++;
        patch.set(r.s.id, r.forward
          ? { toRef: newT }
          : { fromRef: newT });
      }
    }
  }
  if (patch.size === 0) return { spans, swapped: 0 };
  return {
    spans: spans.map((s) => patch.has(s.id) ? { ...s, ...patch.get(s.id)! } : s),
    swapped,
  };
}
