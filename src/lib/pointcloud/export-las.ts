// Writes loaded points to LAS 1.4, point format 6, keeping the original
// coordinates (scale 0.001 from the dataset origin) and classification codes.
// Only fields the app holds are written: X/Y/Z and classification.

import type { Dataset } from "./store";

const HEADER = 375, REC = 30;
const isWkt = (s: string | null) => !!s && /^(PROJCS|GEOGCS|COMPD_CS|PROJCRS|GEOGCRS|COMPOUNDCRS)\[/i.test(s.trim());

export function writeLas(d: Dataset): Blob {
  const wkt = isWkt(d.crs) ? new TextEncoder().encode(d.crs!.trim() + "\0") : null;
  const vlrLen = wkt ? 54 + wkt.length : 0;
  const ptOff = HEADER + vlrLen;
  const buf = new ArrayBuffer(ptOff + d.count * REC);
  const dv = new DataView(buf); const u8 = new Uint8Array(buf);
  const str = (o: number, s: string, n: number) => { for (let i = 0; i < Math.min(s.length, n); i++) u8[o + i] = s.charCodeAt(i); };
  const now = new Date();
  str(0, "LASF", 4);
  dv.setUint16(6, 16, true); // WKT CRS flag (required for format 6)
  u8[24] = 1; u8[25] = 4;
  str(26, "OTHER", 32); str(58, "Poleshight AI", 32);
  const doy = Math.floor((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 0)) / 86400000);
  dv.setUint16(90, doy, true); dv.setUint16(92, now.getUTCFullYear(), true);
  dv.setUint16(94, HEADER, true); dv.setUint32(96, ptOff, true); dv.setUint32(100, wkt ? 1 : 0, true);
  u8[104] = 6; dv.setUint16(105, REC, true);
  const s = 0.001;
  [s, s, s].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  d.origin.forEach((v, i) => dv.setFloat64(155 + i * 8, v, true));
  const b = d.bounds;
  dv.setFloat64(179, b.maxX, true); dv.setFloat64(187, b.minX, true);
  dv.setFloat64(195, b.maxY, true); dv.setFloat64(203, b.minY, true);
  dv.setFloat64(211, b.maxZ, true); dv.setFloat64(219, b.minZ, true);
  dv.setBigUint64(247, BigInt(d.count), true);
  dv.setBigUint64(255, BigInt(d.count), true); // all points written as single returns
  if (wkt) {
    str(HEADER + 2, "LASF_Projection", 16);
    dv.setUint16(HEADER + 18, 2112, true); dv.setUint16(HEADER + 20, wkt.length, true);
    str(HEADER + 22, "OGC WKT", 32); u8.set(wkt, HEADER + 54);
  }
  for (let i = 0; i < d.count; i++) {
    const o = ptOff + i * REC;
    dv.setInt32(o, Math.round(d.pos[i * 3] / s), true);
    dv.setInt32(o + 4, Math.round(d.pos[i * 3 + 1] / s), true);
    dv.setInt32(o + 8, Math.round(d.pos[i * 3 + 2] / s), true);
    u8[o + 14] = 0x11;
    u8[o + 16] = d.cls ? d.cls[i] : 1;
  }
  return new Blob([buf], { type: "application/octet-stream" });
}

export function writeCsv(d: Dataset): Blob {
  const parts: string[] = ["x,y,z,classification\n"];
  let chunk = "";
  for (let i = 0; i < d.count; i++) {
    chunk += `${(d.origin[0] + d.pos[i * 3]).toFixed(3)},${(d.origin[1] + d.pos[i * 3 + 1]).toFixed(3)},${(d.origin[2] + d.pos[i * 3 + 2]).toFixed(3)},${d.cls ? d.cls[i] : ""}\n`;
    if (chunk.length > 1_000_000) { parts.push(chunk); chunk = ""; }
  }
  parts.push(chunk);
  return new Blob(parts, { type: "text/csv" });
}

export function downloadBlob(b: Blob, name: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
