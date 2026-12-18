import * as THREE from "three";
import { aboveGroundHeight, type PoleState, type Span } from "./types";
import { alignedAttachments, armForRef } from "@/lib/pole-assembly/span-alignment";
import { resolveEndpointLocal } from "@/lib/exporters/scene-geometry";
import { rotatePoleOffset, poleSurfaceRadius } from "@/lib/pole-assembly/pole-frame";
import { liveBaseY } from "@/lib/pointcloud/snap";

export const POLE_SWEEP_MARGIN_FT = 0.25;
export function spanEnds(poles: PoleState[], spans: Span[], s: Span): [THREE.Vector3, THREE.Vector3] | null {
  const a = poles.find(p => p.id === s.fromPoleId), b = poles.find(p => p.id === s.toPoleId);
  if (!a || !b) return null;
  const endpoint = (p: PoleState, ref: string) => {
    const local = resolveEndpointLocal(ref, alignedAttachments(p, poles, spans), aboveGroundHeight(p), p.type, p);
    if (!local) return null;
    const world = rotatePoleOffset(local, p);
    return new THREE.Vector3(world.x + p.layoutX_ft, world.y + liveBaseY(p), world.z + (p.layoutZ_ft ?? 0));
  };
  const from = endpoint(a, s.fromRef), to = endpoint(b, s.toRef);
  return from && to ? [from, to] : null;
}

export function spanPoleConflicts(poles: PoleState[], spans: Span[], span: Span, margin = POLE_SWEEP_MARGIN_FT): string[] {
  const ends = spanEnds(poles, spans, span);
  if (!ends) return ["Missing conductor endpoint"];
  const [a, b] = ends, conflicts: string[] = [];
  const point = (t: number) => a.clone().lerp(b, t).add(new THREE.Vector3(0, -4 * span.sag_ft * t * (1 - t), 0));
  for (const pole of poles) {
    for (let i = 0; i < 64; i++) {
      const start = point(i / 64), end = point((i + 1) / 64);
      const dx = end.x - start.x, dz = end.z - start.z;
      const t = Math.max(0, Math.min(1, ((pole.layoutX_ft - start.x) * dx + ((pole.layoutZ_ft ?? 0) - start.z) * dz) / (dx * dx + dz * dz || 1)));
      const nearest = start.lerp(end, t), y = nearest.y - liveBaseY(pole);
      if (y < 0 || y > aboveGroundHeight(pole)) continue;
      if (Math.hypot(nearest.x - pole.layoutX_ft, nearest.z - (pole.layoutZ_ft ?? 0)) < poleSurfaceRadius(pole, y) + margin) {
        conflicts.push(pole.id); break;
      }
    }
  }
  return conflicts;
}

function normalized(s: Span, poleId: string) {
  return s.fromPoleId === poleId ? { from: s.fromRef, to: s.toRef, forward: true } : { from: s.toRef, to: s.fromRef, forward: false };
}
function circuit(p: PoleState, ref: string): string {
  const arm = armForRef(p, ref);
  if (!arm) return ref;
  const [kind, id, slot] = ref.split(":");
  const ins = kind === "ins" ? p.attachments.find(a => a.id === id) : undefined;
  const index = Number(ins?.props.slot ?? slot ?? 0);
  const qty = Number(arm.props.armSlots ?? arm.props.insulatorQty ?? 3);
  return `${arm.id}:${qty === 6 ? Math.floor(index / 3) : 0}`;
}

/** Bundle boundaries prevent mixing circuits, arms, neutral networks or unrelated pole pairs. */
export function swipeBundle(poles: PoleState[], spans: Span[], id: string): Span[] {
  const s = spans.find(s => s.id === id);
  if (!s) return [];
  const a = poles.find(p => p.id === s.fromPoleId), b = poles.find(p => p.id === s.toPoleId);
  if (!a || !b) return [];
  return spans.filter(t => {
    if (t.conductorType !== s.conductorType) return false;
    if (!((t.fromPoleId === a.id && t.toPoleId === b.id) || (t.fromPoleId === b.id && t.toPoleId === a.id))) return false;
    const n = normalized(t, a.id);
    return circuit(a, n.from) === circuit(a, s.fromRef) && circuit(b, n.to) === circuit(b, s.toRef);
  }).sort((x, y) => {
    const slot = (t: Span) => {
      const ref = normalized(t, a.id).to, [kind, id, index] = ref.split(":");
      return kind === "arm" ? Number(index) : Number(b.attachments.find(a => a.id === id)?.props.slot ?? 0);
    };
    return slot(x) - slot(y) || x.id.localeCompare(y.id);
  });
}

function assign(spans: Span[], bundle: Span[], refs: string[]): Span[] {
  const first = bundle[0];
  if (!first) return spans;
  const patch = new Map(bundle.map((s, i) => [s.id, s.fromPoleId === first.fromPoleId ? { toRef: refs[i] } : { fromRef: refs[i] }]));
  return spans.map(s => patch.has(s.id) ? { ...s, ...patch.get(s.id) } : s);
}
export function swipeOutSpans(poles: PoleState[], spans: Span[], id: string, mode: "mirror" | "cycle" = "mirror"): Span[] {
  const bundle = swipeBundle(poles, spans, id), first = bundle[0];
  if (!first || bundle.length < 2) return spans;
  const refs = bundle.map(s => normalized(s, first.fromPoleId).to);
  const next = mode === "mirror" ? [...refs].reverse() : [...refs.slice(1), refs[0]];
  return assign(spans, bundle, next);
}

export function geometricCrossings(poles: PoleState[], spans: Span[]): { aId: string; bId: string }[] {
  const result: { aId: string; bId: string }[] = [];
  for (let i = 0; i < spans.length; i++) for (let j = i + 1; j < spans.length; j++) {
    const a = spans[i], b = spans[j];
    const same = a.fromPoleId === b.fromPoleId && a.toPoleId === b.toPoleId;
    const reverse = a.fromPoleId === b.toPoleId && a.toPoleId === b.fromPoleId;
    if (!same && !reverse) continue;
    const ea = spanEnds(poles, spans, a), eb = spanEnds(poles, spans, b);
    if (!ea || !eb) continue;
    const [a0, a1] = ea, [b0, b1] = reverse ? [eb[1], eb[0]] : eb;
    const direction = a1.clone().sub(a0).setY(0).normalize(), transverse = new THREE.Vector3(-direction.z, 0, direction.x);
    const start = a0.clone().sub(b0).dot(transverse), end = a1.clone().sub(b1).dot(transverse);
    if (start * end < -1e-8) {
      const t = start / (start - end);
      const ay = a0.y + (a1.y - a0.y) * t - 4 * a.sag_ft * t * (1 - t);
      const by = b0.y + (b1.y - b0.y) * t - 4 * b.sag_ft * t * (1 - t);
      if (Math.abs(ay - by) < 0.1) result.push({ aId: a.id, bId: b.id });
    }
  }
  return result;
}

/** Finite permutation search never creates terminals or promises to solve impossible framing. */
export function autoUntangleCircuit(poles: PoleState[], spans: Span[]): { spans: Span[]; changed: number; unresolved: string[] } {
  let next = spans;
  const visited = new Set<string>();
  for (const s of spans) {
    if (visited.has(s.id)) continue;
    const bundle = swipeBundle(poles, next, s.id), first = bundle[0];
    bundle.forEach(s => visited.add(s.id));
    if (!first || bundle.length < 2 || bundle.length > 6) continue;
    const refs = bundle.map(s => normalized(s, first.fromPoleId).to);
    const score = (candidate: Span[]) => {
      const selected = candidate.filter(s => bundle.some(b => b.id === s.id));
      return geometricCrossings(poles, candidate).filter(c => selected.some(s => s.id === c.aId) && selected.some(s => s.id === c.bId)).length * 1e6 + selected.reduce((sum, s) => {
        const ends = spanEnds(poles, candidate, s);
        return sum + spanPoleConflicts(poles, candidate, s).length * 1e7 + (ends ? ends[0].distanceToSquared(ends[1]) : 1e12);
      }, 0);
    };
    let best = next, bestScore = score(next);
    const search = (chosen: string[], remaining: string[]) => {
      if (!remaining.length) {
        const candidate = assign(next, bundle, chosen), cost = score(candidate);
        if (cost < bestScore - 1e-6) { best = candidate; bestScore = cost; }
        return;
      }
      remaining.forEach((r, i) => search([...chosen, r], remaining.filter((_, j) => i !== j)));
    };
    search([], refs); next = best;
  }
  const unresolved = next.flatMap(s => spanPoleConflicts(poles, next, s).map(p => `${s.id}: pole ${p}`));
  geometricCrossings(poles, next).forEach(c => unresolved.push(`${c.aId} / ${c.bId}: crossing`));
  return { spans: next, changed: next.filter((s, i) => s.fromRef !== spans[i].fromRef || s.toRef !== spans[i].toRef).length, unresolved };
}