// Smart label layout engine for the Profile Sheet.
//
// Given a set of label boxes anchored to reference points (poles, cable
// low-points, span midpoints, annotations…), resolve overlaps by nudging
// each box away from its neighbours while keeping the anchor line intact.
// Users can also override each label's position with an explicit
// `{ dx, dy }` offset stored per-id — the resolver treats those offsets as
// the *preferred* location and only moves further if collisions remain.

export interface LabelBox {
  id: string;
  /** Anchor point in SVG units (where the leader line should end). */
  anchorX: number;
  anchorY: number;
  /** Desired top-left corner before collision resolution. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional priority — higher values win (moved less). */
  priority?: number;
  /** Optional clamp box (usually the plot frame). */
  clamp?: { xMin: number; xMax: number; yMin: number; yMax: number };
}

export interface ResolvedLabel extends LabelBox {
  /** Final top-left after collision resolution + user offset. */
  finalX: number;
  finalY: number;
  /** True when the resolver shifted the box (leader line needed). */
  moved: boolean;
}

export interface LabelOffset { dx: number; dy: number }

/**
 * Rectangles-overlap test.
 */
function overlaps(a: { x: number; y: number; width: number; height: number },
                  b: { x: number; y: number; width: number; height: number },
                  pad = 2): boolean {
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

/**
 * Push `moving` outside of `fixed` along the shortest axis while staying in
 * the clamp box if provided. Returns a new top-left.
 */
function pushAway(moving: LabelBox, fixed: { x: number; y: number; width: number; height: number },
                  pad = 2): { x: number; y: number } {
  const nx = moving.x;
  const ny = moving.y;
  // Compute the four candidate deltas.
  const dxLeft  = (fixed.x - pad) - (nx + moving.width);        // move left
  const dxRight = (fixed.x + fixed.width + pad) - nx;           // move right
  const dyUp    = (fixed.y - pad) - (ny + moving.height);       // move up
  const dyDown  = (fixed.y + fixed.height + pad) - ny;          // move down
  // Prefer vertical nudges (engineering drawings read left→right).
  const candidates = [
    { x: nx, y: ny + dyDown, cost: Math.abs(dyDown) },
    { x: nx, y: ny + dyUp,   cost: Math.abs(dyUp) },
    { x: nx + dxRight, y: ny, cost: Math.abs(dxRight) * 1.4 },
    { x: nx + dxLeft,  y: ny, cost: Math.abs(dxLeft) * 1.4 },
  ].filter((c) => Number.isFinite(c.cost));
  candidates.sort((a, b) => a.cost - b.cost);
  for (const c of candidates) {
    if (!moving.clamp) return { x: c.x, y: c.y };
    const inside =
      c.x >= moving.clamp.xMin && c.x + moving.width <= moving.clamp.xMax &&
      c.y >= moving.clamp.yMin && c.y + moving.height <= moving.clamp.yMax;
    if (inside) return { x: c.x, y: c.y };
  }
  return candidates[0] ?? { x: nx, y: ny };
}

/**
 * Resolve overlaps for a set of labels. Higher `priority` labels stay put;
 * lower-priority ones move. Deterministic — same input → same output.
 */
export function resolveLabelLayout(
  input: LabelBox[],
  offsets: Record<string, LabelOffset> = {},
  opts: { maxIterations?: number; padding?: number } = {},
): ResolvedLabel[] {
  const pad = opts.padding ?? 3;
  const maxIter = opts.maxIterations ?? 40;

  // Apply user offsets and clamp to plot area up-front.
  const placed: ResolvedLabel[] = input.map((b) => {
    const off = offsets[b.id] ?? { dx: 0, dy: 0 };
    let x = b.x + off.dx;
    let y = b.y + off.dy;
    if (b.clamp) {
      x = Math.min(Math.max(x, b.clamp.xMin), b.clamp.xMax - b.width);
      y = Math.min(Math.max(y, b.clamp.yMin), b.clamp.yMax - b.height);
    }
    return { ...b, x, y, finalX: x, finalY: y, moved: off.dx !== 0 || off.dy !== 0 };
  });

  // Sort by priority DESC so high-priority items act as fixed anchors first.
  const order = placed
    .map((_, i) => i)
    .sort((a, b) => (placed[b].priority ?? 0) - (placed[a].priority ?? 0));

  for (let iter = 0; iter < maxIter; iter++) {
    let moved = false;
    for (let oi = 0; oi < order.length; oi++) {
      const i = order[oi];
      const a = placed[i];
      for (let oj = 0; oj < oi; oj++) {
        const j = order[oj];
        const b = placed[j];
        const boxA = { x: a.finalX, y: a.finalY, width: a.width, height: a.height };
        const boxB = { x: b.finalX, y: b.finalY, width: b.width, height: b.height };
        if (!overlaps(boxA, boxB, pad)) continue;
        // Move the lower-priority label (a) away from b.
        const target = pushAway(
          { ...a, x: a.finalX, y: a.finalY },
          boxB, pad,
        );
        if (target.x !== a.finalX || target.y !== a.finalY) {
          a.finalX = target.x;
          a.finalY = target.y;
          a.moved = true;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  return placed;
}
