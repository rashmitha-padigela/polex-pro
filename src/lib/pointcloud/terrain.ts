// Ground filtering and gridded DTM. All values are in the cloud's own units.
// Gaps stay null — the surface never extrapolates over missing ground.
import { tinElevation, type TinSurface } from "./tin";

export interface Terrain {
  tin?: TinSurface;
  contours?: Float64Array;
  minX: number; minY: number; cell: number; nx: number; ny: number;
  z: Float64Array;          // NaN = no ground
  std: Float64Array;        // per-cell spread of ground points (NaN when <2)
  filled: Uint8Array;       // 1 = cell filled from neighbours, not measured
  groundPoints: number;
  coverage: number;         // measured cells / cells with any point footprint
  gapCells: number;
  meanStd: number | null;
  zMin: number; zMax: number;
  warnings: string[];
}

/**
 * Simple progressive-minimum ground filter for unclassified data: a point is
 * ground when it lies within `tol` of its cell minimum and that cell minimum is
 * not raised above the neighbourhood minimum by more than the slope allowance.
 */
export function autoGroundMask(
  xs: Float64Array, ys: Float64Array, zs: Float64Array,
  cell: number, tol: number, maxSlope = 0.6, radius = 3,
): Uint8Array {
  const n = xs.length;
  const out = new Uint8Array(n);
  if (n === 0) return out;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) { minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]); minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]); }
  const nx = Math.max(1, Math.floor((maxX - minX) / cell) + 1), ny = Math.max(1, Math.floor((maxY - minY) / cell) + 1);
  const cmin = new Float64Array(nx * ny).fill(Infinity);
  const idx = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.floor((ys[i] - minY) / cell) * nx + Math.floor((xs[i] - minX) / cell);
    idx[i] = k; if (zs[i] < cmin[k]) cmin[k] = zs[i];
  }
  const ok = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (!Number.isFinite(cmin[k])) continue;
    let wmin = Infinity, wd = 0;
    for (let dj = -radius; dj <= radius; dj++) for (let di = -radius; di <= radius; di++) {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const v = cmin[jj * nx + ii]; if (v < wmin) { wmin = v; wd = Math.hypot(di, dj) * cell; }
    }
    if (cmin[k] - wmin <= maxSlope * wd + tol) ok[k] = 1;
  }
  for (let i = 0; i < n; i++) if (ok[idx[i]] && zs[i] - cmin[idx[i]] <= tol) out[i] = 1;
  return out;
}

export function buildTerrain(xs: Float64Array, ys: Float64Array, zs: Float64Array, cellSize?: number | null): Terrain | null {
  const n = xs.length;
  if (n < 3) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) { minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]); minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]); }
  const area = Math.max(1e-9, (maxX - minX) * (maxY - minY));
  const density = n / area;
  const cell = cellSize && cellSize > 0 ? cellSize : Math.max(0.25, Math.min(5, 2 / Math.sqrt(density)));
  let nx = Math.floor((maxX - minX) / cell) + 1, ny = Math.floor((maxY - minY) / cell) + 1;
  const warnings: string[] = [];
  let c = cell;
  while (nx * ny > 4_000_000) { c *= 1.5; nx = Math.floor((maxX - minX) / c) + 1; ny = Math.floor((maxY - minY) / c) + 1; }
  if (c !== cell) warnings.push(`Grid cell enlarged to ${c.toFixed(2)} to keep the surface responsive.`);
  const sum = new Float64Array(nx * ny), sq = new Float64Array(nx * ny), cnt = new Uint32Array(nx * ny);
  for (let i = 0; i < n; i++) {
    const k = Math.floor((ys[i] - minY) / c) * nx + Math.floor((xs[i] - minX) / c);
    sum[k] += zs[i]; sq[k] += zs[i] * zs[i]; cnt[k]++;
  }
  const z = new Float64Array(nx * ny).fill(NaN), std = new Float64Array(nx * ny).fill(NaN);
  let measured = 0, sdSum = 0, sdN = 0;
  for (let k = 0; k < z.length; k++) if (cnt[k]) {
    z[k] = sum[k] / cnt[k]; measured++;
    if (cnt[k] > 1) { const v = Math.max(0, sq[k] / cnt[k] - z[k] * z[k]); std[k] = Math.sqrt(v); sdSum += std[k]; sdN++; }
  }
  // Fill isolated holes only (≥5 of 8 neighbours measured).
  const filled = new Uint8Array(nx * ny);
  const z2 = z.slice();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (!Number.isNaN(z[k])) continue;
    let s = 0, m = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue; const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const v = z[jj * nx + ii]; if (!Number.isNaN(v)) { s += v; m++; }
    }
    if (m >= 5) { z2[k] = s / m; filled[k] = 1; }
  }
  let gap = 0, zMin = Infinity, zMax = -Infinity;
  for (let k = 0; k < z2.length; k++) { if (Number.isNaN(z2[k])) gap++; else { zMin = Math.min(zMin, z2[k]); zMax = Math.max(zMax, z2[k]); } }
  const coverage = measured / (nx * ny);
  if (coverage < 0.6) warnings.push(`Only ${(coverage * 100).toFixed(0)}% of the area has ground points; clearances over gaps are reported as missing.`);
  return { minX, minY, cell: c, nx, ny, z: z2, std, filled, groundPoints: n, coverage, gapCells: gap, meanStd: sdN ? sdSum / sdN : null, zMin, zMax, warnings };
}

export interface GroundSample { z: number; uncertainty: number | null; interpolated: boolean }

/** Bilinear ground elevation at (X, Y); null when the location is a gap or outside. */
export function groundAt(t: Terrain, X: number, Y: number): GroundSample | null {
  if (t.tin) {
    const z = tinElevation(t.tin, X, Y);
    if (z != null) return { z, uncertainty: t.meanStd, interpolated: false };
    // If TIN rejected a micro-triangle right over a measured DTM cell, honour the measured cell;
    // empty/NaN gap cells still return null so gaps are never fabricated.
    const ix = Math.floor((X - t.minX) / t.cell), iy = Math.floor((Y - t.minY) / t.cell);
    if (ix >= 0 && iy >= 0 && ix < t.nx && iy < t.ny) {
      const k = iy * t.nx + ix;
      const v = t.z[k];
      if (v != null && !Number.isNaN(v) && t.filled[k] === 0) {
        const sd = !Number.isNaN(t.std[k]) ? t.std[k] : t.meanStd;
        return { z: v, uncertainty: sd ?? null, interpolated: true };
      }
    }
    return null;
  }
  const fx = (X - t.minX) / t.cell - 0.5, fy = (Y - t.minY) / t.cell - 0.5;
  const i0 = Math.floor(fx), j0 = Math.floor(fy);
  const get = (i: number, j: number) => (i < 0 || j < 0 || i >= t.nx || j >= t.ny ? NaN : t.z[j * t.nx + i]);
  const a = get(i0, j0), b = get(i0 + 1, j0), c = get(i0, j0 + 1), d = get(i0 + 1, j0 + 1);
  const ci = Math.round(fx), cj = Math.round(fy);
  const ck = ci >= 0 && cj >= 0 && ci < t.nx && cj < t.ny ? cj * t.nx + ci : -1;
  const sd = ck >= 0 && !Number.isNaN(t.std[ck]) ? t.std[ck] : null;
  const interp = ck >= 0 && t.filled[ck] === 1;
  if (![a, b, c, d].some(Number.isNaN)) {
    const u = fx - i0, v = fy - j0;
    return { z: a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v, uncertainty: sd, interpolated: interp };
  }
  // Edge of data: nearest measured cell only if the point is inside it.
  const nx = Math.floor((X - t.minX) / t.cell), ny = Math.floor((Y - t.minY) / t.cell);
  const v = get(nx, ny);
  return Number.isNaN(v) ? null : { z: v, uncertainty: sd, interpolated: true };
}

export interface NearestGroundSample extends GroundSample { dist: number }

/**
 * Nearest valid measured/filled DTM ground within `maxRadius` (in cloud units)
 * around (X, Y). Uses inverse-distance weighting over cells within a tight ring
 * around the closest hit so pole snapping handles trunk shadows without extrapolating
 * across large missing regions.
 */
export function nearestTerrainGround(t: Terrain, X: number, Y: number, maxRadius: number): NearestGroundSample | null {
  if (!Number.isFinite(X) || !Number.isFinite(Y) || !(maxRadius > 0)) return null;
  const cx = Math.floor((X - t.minX) / t.cell);
  const cy = Math.floor((Y - t.minY) / t.cell);
  const rCells = Math.min(200, Math.ceil(maxRadius / t.cell) + 1);
  const i0 = Math.max(0, cx - rCells), i1 = Math.min(t.nx - 1, cx + rCells);
  const j0 = Math.max(0, cy - rCells), j1 = Math.min(t.ny - 1, cy + rCells);
  if (i0 > i1 || j0 > j1) return null;
  const maxR2 = maxRadius * maxRadius;
  let minD2 = Infinity;
  const hits: { d: number; z: number; sd: number | null }[] = [];
  for (let j = j0; j <= j1; j++) {
    const gy = t.minY + (j + 0.5) * t.cell;
    const dy = gy - Y;
    const dy2 = dy * dy;
    if (dy2 > maxR2) continue;
    const row = j * t.nx;
    for (let i = i0; i <= i1; i++) {
      const k = row + i;
      const z = t.z[k];
      if (z == null || Number.isNaN(z)) continue;
      const gx = t.minX + (i + 0.5) * t.cell;
      const dx = gx - X;
      const d2 = dx * dx + dy2;
      if (d2 > maxR2) continue;
      if (d2 < minD2) minD2 = d2;
      const sd = t.std[k];
      hits.push({ d: Math.sqrt(d2), z, sd: sd != null && !Number.isNaN(sd) ? sd : null });
    }
  }
  if (!hits.length) return null;
  const minDist = Math.sqrt(minD2);
  const band = minDist + Math.max(t.cell, minDist * 0.35);
  let wSum = 0, zSum = 0, sdSum = 0, sdN = 0;
  for (const h of hits) {
    if (h.d > band) continue;
    const w = 1 / Math.max(h.d, 1e-4);
    wSum += w; zSum += w * h.z;
    if (h.sd != null) { sdSum += h.sd; sdN++; }
  }
  return { z: zSum / wSum, dist: minDist, uncertainty: sdN ? sdSum / sdN : t.meanStd, interpolated: true };
}
