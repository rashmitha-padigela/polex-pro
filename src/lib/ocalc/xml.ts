// Minimal, dependency-free, isomorphic XML reader/writer used by the OCalc
// compatibility layer. It is deliberately lossless: attribute order, text
// content, comments and the XML declaration all survive a parse → serialize
// round trip. We cannot use DOMParser because the same code must run in
// Node (vitest, server functions) and in the browser.

export interface XmlElement {
  type: "element";
  name: string;
  /** Attribute order is preserved. */
  attrs: Array<{ name: string; value: string }>;
  children: XmlNode[];
  selfClosing: boolean;
}

export interface XmlText {
  type: "text";
  text: string;
}

export interface XmlComment {
  type: "comment";
  text: string;
}

export type XmlNode = XmlElement | XmlText | XmlComment;

export interface XmlDocument {
  /** Raw `<?xml ... ?>` declaration, without the angle brackets. */
  declaration?: string;
  /** True when the source began with a UTF-8 BOM. */
  bom: boolean;
  root: XmlElement;
}

export function isElement(n: XmlNode): n is XmlElement {
  return n.type === "element";
}

export class XmlParseError extends Error {}

export function parseXml(source: string): XmlDocument {
  let src = source;
  const bom = src.charCodeAt(0) === 0xfeff;
  if (bom) src = src.slice(1);

  let i = 0;
  let declaration: string | undefined;

  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;

  const push = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
  };

  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      const rest = src.slice(i);
      if (rest.trim() && stack.length) push({ type: "text", text: decodeEntities(rest) });
      break;
    }
    if (lt > i) {
      const text = src.slice(i, lt);
      if (stack.length) push({ type: "text", text: decodeEntities(text) });
    }

    if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt);
      if (end === -1) throw new XmlParseError("Unterminated processing instruction");
      const content = src.slice(lt + 2, end);
      if (!declaration && content.toLowerCase().startsWith("xml")) declaration = content;
      i = end + 2;
      continue;
    }
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt);
      if (end === -1) throw new XmlParseError("Unterminated comment");
      if (stack.length) push({ type: "comment", text: src.slice(lt + 4, end) });
      i = end + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt);
      if (end === -1) throw new XmlParseError("Unterminated CDATA");
      if (stack.length) push({ type: "text", text: src.slice(lt + 9, end) });
      i = end + 3;
      continue;
    }
    if (src.startsWith("<!", lt)) {
      const end = src.indexOf(">", lt);
      if (end === -1) throw new XmlParseError("Unterminated declaration");
      i = end + 1;
      continue;
    }

    if (src.startsWith("</", lt)) {
      const end = src.indexOf(">", lt);
      if (end === -1) throw new XmlParseError("Unterminated closing tag");
      const name = src.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open) throw new XmlParseError(`Unexpected closing tag </${name}>`);
      if (open.name !== name) throw new XmlParseError(`Mismatched tag: <${open.name}> closed by </${name}>`);
      i = end + 1;
      continue;
    }

    // Opening tag
    const end = findTagEnd(src, lt);
    if (end === -1) throw new XmlParseError("Unterminated tag");
    const rawTag = src.slice(lt + 1, end);
    const selfClosing = rawTag.trimEnd().endsWith("/");
    const body = selfClosing ? rawTag.trimEnd().slice(0, -1) : rawTag;
    const { name, attrs } = parseTagBody(body);
    const el: XmlElement = { type: "element", name, attrs, children: [], selfClosing };
    if (stack.length === 0) {
      if (root) throw new XmlParseError("Multiple root elements");
      root = el;
    } else {
      push(el);
    }
    if (!selfClosing) stack.push(el);
    i = end + 1;
  }

  if (!root) throw new XmlParseError("No root element found");
  if (stack.length) throw new XmlParseError(`Unclosed element <${stack[stack.length - 1]!.name}>`);
  return { declaration, bom, root };
}

function findTagEnd(src: string, from: number): number {
  let quote: string | null = null;
  for (let i = from + 1; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      return i;
    }
  }
  return -1;
}

function parseTagBody(body: string): { name: string; attrs: Array<{ name: string; value: string }> } {
  const m = /^\s*([^\s/>]+)/.exec(body);
  if (!m) throw new XmlParseError(`Malformed tag: <${body}>`);
  const name = m[1]!;
  const attrs: Array<{ name: string; value: string }> = [];
  const re = /([^\s=/]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  re.lastIndex = m[0].length;
  let a: RegExpExecArray | null;
  while ((a = re.exec(body)) !== null) {
    attrs.push({ name: a[1]!, value: decodeEntities(a[3] ?? a[4] ?? "") });
  }
  return { name, attrs };
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (_all, ent: string) => {
    switch (ent) {
      case "amp": return "&";
      case "lt": return "<";
      case "gt": return ">";
      case "quot": return '"';
      case "apos": return "'";
      default:
        if (ent.startsWith("#x") || ent.startsWith("#X")) return String.fromCodePoint(parseInt(ent.slice(2), 16));
        if (ent.startsWith("#")) return String.fromCodePoint(parseInt(ent.slice(1), 10));
        return `&${ent};`;
    }
  });
}

export function escapeXmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeXmlAttr(s: string): string {
  return escapeXmlText(s).replace(/"/g, "&quot;");
}

export interface SerializeOptions {
  /** Pretty print with two-space indentation (OCalc's own style). */
  indent?: boolean;
}

export function serializeXml(doc: XmlDocument, opts: SerializeOptions = {}): string {
  const indent = opts.indent !== false;
  const out: string[] = [];
  if (doc.bom) out.push("\ufeff");
  out.push(`<?${doc.declaration ?? 'xml version="1.0" encoding="utf-8"'}?>\n`);
  writeElement(doc.root, out, indent ? 0 : -1);
  return out.join("");
}

function writeElement(el: XmlElement, out: string[], depth: number): void {
  const pad = depth >= 0 ? "  ".repeat(depth) : "";
  const nl = depth >= 0 ? "\n" : "";
  const attrs = el.attrs.map((a) => ` ${a.name}="${escapeXmlAttr(a.value)}"`).join("");

  const elementChildren = el.children.filter(isElement);
  const textChildren = el.children.filter((c): c is XmlText => c.type === "text");
  const text = textChildren.map((t) => t.text).join("");

  if (elementChildren.length === 0) {
    if (text.trim() === "") {
      out.push(`${pad}<${el.name}${attrs} />${nl}`);
    } else {
      out.push(`${pad}<${el.name}${attrs}>${escapeXmlText(text.trim())}</${el.name}>${nl}`);
    }
    return;
  }
  out.push(`${pad}<${el.name}${attrs}>${nl}`);
  for (const child of el.children) {
    if (isElement(child)) writeElement(child, out, depth >= 0 ? depth + 1 : -1);
    else if (child.type === "comment") out.push(`${depth >= 0 ? "  ".repeat(depth + 1) : ""}<!--${child.text}-->${nl}`);
  }
  out.push(`${pad}</${el.name}>${nl}`);
}

/* ------------------------------------------------------------------ */
/* Convenience helpers                                                 */
/* ------------------------------------------------------------------ */

export function childElements(el: XmlElement, name?: string): XmlElement[] {
  const kids = el.children.filter(isElement);
  return name ? kids.filter((c) => c.name === name) : kids;
}

export function firstChild(el: XmlElement, name: string): XmlElement | undefined {
  return childElements(el, name)[0];
}

export function textOf(el: XmlElement): string {
  return el.children
    .filter((c): c is XmlText => c.type === "text")
    .map((t) => t.text)
    .join("")
    .trim();
}

export function setText(el: XmlElement, value: string): void {
  el.children = value === "" ? [] : [{ type: "text", text: value }];
  el.selfClosing = value === "";
}

export function cloneElement(el: XmlElement): XmlElement {
  return {
    type: "element",
    name: el.name,
    attrs: el.attrs.map((a) => ({ ...a })),
    selfClosing: el.selfClosing,
    children: el.children.map((c) => (isElement(c) ? cloneElement(c) : { ...c })),
  };
}

export function cloneDocument(doc: XmlDocument): XmlDocument {
  return { declaration: doc.declaration, bom: doc.bom, root: cloneElement(doc.root) };
}
