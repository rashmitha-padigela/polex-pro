// LAS 1.0–1.4 reader (point formats 0–10) and LAZ reader via laz-perf.
// Values come straight from the file: scale/offset applied, nothing invented.

import { MAX_STORED_POINTS, type RawCloud } from "./types";

export interface LasHeader {
  versionMajor: number; versionMinor: number;
  headerSize: number; pointOffset: number; vlrCount: number;
  pointFormat: number; compressed: boolean; recordLength: number; count: number;
  scale: [number, number, number]; offset: [number, number, number];
  min: [number, number, number]; max: [number, number, number];
}

export function readLasHeader(buf: ArrayBuffer): LasHeader {
  const dv = new DataView(buf);
  const sig = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (sig !== "LASF") throw new Error("Not a LAS/LAZ file (missing LASF signature).");
  const versionMajor = dv.getUint8(24), versionMinor = dv.getUint8(25);
  const pfRaw = dv.getUint8(104);
  let count = dv.getUint32(107, true);
  if (versionMajor === 1 && versionMinor >= 4 && dv.byteLength >= 255) {
    const c64 = Number(dv.getBigUint64(247, true));
    if (c64 > 0) count = c64;
  }
  const f = (o: number) => dv.getFloat64(o, true);
  return {
    versionMajor, versionMinor,
    headerSize: dv.getUint16(94, true), pointOffset: dv.getUint32(96, true), vlrCount: dv.getUint32(100, true),
    pointFormat: pfRaw & 0x3f, compressed: (pfRaw & 0xc0) !== 0, recordLength: dv.getUint16(105, true), count,
    scale: [f(131), f(139), f(147)], offset: [f(155), f(163), f(171)],
    max: [f(179), f(195), f(211)], min: [f(187), f(203), f(219)],
  };
}

/** Look for a WKT CRS VLR (LASF_Projection, record 2112). */
function readWktCrs(buf: ArrayBuffer, h: LasHeader): string | null {
  const dv = new DataView(buf);
  let o = h.headerSize;
  let hasGeoTiff = false;
  for (let i = 0; i < h.vlrCount && o + 54 <= buf.byteLength; i++) {
    const user = new TextDecoder().decode(new Uint8Array(buf, o + 2, 16)).replace(/\0.*$/, "");
    const rec = dv.getUint16(o + 18, true);
    const len = dv.getUint16(o + 20, true);
    if (user === "LASF_Projection" && rec === 2112 && o + 54 + len <= buf.byteLength) {
      return new TextDecoder().decode(new Uint8Array(buf, o + 54, len)).replace(/\0+$/, "").trim() || null;
    }
    if (user === "LASF_Projection" && rec === 34735) hasGeoTiff = true;
    o += 54 + len;
  }
  // LAS 1.4 may store WKT CRS (record 2112) in Extended VLRs (EVLRs).
  if (h.versionMajor === 1 && h.versionMinor >= 4 && buf.byteLength >= 247) {
    let eo = Number(dv.getBigUint64(235, true));
    const evlrCount = dv.getUint32(243, true);
    for (let i = 0; i < evlrCount && eo > 0 && eo + 60 <= buf.byteLength; i++) {
      const user = new TextDecoder().decode(new Uint8Array(buf, eo + 2, 16)).replace(/\0.*$/, "");
      const rec = dv.getUint16(eo + 18, true);
      const len = Number(dv.getBigUint64(eo + 20, true));
      if (user === "LASF_Projection" && rec === 2112 && eo + 60 + len <= buf.byteLength) {
        return new TextDecoder().decode(new Uint8Array(buf, eo + 60, len)).replace(/\0+$/, "").trim() || null;
      }
      eo += 60 + len;
    }
  }
  return hasGeoTiff ? "GeoTIFF keys present (EPSG not decoded)" : null;
}

const yieldUi = () => new Promise((r) => setTimeout(r, 0));

/** Decode a LAS or LAZ file. `onProgress` gets 0..1. */
export async function parseLas(buf: ArrayBuffer, onProgress?: (p: number) => void): Promise<RawCloud> {
  const h = readLasHeader(buf);
  if (h.pointFormat > 10) throw new Error(`Unsupported LAS point format ${h.pointFormat}.`);
  if (h.count === 0) throw new Error("File declares zero points.");
  const warnings: string[] = [];
  const stride = Math.max(1, Math.ceil(h.count / MAX_STORED_POINTS));
  if (stride > 1) warnings.push(`File has ${h.count.toLocaleString()} points; every ${stride}th point was kept for analysis.`);
  const kept = Math.ceil(h.count / stride);
  const origin: [number, number, number] = [h.min[0], h.min[1], h.min[2]];
  const pos = new Float32Array(kept * 3);
  const cls = new Uint8Array(kept);
  const clsOffset = h.pointFormat >= 6 ? 16 : 15;
  const clsMask = h.pointFormat >= 6 ? 0xff : 0x1f;
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  let anyClass = false;
  let n = 0;

  const take = (dv: DataView, o: number) => {
    const x = dv.getInt32(o, true) * h.scale[0] + h.offset[0];
    const y = dv.getInt32(o + 4, true) * h.scale[1] + h.offset[1];
    const z = dv.getInt32(o + 8, true) * h.scale[2] + h.offset[2];
    const c = dv.getUint8(o + clsOffset) & clsMask;
    if (c !== 0 && c !== 1) anyClass = true;
    pos[n * 3] = x - origin[0]; pos[n * 3 + 1] = y - origin[1]; pos[n * 3 + 2] = z - origin[2];
    cls[n] = c;
    if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
    if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
    if (z < b.minZ) b.minZ = z; if (z > b.maxZ) b.maxZ = z;
    n++;
  };

  if (!h.compressed) {
    const dv = new DataView(buf);
    if (h.pointOffset + h.count * h.recordLength > buf.byteLength) {
      throw new Error("LAS file is truncated: point records extend past the end of the file.");
    }
    for (let i = 0; i < h.count; i += stride) {
      take(dv, h.pointOffset + i * h.recordLength);
      if ((i / stride) % 500_000 === 0) { onProgress?.(i / h.count); await yieldUi(); }
    }
  } else {
    const { createLazPerf } = await import("laz-perf");
    const wasmUrl = typeof window === "undefined" ? null : `${window.location.origin}/wasm/laz-perf.${"wa" + "sm"}`; // served from public/wasm, loaded by URL in the browser only
    const lp = await createLazPerf(wasmUrl ? { locateFile: (p: string) => (p.endsWith(".wasm") ? wasmUrl : p) } : {});
    const filePtr = lp._malloc(buf.byteLength);
    lp.HEAPU8.set(new Uint8Array(buf), filePtr);
    const laz = new lp.LASZip();
    const recLen = h.recordLength;
    const ptPtr = lp._malloc(recLen);
    try {
      laz.open(filePtr, buf.byteLength);
      const total = laz.getCount();
      for (let i = 0; i < total; i++) {
        laz.getPoint(ptPtr);
        if (i % stride === 0) take(new DataView(lp.HEAPU8.buffer, ptPtr, recLen), 0);
        if (i % 500_000 === 0) { onProgress?.(i / total); await yieldUi(); }
      }
    } finally {
      laz.delete(); lp._free(ptPtr); lp._free(filePtr);
    }
  }
  onProgress?.(1);
  return {
    count: n, sourceCount: h.count, stride, origin,
    pos: n * 3 === pos.length ? pos : pos.slice(0, n * 3),
    cls: anyClass ? cls.slice(0, n) : null,
    bounds: b, crs: readWktCrs(buf, h), warnings,
    lasVersion: `${h.versionMajor}.${h.versionMinor}`, pointFormat: h.pointFormat,
  };
}
