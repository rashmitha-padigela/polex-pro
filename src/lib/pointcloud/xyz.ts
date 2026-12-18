// Plain-text point reader: XYZ / TXT / CSV with configurable columns.

import { MAX_STORED_POINTS, type RawCloud } from "./types";

export interface ColumnMap { x: number; y: number; z: number; cls: number | null }

export function detectColumns(firstLine: string): { map: ColumnMap; hasHeader: boolean; delimiter: RegExp } {
  const delimiter = firstLine.includes(",") ? /,/ : firstLine.includes(";") ? /;/ : /[\s\t]+/;
  const cells = firstLine.trim().split(delimiter).map((c) => c.trim().toLowerCase());
  const hasHeader = cells.some((c) => c !== "" && !Number.isFinite(Number(c)));
  if (!hasHeader) return { map: { x: 0, y: 1, z: 2, cls: null }, hasHeader, delimiter };
  const find = (names: string[]) => cells.findIndex((c) => names.includes(c.replace(/["']/g, "")));
  return {
    hasHeader, delimiter,
    map: {
      x: find(["x", "easting", "e", "lon", "longitude"]),
      y: find(["y", "northing", "n", "lat", "latitude"]),
      z: find(["z", "elevation", "elev", "height", "h"]),
      cls: (() => { const i = find(["class", "classification", "cls", "c"]); return i >= 0 ? i : null; })(),
    },
  };
}

export async function parseXyz(text: string, map?: ColumnMap, onProgress?: (p: number) => void): Promise<RawCloud> {
  const lines = text.split(/\r?\n/);
  const first = lines.find((l) => l.trim() !== "") ?? "";
  const det = detectColumns(first);
  const m = map ?? det.map;
  if (m.x < 0 || m.y < 0 || m.z < 0) throw new Error("Could not find X, Y and Z columns. Set the column numbers and try again.");
  const start = det.hasHeader ? lines.indexOf(first) + 1 : 0;
  const total = lines.length - start;
  const stride = Math.max(1, Math.ceil(total / MAX_STORED_POINTS));
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], cs: number[] = [];
  let bad = 0, anyClass = false;
  for (let i = start; i < lines.length; i += stride) {
    const l = lines[i].trim();
    if (!l || l.startsWith("#") || l.startsWith("//")) continue;
    const c = l.split(det.delimiter);
    const x = Number(c[m.x]), y = Number(c[m.y]), z = Number(c[m.z]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) { bad++; continue; }
    xs.push(x); ys.push(y); zs.push(z);
    if (m.cls != null) { const k = Number(c[m.cls]); const v = Number.isFinite(k) ? k & 0xff : 0; if (v > 1) anyClass = true; cs.push(v); }
    if (xs.length % 400_000 === 0) { onProgress?.((i - start) / total); await new Promise((r) => setTimeout(r, 0)); }
  }
  if (xs.length === 0) throw new Error("No valid X/Y/Z rows found.");
  const n = xs.length;
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < n; i++) {
    b.minX = Math.min(b.minX, xs[i]); b.maxX = Math.max(b.maxX, xs[i]);
    b.minY = Math.min(b.minY, ys[i]); b.maxY = Math.max(b.maxY, ys[i]);
    b.minZ = Math.min(b.minZ, zs[i]); b.maxZ = Math.max(b.maxZ, zs[i]);
  }
  const origin: [number, number, number] = [b.minX, b.minY, b.minZ];
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = xs[i] - origin[0]; pos[i * 3 + 1] = ys[i] - origin[1]; pos[i * 3 + 2] = zs[i] - origin[2]; }
  const warnings: string[] = [];
  if (bad) warnings.push(`${bad.toLocaleString()} rows skipped (non-numeric X/Y/Z).`);
  if (stride > 1) warnings.push(`Every ${stride}th row was kept for analysis.`);
  onProgress?.(1);
  return {
    count: n, sourceCount: total, stride, origin, pos,
    cls: m.cls != null && anyClass ? Uint8Array.from(cs) : null,
    bounds: b, crs: null, warnings,
  };
}
