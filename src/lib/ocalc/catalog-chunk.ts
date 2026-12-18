// Client-safe chunker for MasterCatalog.pplc.
//
// The catalog is far too large to parse or hold in the frontend, so the
// browser only ever does cheap text scanning here: it slices the file at
// element boundaries and streams the slices to the server, which parses and
// indexes them into the database.
//
// Real catalogs are a single deeply nested <PPLCatalog> tree, so slicing at
// top level alone would produce one 40 MB chunk. The scanner therefore
// descends into oversized elements: the element's own <ATTRIBUTES> block is
// emitted as a standalone stub (so the item itself is still indexed) and its
// children are chunked recursively.

export interface CatalogChunk {
  /** Well-formed XML fragment: a sequence of complete elements. */
  xml: string;
  /** Number of elements in this chunk. */
  elementCount: number;
  index: number;
}

export interface ChunkOptions {
  /** Target chunk size in characters. Default ~1.5 MB. */
  targetChars?: number;
}

interface Range {
  /** Index of the element's `<`. */
  start: number;
  /** Index just past the element's final `>`. */
  end: number;
  /** Index just past the open tag's `>`. */
  innerStart: number;
  /** Index of the closing tag's `<` (=== end for self-closing). */
  innerEnd: number;
  name: string;
  selfClosing: boolean;
}

export function chunkCatalogXml(text: string, opts: ChunkOptions = {}): { rootTag: string; chunks: CatalogChunk[] } {
  const target = opts.targetChars ?? 1_500_000;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const root = findRootElement(src);
  if (!root) throw new Error("MasterCatalog: no root element found");

  const chunks: CatalogChunk[] = [];
  let buffer = "";
  let bufferCount = 0;

  const flush = () => {
    if (!buffer.trim()) {
      buffer = "";
      bufferCount = 0;
      return;
    }
    chunks.push({ xml: buffer, elementCount: bufferCount, index: chunks.length });
    buffer = "";
    bufferCount = 0;
  };

  const push = (xml: string) => {
    buffer += xml;
    bufferCount++;
    if (buffer.length >= target) flush();
  };

  const emit = (range: Range) => {
    const size = range.end - range.start;
    if (size <= target || range.selfClosing) {
      push(src.slice(range.start, range.end));
      return;
    }
    // Too large: keep this element's own attributes as a stub, recurse into children.
    const children = scanElements(src, range.innerStart, range.innerEnd);
    const attrs = children.find((c) => c.name === "ATTRIBUTES");
    const openTag = src.slice(range.start, range.innerStart);
    if (attrs) push(`${openTag}${src.slice(attrs.start, attrs.end)}</${range.name}>`);
    for (const child of children) {
      if (child === attrs) continue;
      if (child.name === "PPLChildElements") {
        for (const grand of scanElements(src, child.innerStart, child.innerEnd)) emit(grand);
      } else {
        emit(child);
      }
    }
  };

  if (!root.selfClosing) {
    for (const child of scanElements(src, root.innerStart, root.innerEnd)) emit(child);
  }
  flush();

  return { rootTag: root.name, chunks };
}

/** List the element ranges directly inside [from, to). */
function scanElements(src: string, from: number, to: number): Range[] {
  const out: Range[] = [];
  let i = from;
  let depth = 0;
  let current: { start: number; innerStart: number; name: string } | null = null;

  while (i < to) {
    const lt = src.indexOf("<", i);
    if (lt === -1 || lt >= to) break;
    if (src.startsWith("<!--", lt)) {
      const e = src.indexOf("-->", lt);
      i = e === -1 ? to : e + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const e = src.indexOf("]]>", lt);
      i = e === -1 ? to : e + 3;
      continue;
    }
    if (src.startsWith("<?", lt) || src.startsWith("<!", lt)) {
      const e = src.indexOf(">", lt);
      i = e === -1 ? to : e + 1;
      continue;
    }
    const gt = findTagEnd(src, lt);
    if (gt === -1 || gt >= to) break;
    const raw = src.slice(lt + 1, gt);

    if (raw.startsWith("/")) {
      depth--;
      if (depth === 0 && current) {
        out.push({
          start: current.start,
          end: gt + 1,
          innerStart: current.innerStart,
          innerEnd: lt,
          name: current.name,
          selfClosing: false,
        });
        current = null;
      }
    } else if (raw.trimEnd().endsWith("/")) {
      if (depth === 0) {
        const name = /^\s*([^\s/>]+)/.exec(raw)?.[1] ?? "";
        out.push({ start: lt, end: gt + 1, innerStart: gt + 1, innerEnd: gt + 1, name, selfClosing: true });
      }
    } else {
      if (depth === 0) {
        current = { start: lt, innerStart: gt + 1, name: /^\s*([^\s/>]+)/.exec(raw)?.[1] ?? "" };
      }
      depth++;
    }
    i = gt + 1;
  }
  return out;
}

function findRootElement(src: string): Range | null {
  const ranges = scanElements(src, 0, src.length);
  return ranges[0] ?? null;
}

function findTagEnd(src: string, from: number): number {
  let quote: string | null = null;
  for (let i = from + 1; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}
