// Geometric pole detection (no trained model). A pole is a thin, tall,
// vertically continuous and isolated column of points standing on the ground.
// Results are kept apart from classification codes: a per-point pole id
// (0 = none) plus a list of detected poles. Coordinates are never changed.

export interface PoleParams {
  /** cloud units per metre */
  upm: number;
  minHeight_m: number; maxWidth_m: number; minFill: number; minConfidence: number;
}
export const DEFAULT_POLE: Omit<PoleParams, "upm"> = { minHeight_m: 4, maxWidth_m: 1.2, minFill: 0.55, minConfidence: 0.4 };

export interface DetectedPole {
  id: number; // 1-based, matches poleOf values
  /** Offsets in the dataset's local frame (add dataset origin for absolute). */
  cx: number; cy: number; baseZ: number; topZ: number;
  minX: number; maxX: number; minY: number; maxY: number;
  height_m: number;
  /** Width across the middle of the pole, null when too few points to measure. */
  width_m: number | null;
  points: number; confidence: number;
  /** Lean of the pole axis from vertical, degrees. */
  lean_deg: number;
  source: "auto" | "manual";
}
export interface PoleResult { poles: DetectedPole[]; poleOf: Uint16Array; candidates: number; rejected: { tree: number; wall: number; short: number; gap: number } }

const BIN_M = 0.5;

/** Ground height per 2 m cell: ground-class points when given, otherwise lowest point. */
function groundGrid(pos: Float32Array, count: number, isGround: ((i: number) => boolean) | null, cell: number, minX: number, minY: number, nx: number, ny: number) {
  const g = new Float64Array(nx * ny).fill(NaN);
  for (let i = 0; i < count; i++) {
    if (isGround && !isGround(i)) continue;
    const k = Math.min(ny - 1, Math.floor((pos[i * 3 + 1] - minY) / cell)) * nx + Math.min(nx - 1, Math.floor((pos[i * 3] - minX) / cell));
    const z = pos[i * 3 + 2]; if (Number.isNaN(g[k]) || z < g[k]) g[k] = z;
  }
  // Fill empty cells from nearest neighbours (a few passes); still-empty stays NaN.
  for (let pass = 0; pass < 4; pass++) {
    const n = g.slice();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!Number.isNaN(g[j * nx + i])) continue;
      let s = 0, c = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const v = g[b * nx + a]; if (!Number.isNaN(v)) { s += v; c++; } }
      if (c) n[j * nx + i] = s / c;
    }
    g.set(n);
  }
  return g;
}

export function detectPoles(pos: Float32Array, count: number, P: PoleParams, isGround: ((i: number) => boolean) | null, onProgress?: (p: number, stage: string) => void): PoleResult {
  const u = P.upm, cell = 0.4 * u, gcell = 2 * u, bin = BIN_M * u;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < count; i++) { const x = pos[i * 3], y = pos[i * 3 + 1]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const gnx = Math.max(1, Math.ceil((maxX - minX) / gcell) + 1), gny = Math.max(1, Math.ceil((maxY - minY) / gcell) + 1);
  onProgress?.(0.05, "Ground model");
  const gg = groundGrid(pos, count, isGround, gcell, minX, minY, gnx, gny);
  const ground = (x: number, y: number) => gg[Math.min(gny - 1, Math.floor((y - minY) / gcell)) * gnx + Math.min(gnx - 1, Math.floor((x - minX) / gcell))];

  // Per 0.4 m column: occupied 0.5 m height bins above ground (sparse map).
  onProgress?.(0.25, "Vertical columns");
  const nx = Math.ceil((maxX - minX) / cell) + 1;
  const ck = (x: number, y: number) => Math.floor((y - minY) / cell) * nx + Math.floor((x - minX) / cell);
  const NB = 80; // up to 40 m
  const cols = new Map<number, Uint16Array>(); // bins
  const hag = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const g = ground(pos[i * 3], pos[i * 3 + 1]);
    const h = Number.isNaN(g) ? NaN : pos[i * 3 + 2] - g; hag[i] = h;
    if (!(h > 0.3 * u) || h >= NB * bin) continue;
    const k = ck(pos[i * 3], pos[i * 3 + 1]);
    let c = cols.get(k); if (!c) { c = new Uint16Array(NB); cols.set(k, c); }
    const b = Math.floor(h / bin); if (c[b] < 65535) c[b]++;
  }
  const colTotal = (k: number, b0: number, b1: number) => { const c = cols.get(k); if (!c) return 0; let s = 0; for (let b = Math.max(0, b0); b < Math.min(NB, b1); b++) s += c[b]; return s; };

  // Candidate columns: reaching low (< 1.5 m) and continuous to at least minHeight.
  onProgress?.(0.45, "Candidates");
  const minBins = Math.ceil(P.minHeight_m / BIN_M);
  const cand = new Set<number>();
  for (const [k, c] of cols) {
    if (!(c[0] + c[1] + c[2])) continue;
    let top = -1; for (let b = NB - 1; b >= 0; b--) if (c[b]) { top = b; break; }
    if (top + 1 < minBins) continue;
    let filled = 0; for (let b = 0; b <= top; b++) if (c[b]) filled++;
    if (filled / (top + 1) >= P.minFill * 0.8) cand.add(k);
  }

  // Group touching candidate columns.
  const comps: number[][] = []; const seen = new Set<number>();
  for (const k of cand) {
    if (seen.has(k)) continue;
    const q = [k], comp: number[] = []; seen.add(k);
    while (q.length) {
      const a = q.pop()!; comp.push(a);
      for (const d of [1, -1, nx, -nx, nx + 1, nx - 1, -nx + 1, -nx - 1]) { const b = a + d; if (cand.has(b) && !seen.has(b)) { seen.add(b); q.push(b); } }
    }
    comps.push(comp);
  }

  onProgress?.(0.6, "Checking shape");
  const rejected = { tree: 0, wall: 0, short: 0, gap: 0 };
  const accepted: { cells: Set<number>; conf: number; bins: number }[] = [];
  const maxCells = Math.ceil(P.maxWidth_m / 0.4) + 1;
  for (const comp of comps) {
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (const k of comp) { const i = k % nx, j = Math.floor(k / nx); i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
    const w = i1 - i0 + 1, h = j1 - j0 + 1;
    if (Math.max(w, h) > maxCells) { rejected.wall++; continue; } // too wide / long: wall, building edge or hedge
    // Merged occupancy of the column group.
    const merged = new Uint32Array(NB);
    for (const k of comp) { const c = cols.get(k)!; for (let b = 0; b < NB; b++) merged[b] += c[b]; }
    let top = -1; for (let b = NB - 1; b >= 0; b--) if (merged[b]) { top = b; break; }
    let filled = 0; for (let b = 0; b <= top; b++) if (merged[b]) filled++;
    const fill = filled / (top + 1);
    if (top + 1 < minBins) { rejected.short++; continue; }
    if (fill < P.minFill) { rejected.gap++; continue; }
    // Isolation: points in a ring 1.2–3 m around the group, in the trunk band 1.5 m … 70 % of height.
    const b0 = 3, b1 = Math.max(4, Math.floor((top + 1) * 0.7));
    let core = 0; for (const k of comp) core += colTotal(k, b0, b1);
    const ci = (i0 + i1) / 2, cj = (j0 + j1) / 2; let ring = 0;
    for (let dj = -8; dj <= 8; dj++) for (let di = -8; di <= 8; di++) {
      const r = Math.hypot(di, dj) * 0.4; if (r < 1.2 || r > 3) continue;
      ring += colTotal(Math.round(cj + dj) * nx + Math.round(ci + di), b0, b1);
    }
    const iso = core ? core / (core + ring) : 0;
    if (iso < 0.45) { rejected.tree++; continue; } // surrounded by points: tree trunk / canopy, wall
    const heightScore = Math.min(1, (top + 1) / (minBins * 2));
    const conf = Math.max(0, Math.min(1, 0.45 * fill + 0.4 * iso + 0.15 * heightScore));
    if (conf < P.minConfidence) { rejected.gap++; continue; }
    accepted.push({ cells: new Set(comp), conf, bins: top + 1 });
  }

  // Assign points and measure each pole.
  onProgress?.(0.8, "Measuring poles");
  const poleOf = new Uint16Array(count);
  const cellPole = new Map<number, number>();
  accepted.slice(0, 65000).forEach((a, n) => a.cells.forEach((k) => cellPole.set(k, n + 1)));
  const acc = accepted.map(() => ({ n: 0, sx: 0, sy: 0, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity, lo: [0, 0, 0], hi: [0, 0, 0] }));
  for (let i = 0; i < count; i++) {
    const h = hag[i]; if (!(h > -0.3 * u)) continue;
    const id = cellPole.get(ck(pos[i * 3], pos[i * 3 + 1])); if (!id) continue;
    const a = acc[id - 1]; if (h > (accepted[id - 1].bins + 1) * bin) continue;
    poleOf[i] = id;
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    a.n++; a.sx += x; a.sy += y;
    a.minX = Math.min(a.minX, x); a.maxX = Math.max(a.maxX, x); a.minY = Math.min(a.minY, y); a.maxY = Math.max(a.maxY, y);
    a.minZ = Math.min(a.minZ, z); a.maxZ = Math.max(a.maxZ, z);
    const half = (accepted[id - 1].bins * bin) / 2;
    const t = h < half ? a.lo : a.hi; t[0]++; t[1] += x; t[2] += y;
  }
  const poles: DetectedPole[] = [];
  acc.forEach((a, n) => {
    if (!a.n) return;
    const cx = a.sx / a.n, cy = a.sy / a.n, baseZ = ground(cx, cy);
    const g = Number.isNaN(baseZ) ? a.minZ : Math.min(baseZ, a.minZ);
    const height = (a.maxZ - g) / u;
    let lean = 0;
    if (a.lo[0] > 3 && a.hi[0] > 3) {
      const d = Math.hypot(a.hi[1] / a.hi[0] - a.lo[1] / a.lo[0], a.hi[2] / a.hi[0] - a.lo[2] / a.lo[0]);
      lean = (Math.atan2(d, (height * u) / 2) * 180) / Math.PI;
    }
    poles.push({ id: n + 1, cx, cy, baseZ: g, topZ: a.maxZ, minX: a.minX, maxX: a.maxX, minY: a.minY, maxY: a.maxY, height_m: height,
      width_m: measureWidth(pos, count, poleOf, n + 1, g + height * u * 0.35, g + height * u * 0.65, u), points: a.n,
      confidence: Math.max(0, accepted[n].conf - Math.min(0.3, lean / 30)), lean_deg: lean, source: "auto" });
  });
  onProgress?.(1, "Done");
  return { poles, poleOf, candidates: comps.length, rejected };
}

/** Median horizontal spread in the middle band; null when fewer than 12 points. */
function measureWidth(pos: Float32Array, count: number, poleOf: Uint16Array, id: number, z0: number, z1: number, u: number): number | null {
  let n = 0, sx = 0, sy = 0; const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < count; i++) if (poleOf[i] === id) { const z = pos[i * 3 + 2]; if (z < z0 || z > z1) continue; xs.push(pos[i * 3]); ys.push(pos[i * 3 + 1]); sx += pos[i * 3]; sy += pos[i * 3 + 1]; n++; }
  if (n < 12) return null;
  const cx = sx / n, cy = sy / n;
  const r = xs.map((x, k) => Math.hypot(x - cx, ys[k] - cy)).sort((a, b) => a - b);
  return (2 * r[Math.floor(r.length * 0.9)]) / u; // 90th percentile radius → diameter
}

/** Manual pole from a picked point: points within radius of the click column, ground to top. */
export function manualPole(pos: Float32Array, count: number, poleOf: Uint16Array, id: number, x: number, y: number, radius: number, groundZ: number | null, u: number): DetectedPole | null {
  let n = 0, sx = 0, sy = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2];
    if (Math.hypot(px - x, py - y) > radius) continue;
    if (groundZ != null && pz < groundZ - radius) continue;
    if (poleOf[i]) continue;
    poleOf[i] = id; n++; sx += px; sy += py;
    minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
  }
  if (!n) return null;
  const base = groundZ ?? minZ;
  return { id, cx: sx / n, cy: sy / n, baseZ: base, topZ: maxZ, minX, maxX, minY, maxY, height_m: (maxZ - base) / u, width_m: null, points: n, confidence: 1, lean_deg: 0, source: "manual" };
}
