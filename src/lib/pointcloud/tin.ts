import Delaunator from "delaunator";

/** Absolute Float64 source coordinates; indices contain accepted triangles only. */
export interface TinSurface {
  xyz: Float64Array;
  triangles: Uint32Array;
  index: Record<string, number[]>;
  minX: number; minY: number; cell: number;
  area: number; rejected: number;
}

export function barycentricElevation(a: number[], b: number[], c: number[], x: number, y: number): number | null {
  const [ax = NaN, ay = NaN, az = NaN] = a;
  const [bx = NaN, by = NaN, bz = NaN] = b;
  const [cx = NaN, cy = NaN, cz = NaN] = c;
  const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(det) < 1e-12) return null;
  const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
  const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
  const w = 1 - u - v;
  return u >= -1e-9 && v >= -1e-9 && w >= -1e-9 ? u * az + v * bz + w * cz : null;
}

export function buildTin(xs: Float64Array, ys: Float64Array, zs: Float64Array, maxEdge: number): TinSurface {
  if (!Number.isFinite(maxEdge) || maxEdge <= 0) throw new Error("Maximum TIN edge must be positive.");
  const unique = new Map<string, [number, number, number]>();
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i], z = zs[i];
    if (x == null || y == null || z == null || ![x, y, z].every(Number.isFinite) || z === -9999 || z === -32768) continue;
    const key = `${x},${y}`;
    const old = unique.get(key);
    if (!old || z < old[2]) unique.set(key, [x, y, z]);
  }
  const count = unique.size;
  const xyz = new Float64Array(count * 3);
  const coords = new Float64Array(count * 2);
  let minX = Infinity, minY = Infinity;
  let pIdx = 0;
  for (const p of unique.values()) {
    xyz[pIdx * 3] = p[0]; xyz[pIdx * 3 + 1] = p[1]; xyz[pIdx * 3 + 2] = p[2];
    coords[pIdx * 2] = p[0]; coords[pIdx * 2 + 1] = p[1];
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    pIdx++;
  }
  unique.clear();
  const mesh = new Delaunator(coords);
  const triangles: number[] = []; const index: Record<string, number[]> = {};
  let rejected = 0, area = 0;
  for (let k = 0; k < mesh.triangles.length; k += 3) {
    const ia = mesh.triangles[k], ib = mesh.triangles[k + 1], ic = mesh.triangles[k + 2];
    if (ia == null || ib == null || ic == null) continue;
    const ax = xyz[ia * 3]!, ay = xyz[ia * 3 + 1]!;
    const bx = xyz[ib * 3]!, by = xyz[ib * 3 + 1]!;
    const cx = xyz[ic * 3]!, cy = xyz[ic * 3 + 1]!;
    if (Math.max(Math.hypot(ax - bx, ay - by), Math.hypot(ax - cx, ay - cy), Math.hypot(cx - bx, cy - by)) > maxEdge) { rejected++; continue; }
    const offset = triangles.length;
    triangles.push(ia, ib, ic);
    area += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
    const x0 = Math.floor((Math.min(ax, bx, cx) - minX) / maxEdge), x1 = Math.floor((Math.max(ax, bx, cx) - minX) / maxEdge);
    const y0 = Math.floor((Math.min(ay, by, cy) - minY) / maxEdge), y1 = Math.floor((Math.max(ay, by, cy) - minY) / maxEdge);
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) (index[`${i},${j}`] ??= []).push(offset);
  }
  return { xyz, triangles: Uint32Array.from(triangles), index, minX, minY, cell: maxEdge, area, rejected };
}

export function tinElevation(tin: TinSurface, x: number, y: number): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const key = `${Math.floor((x - tin.minX) / tin.cell)},${Math.floor((y - tin.minY) / tin.cell)}`;
  for (const k of tin.index[key] ?? []) {
    const ids = [tin.triangles[k], tin.triangles[k + 1], tin.triangles[k + 2]];
    if (ids.some(id => id == null)) continue;
    const p = ids.map(id => Array.from(tin.xyz.slice((id ?? 0) * 3, (id ?? 0) * 3 + 3)));
    const z = barycentricElevation(p[0] ?? [], p[1] ?? [], p[2] ?? [], x, y);
    if (z != null && Number.isFinite(z)) return z;
  }
  return null;
}

/** Exact triangle-edge intersections supplement regular span samples. */
export function tinSpanFractions(tin: TinSurface | undefined, a: { X: number; Y: number }, b: { X: number; Y: number }, spacing: number): number[] {
  if (!(spacing > 0)) throw new Error("Sample spacing must be positive.");
  const n = Math.max(1, Math.ceil(Math.hypot(b.X - a.X, b.Y - a.Y) / spacing));
  if (n > 100000) throw new Error("Span exceeds terrain sampling limit.");
  const ts = new Set(Array.from({ length: n + 1 }, (_, i) => i / n));
  if (!tin) return [...ts];
  const dx = b.X - a.X, dy = b.Y - a.Y;
  const candidates = new Set<number>();
  for (const t of ts) {
    const ix = Math.floor((a.X + dx * t - tin.minX) / tin.cell), iy = Math.floor((a.Y + dy * t - tin.minY) / tin.cell);
    for (const k of tin.index[`${ix},${iy}`] ?? []) candidates.add(k);
  }
  for (const k of candidates) for (let edge = 0; edge < 3; edge++) {
    const ia = tin.triangles[k + edge], ib = tin.triangles[k + (edge + 1) % 3];
    if (ia == null || ib == null) continue;
    const x = tin.xyz[ia * 3] ?? NaN, y = tin.xyz[ia * 3 + 1] ?? NaN;
    const ex = (tin.xyz[ib * 3] ?? NaN) - x, ey = (tin.xyz[ib * 3 + 1] ?? NaN) - y;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-12) continue;
    const t = ((x - a.X) * ey - (y - a.Y) * ex) / det;
    const u = ((x - a.X) * dy - (y - a.Y) * dx) / det;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.add(t);
  }
  return [...ts].sort((x, y) => x - y);
}

export function tinContours(tin: TinSurface, interval: number): Float64Array {
  if (!(interval > 0)) return new Float64Array();
  const lines: number[] = [];
  for (let k = 0; k < tin.triangles.length; k += 3) {
    const p = [0, 1, 2].map(i => { const id = tin.triangles[k + i] ?? 0; return Array.from(tin.xyz.slice(id * 3, id * 3 + 3)); });
    const zs = p.map(q => q[2] ?? NaN);
    for (let z = Math.ceil(Math.min(...zs) / interval) * interval; z < Math.max(...zs); z += interval) {
      const hit: number[][] = [];
      for (let i = 0; i < 3; i++) {
        const a = p[i] ?? [], b = p[(i + 1) % 3] ?? [];
        const az = a[2] ?? NaN, bz = b[2] ?? NaN;
        if ((az <= z && bz > z) || (bz <= z && az > z)) {
          const t = (z - az) / (bz - az);
          hit.push([(a[0] ?? NaN) + t * ((b[0] ?? NaN) - (a[0] ?? NaN)), (a[1] ?? NaN) + t * ((b[1] ?? NaN) - (a[1] ?? NaN)), z]);
        }
      }
      if (hit.length === 2) lines.push(...(hit[0] ?? []), ...(hit[1] ?? []));
      if (lines.length > 1200000) throw new Error("Contour interval is too small for this surface.");
    }
  }
  return Float64Array.from(lines);
}