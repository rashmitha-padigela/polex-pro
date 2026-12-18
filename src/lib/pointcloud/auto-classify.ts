// Geometric LiDAR classification (no trained model):
// 1. Ground by a progressive morphological filter on a minimum-elevation grid.
// 2. Height above ground from that terrain model.
// 3. Above-ground points split into building vs vegetation from the shape of
//    their 3D neighbourhood (planarity / scattering eigen-features).
// Every point gets a confidence 0–255; low values are flagged for review.
// Codes written are ASPRS: 1 unclassified, 2 ground, 3/4/5 vegetation, 6 building.

export interface AutoParams {
  /** cloud units per metre */
  upm: number;
  cell_m: number; groundTol_m: number; slope: number; maxWindow_m: number;
  minBuildingHeight_m: number; reviewBelow: number; // 0..1
}
export const DEFAULT_AUTO: Omit<AutoParams, "upm"> = { cell_m: 1, groundTol_m: 0.3, slope: 0.3, maxWindow_m: 32, minBuildingHeight_m: 2, reviewBelow: 0.6 };

export interface AutoResult {
  cls: Uint8Array; conf: Uint8Array;
  counts: Record<number, number>; review: number; noTerrain: number; linear: number; meanConf: number;
}

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Square min/max filter of radius r over a grid with NaN = empty (ignored). */
function filt(src: Float64Array, nx: number, ny: number, r: number, max: boolean): Float64Array {
  const tmp = new Float64Array(src.length), out = new Float64Array(src.length);
  const pick = max ? Math.max : Math.min;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = NaN;
    for (let k = Math.max(0, i - r); k <= Math.min(nx - 1, i + r); k++) { const s = src[j * nx + k]; if (!Number.isNaN(s)) v = Number.isNaN(v) ? s : pick(v, s); }
    tmp[j * nx + i] = v;
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = NaN;
    for (let k = Math.max(0, j - r); k <= Math.min(ny - 1, j + r); k++) { const s = tmp[k * nx + i]; if (!Number.isNaN(s)) v = Number.isNaN(v) ? s : pick(v, s); }
    out[j * nx + i] = Number.isNaN(src[j * nx + i]) ? NaN : v;
  }
  return out;
}

/** Eigenvalues (descending) and the eigenvector of the smallest one for a symmetric 3x3. */
function eig3(a: number, b: number, c: number, d: number, e: number, f: number): [number, number, number, number] {
  // matrix [[a,d,f],[d,b,e],[f,e,c]]
  const p1 = d * d + f * f + e * e;
  const q = (a + b + c) / 3;
  const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  let l1 = q, l2 = q, l3 = q;
  if (p > 1e-15) {
    const B = [(a - q) / p, d / p, f / p, (b - q) / p, e / p, (c - q) / p];
    const detB = B[0] * (B[3] * B[5] - B[4] * B[4]) - B[1] * (B[1] * B[5] - B[4] * B[2]) + B[2] * (B[1] * B[4] - B[3] * B[2]);
    const r = Math.max(-1, Math.min(1, detB / 2));
    const phi = Math.acos(r) / 3;
    l1 = q + 2 * p * Math.cos(phi); l3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3); l2 = 3 * q - l1 - l3;
  }
  // normal = cross of two rows of (M - l3 I), largest one
  const r0 = [a - l3, d, f], r1 = [d, b - l3, e], r2 = [f, e, c - l3];
  const cr = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  let best = [0, 0, 1], bn = 0;
  for (const n of [cr(r0, r1), cr(r0, r2), cr(r1, r2)]) { const m = Math.hypot(n[0], n[1], n[2]); if (m > bn) { bn = m; best = n.map((x) => x / m); } }
  return [Math.max(l1, 0), Math.max(l2, 0), Math.max(l3, 0), Math.abs(best[2])];
}

export function autoClassify(pos: Float32Array, count: number, P: AutoParams, onProgress?: (p: number, stage: string) => void): AutoResult {
  const u = P.upm, cell = P.cell_m * u;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < count; i++) { const x = pos[i * 3], y = pos[i * 3 + 1]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell) + 1), ny = Math.max(1, Math.ceil((maxY - minY) / cell) + 1);
  if (nx * ny > 40_000_000) throw new Error("Area too large for a 1 m grid — increase the cell size.");
  const ci = (x: number) => Math.min(nx - 1, Math.floor((x - minX) / cell)), cj = (y: number) => Math.min(ny - 1, Math.floor((y - minY) / cell));

  // 1. Minimum-elevation grid + progressive morphological filter.
  onProgress?.(0.05, "Ground filter");
  let s = new Float64Array(nx * ny).fill(NaN);
  for (let i = 0; i < count; i++) { const k = cj(pos[i * 3 + 1]) * nx + ci(pos[i * 3]); const z = pos[i * 3 + 2]; if (Number.isNaN(s[k]) || z < s[k]) s[k] = z; }
  const measured = s.map((v) => (Number.isNaN(v) ? 0 : 1));
  const maxR = Math.max(1, Math.round(P.maxWindow_m / P.cell_m / 2));
  for (let r = 1; r <= maxR; r *= 2) {
    const opened = filt(filt(s, nx, ny, r, false), nx, ny, r, true);
    const dh = Math.min(3 * u, P.groundTol_m * u + P.slope * 2 * r * cell);
    for (let k = 0; k < s.length; k++) if (!Number.isNaN(s[k]) && s[k] - opened[k] > dh) s[k] = opened[k];
    onProgress?.(0.05 + 0.25 * (Math.log2(r) + 1) / (Math.log2(maxR) + 1), "Ground filter");
  }
  // Fill small holes (≤3 cells) by neighbour mean; bigger gaps stay empty.
  for (let pass = 0; pass < 3; pass++) {
    const n2 = s.slice();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!Number.isNaN(s[j * nx + i])) continue;
      let sum = 0, c = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const v = s[b * nx + a]; if (!Number.isNaN(v)) { sum += v; c++; } }
      if (c >= 3) n2[j * nx + i] = sum / c;
    }
    s = n2;
  }
  const dtm = (x: number, y: number) => {
    const fx = (x - minX) / cell - 0.5, fy = (y - minY) / cell - 0.5;
    const i0 = Math.max(0, Math.min(nx - 1, Math.floor(fx))), j0 = Math.max(0, Math.min(ny - 1, Math.floor(fy)));
    const i1 = Math.min(nx - 1, i0 + 1), j1 = Math.min(ny - 1, j0 + 1);
    const a = s[j0 * nx + i0], b = s[j0 * nx + i1], c = s[j1 * nx + i0], d = s[j1 * nx + i1];
    if ([a, b, c, d].some(Number.isNaN)) { const v = s[cj(y) * nx + ci(x)]; return v; }
    const tx = clamp(fx - i0), ty = clamp(fy - j0);
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };

  // 2. Height above ground.
  onProgress?.(0.35, "Height above ground");
  const hag = new Float32Array(count);
  const cls = new Uint8Array(count), conf = new Uint8Array(count);
  const tol = P.groundTol_m * u;
  let noTerrain = 0;
  for (let i = 0; i < count; i++) {
    const g = dtm(pos[i * 3], pos[i * 3 + 1]);
    if (Number.isNaN(g)) { hag[i] = NaN; noTerrain++; continue; }
    hag[i] = pos[i * 3 + 2] - g;
  }

  // 3. Neighbourhood moments of above-ground points on a 1 m voxel hash.
  onProgress?.(0.5, "Shape features");
  const vox = new Map<number, Float64Array>(); // n, sx, sy, sz, sxx, syy, szz, sxy, syz, sxz
  const vk = (a: number, b: number, c: number) => (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
  const vkey = new Int32Array(count * 3);
  for (let i = 0; i < count; i++) {
    if (!(hag[i] > tol)) continue;
    const a = Math.floor(pos[i * 3] / cell), b = Math.floor(pos[i * 3 + 1] / cell), c = Math.floor(pos[i * 3 + 2] / cell);
    vkey[i * 3] = a; vkey[i * 3 + 1] = b; vkey[i * 3 + 2] = c;
    const k = vk(a, b, c); let m = vox.get(k); if (!m) { m = new Float64Array(10); vox.set(k, m); }
    const x = pos[i * 3] - a * cell, y = pos[i * 3 + 1] - b * cell, z = pos[i * 3 + 2] - c * cell;
    m[0]++; m[1] += x; m[2] += y; m[3] += z; m[4] += x * x; m[5] += y * y; m[6] += z * z; m[7] += x * y; m[8] += y * z; m[9] += x * z;
  }
  const feat = new Map<number, [number, number, number, number, number]>(); // planarity, scattering, linearity, |nz|, n
  const featFor = (a: number, b: number, c: number) => {
    const key = vk(a, b, c); const hit = feat.get(key); if (hit) return hit;
    let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, szz = 0, sxy = 0, syz = 0, sxz = 0;
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) for (let dc = -1; dc <= 1; dc++) {
      const m = vox.get(vk(a + da, b + db, c + dc)); if (!m) continue;
      // shift each voxel's local moments into the centre voxel frame
      const ox = da * cell, oy = db * cell, oz = dc * cell, mn = m[0];
      const X = m[1] + ox * mn, Y = m[2] + oy * mn, Z = m[3] + oz * mn;
      n += mn; sx += X; sy += Y; sz += Z;
      sxx += m[4] + 2 * ox * m[1] + ox * ox * mn; syy += m[5] + 2 * oy * m[2] + oy * oy * mn; szz += m[6] + 2 * oz * m[3] + oz * oz * mn;
      sxy += m[7] + ox * m[2] + oy * m[1] + ox * oy * mn; syz += m[8] + oy * m[3] + oz * m[2] + oy * oz * mn; sxz += m[9] + ox * m[3] + oz * m[1] + ox * oz * mn;
    }
    let r: [number, number, number, number, number];
    if (n < 5) r = [0, 0, 0, 0, n];
    else {
      const mx = sx / n, my = sy / n, mz = sz / n;
      const [l1, l2, l3, nz] = eig3(sxx / n - mx * mx, syy / n - my * my, szz / n - mz * mz, sxy / n - mx * my, syz / n - my * mz, sxz / n - mx * mz);
      r = l1 <= 0 ? [0, 0, 0, 0, n] : [(l2 - l3) / l1, l3 / l1, (l1 - l2) / l1, nz, n];
    }
    feat.set(key, r); return r;
  };

  // 4. Decide per point.
  onProgress?.(0.65, "Classifying");
  const minB = P.minBuildingHeight_m * u;
  const counts: Record<number, number> = {};
  let review = 0, linear = 0, csum = 0;
  for (let i = 0; i < count; i++) {
    const h = hag[i];
    let code = 1, c = 0;
    if (Number.isNaN(h)) { code = 1; c = 0; }
    else if (h <= tol) { code = 2; c = clamp(1 - 0.5 * Math.max(0, h) / tol - (h < -tol ? 0.5 : 0)) * (measured[cj(pos[i * 3 + 1]) * nx + ci(pos[i * 3])] ? 1 : 0.6); }
    else {
      const [pl, sc, li, nz, n] = featFor(vkey[i * 3], vkey[i * 3 + 1], vkey[i * 3 + 2]);
      const vegCode = h < 2 * u ? 3 : h < 5 * u ? 4 : 5;
      if (n < 5) { code = vegCode; c = 0.3; }
      else if (li > 0.8) { code = 1; c = 0.35; linear++; } // linear: possible wire, pole or edge — not decided here
      else {
        const scN = clamp(sc / 0.12);
        const bScore = clamp((pl - 0.4) / 0.5) * (1 - scN) * (nz > 0.85 || nz < 0.2 ? 1 : 0.7);
        const vScore = scN;
        if (bScore > vScore && h >= minB) { code = 6; c = clamp(0.35 + (bScore - vScore)); }
        else if (bScore > vScore) { code = 1; c = 0.4; } // low planar object (car, fence, wall base)
        else { code = vegCode; c = clamp(0.35 + (vScore - bScore)); }
      }
    }
    cls[i] = code; conf[i] = Math.round(c * 255);
    counts[code] = (counts[code] ?? 0) + 1; csum += c;
    if (c < P.reviewBelow) review++;
    if (i % 500_000 === 0) onProgress?.(0.65 + 0.35 * (i / count), "Classifying");
  }
  onProgress?.(1, "Done");
  return { cls, conf, counts, review, noTerrain, linear, meanConf: count ? csum / count : 0 };
}
