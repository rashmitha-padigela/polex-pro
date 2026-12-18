// Lossless reader/writer for the backup archive (.bak) produced by the line
// design program: a ZIP holding one stream of `TYPE='***PLSBACKUPFILE***'`
// records (header line, original path, "<bytes> <mode> <n>", timestamp, payload).
// Every record keeps its raw header bytes and payload so packing reproduces the
// original stream byte-for-byte.
import JSZip from "jszip";

export interface BakEntry {
  /** Original absolute path recorded in the archive. */
  path: string;
  name: string;
  ext: string;
  mode: string;
  timestamp: string;
  /** Raw bytes of the 4 header lines, including the final newline. */
  header: Uint8Array;
  payload: Uint8Array;
}
export interface BakArchive { innerName: string; entries: BakEntry[]; trailer: Uint8Array }

const MARK = "TYPE='***PLSBACKUPFILE***'";
const markBytes = new TextEncoder().encode(MARK);
export const latin1 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return s; };

function indexOf(buf: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= buf.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (buf[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
const nl = (buf: Uint8Array, from: number) => { const i = buf.indexOf(10, from); if (i < 0) throw new Error("Backup archive is truncated: record header incomplete."); return i; };

export function parseBakStream(buf: Uint8Array, innerName = "project.bak"): BakArchive {
  if (indexOf(buf, markBytes, 0) !== 0) throw new Error("Not a line-design backup archive: backup header not found.");
  const entries: BakEntry[] = [];
  let pos = 0;
  while (pos < buf.length && indexOf(buf.subarray(pos, pos + markBytes.length), markBytes, 0) === 0) {
    const a = nl(buf, pos), b = nl(buf, a + 1), c = nl(buf, b + 1), d = nl(buf, c + 1);
    const path = latin1(buf.subarray(a + 1, b)).replace(/\r$/, "").trim();
    const size = latin1(buf.subarray(b + 1, c)).trim().split(/\s+/);
    const n = Number(size[0]);
    if (!Number.isInteger(n) || n < 0 || d + 1 + n > buf.length) throw new Error(`Backup record "${path}" has an invalid length.`);
    const name = path.split(/[\\/]/).pop() ?? "";
    entries.push({ path, name, ext: name.includes(".") ? name.split(".").pop()!.toLowerCase() : "", mode: size[1] ?? "", timestamp: latin1(buf.subarray(c + 1, d)).trim(),
      header: buf.slice(pos, d + 1), payload: buf.slice(d + 1, d + 1 + n) });
    pos = d + 1 + n;
  }
  if (!entries.length) throw new Error("Backup archive contains no records.");
  return { innerName, entries, trailer: buf.slice(pos) };
}

export function packBakStream(a: BakArchive): Uint8Array {
  const total = a.entries.reduce((s, e) => s + e.header.length + e.payload.length, 0) + a.trailer.length;
  const out = new Uint8Array(total); let o = 0;
  for (const e of a.entries) { out.set(e.header, o); o += e.header.length; out.set(e.payload, o); o += e.payload.length; }
  out.set(a.trailer, o);
  return out;
}

export async function readBakFile(data: ArrayBuffer | Uint8Array): Promise<BakArchive> {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8[0] === 0x50 && u8[1] === 0x4b) {
    const zip = await JSZip.loadAsync(u8);
    const f = Object.values(zip.files).find((x) => !x.dir);
    if (!f) throw new Error("Backup archive ZIP is empty.");
    return parseBakStream(await f.async("uint8array"), f.name);
  }
  return parseBakStream(u8);
}

export async function writeBakFile(a: BakArchive): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(a.innerName, packBakStream(a), { compression: "DEFLATE" });
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
