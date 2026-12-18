// .poleshight extension package format — original implementation for Poleshight AI.
// Package = ZIP container holding `manifest.json` + `files/<relative path>`.
// Users only ever see a single `.poleshight` file.

import JSZip from "jszip";
import { z } from "zod";

export const FORMAT_ID = "poleshight-extension";
export const FORMAT_VERSION = 1;
export const APP_NAME = "Poleshight AI";
export const APP_VERSION = "1.0.0";
export const FILE_EXT = ".poleshight";

export const PERMISSIONS = {
  "ui.panel": "Show its own panel inside Poleshight AI",
  "storage.local": "Store its own settings in this browser",
  "project.read": "Read basic information about the open project",
  "project.files": "Open and save Pole Project (.psi) files you choose, keep a copy inside this extension, and load it into the Pole Designer",
  network: "Connect to the internet (external servers)",
} as const;
export type Permission = keyof typeof PERMISSIONS;

export const ALLOWED_EXT: Record<string, "text" | "binary"> = {
  js: "text", css: "text", html: "text", json: "text", md: "text", txt: "text", svg: "text",
  png: "binary", jpg: "binary", jpeg: "binary", webp: "binary", gif: "binary",
};
const MAX_FILES = 200;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

export interface ExtFile {
  path: string;          // safe relative path, e.g. "scripts/main.js"
  kind: "text" | "binary";
  content: string;       // text, or base64 for binary
}

const semver = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

export const manifestSchema = z.object({
  format: z.literal(FORMAT_ID),
  formatVersion: z.number().int().positive(),
  app: z.literal(APP_NAME),
  extensionId: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/, "id must be 3-64 chars: a-z 0-9 . _ -"),
  name: z.string().min(1).max(80),
  version: z.string().regex(semver, "version must be semver (e.g. 1.0.0)"),
  description: z.string().max(2000).default(""),
  author: z.object({ name: z.string().max(120).default(""), email: z.string().max(200).optional(), url: z.string().max(300).optional() }).default({ name: "" }),
  license: z.string().max(120).default("UNLICENSED"),
  licenseText: z.string().max(50000).optional(),
  notice: z.string().max(20000).optional(),
  compatibility: z.object({ minAppVersion: z.string().default("1.0.0"), maxAppVersion: z.string().optional() }).default({ minAppVersion: "1.0.0" }),
  permissions: z.array(z.enum(Object.keys(PERMISSIONS) as [Permission, ...Permission[]])).default([]),
  entry: z.string().default("index.html"),
  icon: z.string().optional(),
  ui: z.object({ panelTitle: z.string().max(80).optional(), height: z.number().int().min(120).max(2000).default(420) }).default({ height: 420 }),
  settings: z.array(z.object({
    key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/),
    label: z.string().max(80),
    type: z.enum(["string", "number", "boolean"]),
    default: z.union([z.string(), z.number(), z.boolean()]),
    required: z.boolean().default(false),
  })).default([]),
  config: z.record(z.unknown()).default({}),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type Manifest = z.infer<typeof manifestSchema>;

export interface Extension {
  manifest: Manifest;
  files: ExtFile[];
  enabled: boolean;
  grantedPermissions: Permission[];
  settingsValues: Record<string, string | number | boolean>;
  installedAt: string;
}

// ---------- path safety ----------
export function safePath(p: string): string {
  if (typeof p !== "string" || !p) throw new Error("Empty file path");
  if (p.includes("\\") || p.includes("\0")) throw new Error(`Illegal characters in path: ${p}`);
  if (p.startsWith("/") || /^[a-zA-Z]:/.test(p)) throw new Error(`Absolute paths are not allowed: ${p}`);
  const parts = p.split("/");
  for (const s of parts) {
    if (s === "" || s === "." || s === "..") throw new Error(`Path traversal is not allowed: ${p}`);
    if (!/^[A-Za-z0-9._-]+$/.test(s)) throw new Error(`Invalid path segment "${s}" in ${p}`);
  }
  const ext = parts[parts.length - 1].split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED_EXT[ext]) throw new Error(`File type .${ext} is not allowed (${p})`);
  return p;
}
export const kindFor = (p: string) => ALLOWED_EXT[p.split(".").pop()!.toLowerCase()];

function cmpVer(a: string, b: string) {
  const pa = a.split(/[-+]/)[0].split(".").map(Number), pb = b.split(/[-+]/)[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

// ---------- migrations ----------
// formatVersion 0 (pre-release drafts) used `id`, `title`, flat `author` string.
export function migrateManifest(raw: any): { manifest: any; migrated: boolean } {
  if (!raw || typeof raw !== "object") throw new Error("manifest.json is not an object");
  let m = { ...raw }, migrated = false;
  if (m.format !== FORMAT_ID) throw new Error("Not a Poleshight AI extension (format mismatch)");
  const v = m.formatVersion ?? 0;
  if (typeof v !== "number") throw new Error("formatVersion must be a number");
  if (v > FORMAT_VERSION) throw new Error(`This extension uses format v${v}; this app supports up to v${FORMAT_VERSION}. Update Poleshight AI.`);
  if (v < 1) {
    m = { ...m, extensionId: m.extensionId ?? m.id, name: m.name ?? m.title, author: typeof m.author === "string" ? { name: m.author } : m.author, app: m.app ?? APP_NAME, formatVersion: 1 };
    delete m.id; delete m.title; migrated = true;
  }
  return { manifest: m, migrated };
}

export interface ValidationResult { ok: boolean; errors: string[]; warnings: string[] }

export function validateExtension(manifest: unknown, files: ExtFile[]): ValidationResult & { manifest?: Manifest } {
  const errors: string[] = [], warnings: string[] = [];
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success) {
    for (const i of parsed.error.issues) errors.push(`manifest.${i.path.join(".")}: ${i.message}`);
    return { ok: false, errors, warnings };
  }
  const m = parsed.data;
  if (cmpVer(APP_VERSION, m.compatibility.minAppVersion) < 0) errors.push(`Requires Poleshight AI ${m.compatibility.minAppVersion} or newer`);
  if (m.compatibility.maxAppVersion && cmpVer(APP_VERSION, m.compatibility.maxAppVersion) > 0) errors.push(`Only compatible up to Poleshight AI ${m.compatibility.maxAppVersion}`);
  if (files.length > MAX_FILES) errors.push(`Too many files (${files.length} > ${MAX_FILES})`);
  const seen = new Set<string>(); let total = 0;
  for (const f of files) {
    try { safePath(f.path); } catch (e) { errors.push((e as Error).message); continue; }
    if (seen.has(f.path.toLowerCase())) errors.push(`Duplicate file: ${f.path}`);
    seen.add(f.path.toLowerCase());
    if (f.kind !== kindFor(f.path)) errors.push(`Wrong content kind for ${f.path}`);
    const size = f.kind === "binary" ? Math.floor(f.content.length * 0.75) : new Blob([f.content]).size;
    if (size > MAX_FILE_BYTES) errors.push(`${f.path} exceeds 5 MB`);
    total += size;
  }
  if (total > MAX_TOTAL_BYTES) errors.push("Package exceeds 20 MB");
  if (!seen.has(m.entry.toLowerCase())) errors.push(`Entry file "${m.entry}" is missing`);
  if (m.icon && !seen.has(m.icon.toLowerCase())) warnings.push(`Icon "${m.icon}" not found`);
  if (!m.author.name) warnings.push("No author/creator recorded");
  if (!m.license || m.license === "UNLICENSED") warnings.push("No license recorded — others may not have permission to redistribute this extension");
  if (m.permissions.includes("network")) warnings.push("Requests internet access");
  return { ok: errors.length === 0, errors, warnings, manifest: m };
}

// ---------- pack / unpack ----------
export type Progress = (pct: number, msg: string) => void;

export async function packExtension(ext: Pick<Extension, "manifest" | "files">, onProgress?: Progress): Promise<Blob> {
  onProgress?.(5, "Validating");
  const v = validateExtension(ext.manifest, ext.files);
  if (!v.ok) throw new Error("Cannot export:\n" + v.errors.join("\n"));
  const zip = new JSZip();
  const manifest = { ...v.manifest!, updatedAt: new Date().toISOString() };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("mimetype", "application/x-poleshight-extension");
  ext.files.forEach((f, i) => {
    zip.file(`files/${f.path}`, f.content, { base64: f.kind === "binary" });
    onProgress?.(10 + Math.round((i / Math.max(1, ext.files.length)) * 40), `Adding ${f.path}`);
  });
  if (manifest.licenseText) zip.file("LICENSE", manifest.licenseText);
  if (manifest.notice) zip.file("NOTICE", manifest.notice);
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" }, (m) => onProgress?.(50 + Math.round(m.percent * 0.4), "Compressing"));
  onProgress?.(92, "Verifying package");
  await unpackExtension(blob); // round-trip check: never ship a package we can't read back
  onProgress?.(100, "Done");
  return blob;
}

export async function unpackExtension(data: Blob | ArrayBuffer, onProgress?: Progress) {
  onProgress?.(5, "Reading package");
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(data instanceof Blob ? await data.arrayBuffer() : data); } catch { throw new Error("File is not a valid .poleshight package"); }
  const mf = zip.file("manifest.json");
  if (!mf) throw new Error("Package is missing manifest.json");
  let raw: unknown;
  try { raw = JSON.parse(await mf.async("string")); } catch { throw new Error("manifest.json is not valid JSON"); }
  const { manifest, migrated } = migrateManifest(raw);
  const files: ExtFile[] = [];
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  const allowedRoot = new Set(["manifest.json", "mimetype", "LICENSE", "NOTICE"]);
  const errors: string[] = [];
  let i = 0;
  for (const e of entries) {
    i++;
    if (allowedRoot.has(e.name)) continue;
    if (!e.name.startsWith("files/")) { errors.push(`Unexpected entry outside files/: ${e.name}`); continue; }
    const rel = e.name.slice(6);
    try { safePath(rel); } catch (err) { errors.push((err as Error).message); continue; }
    const kind = kindFor(rel);
    files.push({ path: rel, kind, content: await e.async(kind === "binary" ? "base64" : "string") });
    onProgress?.(10 + Math.round((i / entries.length) * 70), `Extracting ${rel}`);
  }
  const v = validateExtension(manifest, files);
  v.errors.unshift(...errors);
  v.ok = v.errors.length === 0;
  onProgress?.(100, "Validated");
  return { manifest: v.manifest, files, validation: v, migrated };
}

export function slugId(name: string) {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "extension";
  return `${s}-${Math.random().toString(36).slice(2, 8)}`;
}

export function newExtensionTemplate(name: string, author: string): Pick<Extension, "manifest" | "files"> {
  const now = new Date().toISOString();
  return {
    manifest: manifestSchema.parse({
      format: FORMAT_ID, formatVersion: FORMAT_VERSION, app: APP_NAME,
      extensionId: slugId(name), name, version: "1.0.0", description: "",
      author: { name: author }, license: "UNLICENSED", permissions: ["ui.panel"],
      entry: "index.html", ui: { panelTitle: name, height: 420 },
      settings: [{ key: "greeting", label: "Greeting", type: "string", default: "Hello from my extension", required: false }],
      createdAt: now, updatedAt: now,
    }),
    files: [
      { path: "index.html", kind: "text", content: `<div class="card">\n  <h2 id="title">${name.replace(/[<>&]/g, "")}</h2>\n  <p id="msg"></p>\n  <button id="btn">Count spans</button>\n</div>\n<link rel="stylesheet" href="styles/main.css">\n<script src="scripts/main.js"></script>\n` },
      { path: "styles/main.css", kind: "text", content: `body{font-family:system-ui,sans-serif;margin:0;padding:16px;color:#1f2933}\n.card{border:1px solid #d5dbe1;border-radius:10px;padding:16px}\nbutton{padding:6px 12px;border-radius:6px;border:1px solid #9aa5b1;background:#f5f7fa;cursor:pointer}\n` },
      { path: "scripts/main.js", kind: "text", content: `// Runs in an isolated sandbox. Use the \`poleshight\` API to talk to the app.\npoleshight.ready(async ({ settings }) => {\n  document.getElementById("msg").textContent = settings.greeting;\n  document.getElementById("btn").onclick = async () => {\n    const info = await poleshight.request("project.info");\n    document.getElementById("msg").textContent = JSON.stringify(info);\n  };\n});\n` },
    ],
  };
}

/** Starter extension that reads/writes .psi pole projects and carries one inside the package. */
export function psiShareTemplate(name: string, author: string): Pick<Extension, "manifest" | "files"> {
  const now = new Date().toISOString();
  const safe = name.replace(/[<>&]/g, "");
  return {
    manifest: manifestSchema.parse({
      format: FORMAT_ID, formatVersion: FORMAT_VERSION, app: APP_NAME,
      extensionId: slugId(name), name, version: "1.0.0",
      description: "Reads and writes Pole Project (.psi) files and carries a project inside a .poleshight package.",
      author: { name: author }, license: "UNLICENSED", permissions: ["ui.panel", "project.files"],
      entry: "index.html", ui: { panelTitle: name, height: 460 }, settings: [], createdAt: now, updatedAt: now,
    }),
    files: [
      { path: "index.html", kind: "text", content: `<div class="card">\n  <h2>${safe}</h2>\n  <p id="status">Loading…</p>\n  <div id="summary"></div>\n  <div class="row">\n    <button id="open">Read a .psi file…</button>\n    <button id="bundle">Keep it in this extension</button>\n    <button id="save">Write .psi file</button>\n    <button id="design">Open in Pole Designer</button>\n  </div>\n  <p class="hint">After keeping a project here, use Export on the Extensions page to share it as a .poleshight file.</p>\n</div>\n<link rel="stylesheet" href="styles/main.css">\n<script src="scripts/main.js"></script>\n` },
      { path: "styles/main.css", kind: "text", content: `body{font-family:system-ui,sans-serif;margin:0;padding:16px;color:#1f2933}\n.card{border:1px solid #d5dbe1;border-radius:10px;padding:16px}\n.row{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}\nbutton{padding:6px 12px;border-radius:6px;border:1px solid #9aa5b1;background:#f5f7fa;cursor:pointer}\nbutton:disabled{opacity:.5;cursor:default}\ntable{border-collapse:collapse;font-size:13px}td,th{border:1px solid #d5dbe1;padding:3px 8px;text-align:left}\n.hint{font-size:12px;color:#616e7c}\n` },
      { path: "scripts/main.js", kind: "text", content: `// Reads/writes .psi pole projects via the Poleshight bridge. Missing values are shown as-is, never invented.
var current = null, label = "";
var $ = function (id) { return document.getElementById(id); };
function show(file, from) {
  current = file; label = from;
  var d = file.design, poles = d.poles || [], spans = d.spans || [];
  $("status").textContent = from + (file.projectName ? " — " + file.projectName : "");
  $("summary").innerHTML = "<table><tr><th>Poles</th><td>" + poles.length + "</td></tr><tr><th>Spans</th><td>" + spans.length + "</td></tr><tr><th>Plan features</th><td>" + (d.planFeatures || []).length + "</td></tr><tr><th>Saved</th><td>" + (file.savedAt || "not recorded") + "</td></tr></table>";
  $("bundle").disabled = $("save").disabled = $("design").disabled = false;
}
poleshight.ready(async function () {
  $("bundle").disabled = $("save").disabled = $("design").disabled = true;
  try {
    var txt = await poleshight.request("files.read", "data/project.json");
    if (txt) { var f = await poleshight.request("psi.parse", txt); show(f, "Project carried in this extension"); }
    else $("status").textContent = "No project inside yet. Read a .psi file to begin.";
  } catch (e) { $("status").textContent = "Error: " + e; }
  $("open").onclick = async function () {
    try { var f = await poleshight.request("psi.open"); if (f) show(f, "Read from file"); } catch (e) { poleshight.request("notify", String(e)); }
  };
  $("bundle").onclick = async function () {
    try { await poleshight.request("files.write", { path: "data/project.json", content: JSON.stringify(current) }); poleshight.request("notify", "Project stored in this extension"); } catch (e) { poleshight.request("notify", String(e)); }
  };
  $("design").onclick = async function () {
    try { await poleshight.request("psi.openInDesigner", current); } catch (e) { poleshight.request("notify", String(e)); }
  };
  $("save").onclick = async function () {
    try { var n = await poleshight.request("psi.save", { file: current, name: current.projectName }); poleshight.request("notify", "Wrote " + n); } catch (e) { poleshight.request("notify", String(e)); }
  };
});
` },
    ],
  };
}
