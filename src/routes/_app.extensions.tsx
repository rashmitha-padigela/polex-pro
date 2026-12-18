import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Puzzle, Plus, Upload, Download, Copy, Trash2, Pencil, Play, X, ShieldCheck, FilePlus2, Save } from "lucide-react";
import { PageHeader, Card } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import {
  APP_NAME, FILE_EXT, FORMAT_VERSION, PERMISSIONS, kindFor, newExtensionTemplate, psiShareTemplate, packExtension, safePath, slugId,
  unpackExtension, validateExtension, type ExtFile, type Extension, type Manifest, type Permission,
} from "@/lib/extensions/format";
import { deleteExtension, listExtensions, saveExtension } from "@/lib/extensions/store";
import { PENDING_PROJECT_KEY, buildLocalProjectFile, downloadProjectFile, parseLocalProjectFile, pickOpenFile } from "@/lib/local-project-file";
import { buildSandboxDoc } from "@/lib/extensions/sandbox";

export const Route = createFileRoute("/_app/extensions")({
  head: () => ({
    meta: [
      { title: "Extensions — POLE X PRO" },
      { name: "description", content: "Create, import, export and manage .poleshight extension packages." },
      { property: "og:title", content: "Extensions — POLE X PRO" },
      { property: "og:description", content: "Create, import, export and manage .poleshight extension packages." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ExtensionsPage,
});

const btn = "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50";
const btnPrimary = "inline-flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-3 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-50";
const input = "w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm";

function defaultsFor(m: Manifest) {
  return Object.fromEntries(m.settings.map((s) => [s.key, s.default]));
}

function ExtensionsPage() {
  const [items, setItems] = useState<Extension[]>([]);
  const [editing, setEditing] = useState<Extension | null>(null);
  const [running, setRunning] = useState<Extension | null>(null);
  const [consent, setConsent] = useState<{ ext: Extension; onOk: () => void } | null>(null);
  const [progress, setProgress] = useState<{ pct: number; msg: string } | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => listExtensions().then(setItems).catch((e) => toast.error(String(e))), []);
  useEffect(() => { refresh(); }, [refresh]);

  const importFile = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith(FILE_EXT)) { toast.error(`Choose a ${FILE_EXT} file`); return; }
    try {
      const res = await unpackExtension(file, (pct, msg) => setProgress({ pct, msg }));
      if (!res.validation.ok || !res.manifest) {
        toast.error("Extension rejected", { description: res.validation.errors.slice(0, 5).join("\n") });
        return;
      }
      let manifest = res.manifest;
      const existing = (await listExtensions()).find((e) => e.manifest.extensionId === manifest.extensionId);
      if (existing) {
        const replace = window.confirm(`"${existing.manifest.name}" v${existing.manifest.version} is already installed.\n\nOK = replace it with v${manifest.version}\nCancel = install as a separate copy`);
        if (!replace) manifest = { ...manifest, extensionId: slugId(manifest.name), name: `${manifest.name} (copy)` };
      }
      const ext: Extension = {
        manifest, files: res.files, enabled: false, grantedPermissions: [],
        settingsValues: { ...defaultsFor(manifest), ...(existing?.settingsValues ?? {}) }, installedAt: new Date().toISOString(),
      };
      await saveExtension(ext);
      await refresh();
      res.validation.warnings.forEach((w) => toast.warning(w));
      toast.success(`Installed ${manifest.name} v${manifest.version}${res.migrated ? " (migrated from older format)" : ""}`, { description: "Installed disabled — review permissions to enable." });
    } catch (e) {
      toast.error("Import failed", { description: (e as Error).message });
    } finally { setProgress(null); }
  }, [refresh]);

  // "Open with POLE X PRO" when launched via installed-app file handling.
  useEffect(() => {
    const lq = (window as any).launchQueue;
    lq?.setConsumer?.(async (p: any) => { for (const h of p.files ?? []) importFile(await h.getFile()); });
  }, [importFile]);

  async function exportExt(ext: Extension) {
    try {
      const blob = await packExtension(ext, (pct, msg) => setProgress({ pct, msg }));
      const name = `${ext.manifest.extensionId}-${ext.manifest.version}${FILE_EXT}`;
      const picker = (window as any).showSaveFilePicker;
      if (picker) {
        try {
          const h = await picker({ suggestedName: name, types: [{ description: "Poleshight extension", accept: { "application/x-poleshight-extension": [FILE_EXT] } }] });
          const w = await h.createWritable(); await w.write(blob); await w.close();
        } catch (e) { if ((e as Error).name === "AbortError") return; throw e; }
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
      toast.success(`Exported ${name}`);
    } catch (e) {
      toast.error("Export failed", { description: (e as Error).message });
    } finally { setProgress(null); }
  }

  async function create() {
    const name = window.prompt("Extension name", "My Extension");
    if (!name?.trim()) return;
    const t = newExtensionTemplate(name.trim(), "");
    const ext: Extension = { ...t, enabled: false, grantedPermissions: [], settingsValues: defaultsFor(t.manifest), installedAt: new Date().toISOString() };
    await saveExtension(ext); await refresh(); setEditing(ext);
  }

  async function createPsi() {
    const name = window.prompt("Extension name", "Pole Project Share");
    if (!name?.trim()) return;
    const t = psiShareTemplate(name.trim(), "");
    const ext: Extension = { ...t, enabled: false, grantedPermissions: [], settingsValues: {}, installedAt: new Date().toISOString() };
    await saveExtension(ext); await refresh();
    toast.success("Created. Enable it to approve permissions, then open it to read a .psi file.");
  }

  async function duplicate(ext: Extension) {
    const copy: Extension = structuredClone(ext);
    copy.manifest = { ...copy.manifest, extensionId: slugId(ext.manifest.name), name: `${ext.manifest.name} (copy)`, createdAt: new Date().toISOString() };
    copy.enabled = false; copy.grantedPermissions = [];
    await saveExtension(copy); await refresh(); toast.success("Duplicated");
  }

  async function remove(ext: Extension) {
    if (!window.confirm(`Delete "${ext.manifest.name}"? Export it first if you want a backup.`)) return;
    await deleteExtension(ext.manifest.extensionId);
    if (running?.manifest.extensionId === ext.manifest.extensionId) setRunning(null);
    await refresh();
  }

  async function toggle(ext: Extension) {
    if (ext.enabled) { await saveExtension({ ...ext, enabled: false }); if (running?.manifest.extensionId === ext.manifest.extensionId) setRunning(null); return refresh(); }
    setConsent({ ext, onOk: async () => { await saveExtension({ ...ext, enabled: true, grantedPermissions: [...ext.manifest.permissions] }); setConsent(null); refresh(); } });
  }

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); Array.from(e.dataTransfer.files).forEach(importFile); }}
      className={cn("min-h-[60vh] rounded-xl", drag && "ring-2 ring-primary ring-offset-4 ring-offset-background")}
    >
      <PageHeader
        eyebrow="Extensions"
        title="Extension Manager"
        description={`Create extensions, save them as a single ${FILE_EXT} file, and open them again later. Drop a ${FILE_EXT} file anywhere here to open it.`}
        action={
          <div className="flex gap-2">
            <button className={btn} onClick={() => fileRef.current?.click()}><Upload className="w-3.5 h-3.5" />Import / Open</button>
            <button className={btnPrimary} onClick={create}><Plus className="w-3.5 h-3.5" />Create Extension</button>
            <button className={btnPrimary} onClick={createPsi}><FilePlus2 className="w-3.5 h-3.5" />Create .psi Share Extension</button>
            <input ref={fileRef} type="file" accept={FILE_EXT} multiple hidden onChange={(e) => { Array.from(e.target.files ?? []).forEach(importFile); e.target.value = ""; }} />
          </div>
        }
      />

      {progress && (
        <Card className="mb-4">
          <div className="text-xs text-muted-foreground mb-1.5">{progress.msg} — {progress.pct}%</div>
          <div className="h-1.5 rounded bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${progress.pct}%` }} /></div>
        </Card>
      )}

      {items.length === 0 ? (
        <Card className="text-center py-12">
          <Puzzle className="w-8 h-8 mx-auto text-muted-foreground" />
          <div className="mt-2 text-sm font-medium">No extensions installed</div>
          <div className="text-xs text-muted-foreground">Create one or import a {FILE_EXT} file.</div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {items.map((ext) => {
            const m = ext.manifest;
            const icon = m.icon && ext.files.find((f) => f.path === m.icon);
            return (
              <Card key={m.extensionId}>
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-muted grid place-items-center overflow-hidden shrink-0">
                    {icon && icon.kind === "binary" ? <img alt="" className="w-full h-full object-cover" src={`data:image/${icon.path.split(".").pop()};base64,${icon.content}`} /> : <Puzzle className="w-5 h-5 text-muted-foreground" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <div className="text-sm font-semibold truncate">{m.name}</div>
                      <span className="text-[10px] rounded bg-muted px-1.5 py-0.5">v{m.version}</span>
                      <span className={cn("text-[10px] rounded px-1.5 py-0.5", ext.enabled ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>{ext.enabled ? "Enabled" : "Disabled"}</span>
                    </div>
                    <div className="text-xs text-muted-foreground truncate">{m.description || "No description"}</div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      ID {m.extensionId} · By {m.author.name || "unknown"} · License {m.license} · Format v{m.formatVersion} · {ext.files.length} files
                    </div>
                    <div className="text-[11px] text-muted-foreground">Permissions: {m.permissions.length ? m.permissions.join(", ") : "none"}</div>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <input type="checkbox" checked={ext.enabled} onChange={() => toggle(ext)} /> On
                  </label>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button className={btn} disabled={!ext.enabled} onClick={() => setRunning(ext)} title={ext.enabled ? "Open" : "Enable first"}><Play className="w-3.5 h-3.5" />Open</button>
                  <button className={btn} onClick={() => setEditing(structuredClone(ext))}><Pencil className="w-3.5 h-3.5" />Edit</button>
                  <button className={btn} onClick={() => exportExt(ext)}><Download className="w-3.5 h-3.5" />Export</button>
                  <button className={btn} onClick={() => duplicate(ext)}><Copy className="w-3.5 h-3.5" />Duplicate</button>
                  <button className={cn(btn, "text-destructive")} onClick={() => remove(ext)}><Trash2 className="w-3.5 h-3.5" />Delete</button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <p className="mt-6 text-[11px] text-muted-foreground max-w-3xl">
        Only package content you created or have permission to share. Each extension records its creator and license; exporting from {APP_NAME} does not change who owns the content.
        Extensions run in an isolated sandbox with no access to your account, and only get the permissions you approve.
      </p>

      {running && <RunPanel ext={running} onClose={() => setRunning(null)} onFiles={async (files) => { const n = { ...running, files }; await saveExtension(n); setRunning(n); refresh(); }} onSettings={async (sv) => { const n = { ...running, settingsValues: sv }; await saveExtension(n); setRunning(n); refresh(); }} />}
      {editing && <Editor ext={editing} onClose={() => setEditing(null)} onSaved={async (e) => { await saveExtension(e); await refresh(); setEditing(null); if (running?.manifest.extensionId === e.manifest.extensionId) setRunning(e); toast.success("Saved"); }} />}
      {consent && (
        <Modal title={`Enable ${consent.ext.manifest.name}?`} onClose={() => setConsent(null)}>
          <div className="text-sm">This extension requests:</div>
          <ul className="mt-2 space-y-1 text-sm">
            {consent.ext.manifest.permissions.length === 0 && <li className="text-muted-foreground">No special permissions</li>}
            {consent.ext.manifest.permissions.map((p) => (
              <li key={p} className="flex items-center gap-2"><ShieldCheck className={cn("w-4 h-4", p === "network" ? "text-warning" : "text-primary")} />{PERMISSIONS[p]}</li>
            ))}
          </ul>
          <div className="mt-3 text-xs text-muted-foreground">By {consent.ext.manifest.author.name || "unknown author"} · License {consent.ext.manifest.license}. Only enable extensions from sources you trust.</div>
          <div className="mt-4 flex justify-end gap-2">
            <button className={btn} onClick={() => setConsent(null)}>Cancel</button>
            <button className={btnPrimary} onClick={consent.onOk}>Allow & enable</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-4">
      <div className="absolute inset-0 bg-background/70 backdrop-blur-sm" onClick={onClose} />
      <div className={cn("relative w-full rounded-xl border border-border bg-surface shadow-elevation-3 flex flex-col max-h-[90vh]", wide ? "max-w-5xl" : "max-w-md")}>
        <div className="flex items-center px-4 py-3 border-b border-border">
          <div className="text-sm font-semibold flex-1">{title}</div>
          <button onClick={onClose} className="p-1 rounded hover:bg-accent" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 overflow-auto">{children}</div>
      </div>
    </div>
  );
}

function RunPanel({ ext, onClose, onSettings, onFiles }: { ext: Extension; onClose: () => void; onFiles: (f: Extension["files"]) => void; onSettings: (sv: Extension["settingsValues"]) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => buildSandboxDoc(ext), [ext]);
  const id = ext.manifest.extensionId;

  useEffect(() => {
    function onMsg(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data; if (!d || d.__ps !== "req") return;
      const reply = (result?: unknown, error?: string) => frame.current?.contentWindow?.postMessage({ __ps: "res", id: d.id, result, error }, "*");
      const has = (p: Permission) => ext.grantedPermissions.includes(p);
      const key = `poleshight-ext:${id}`;
      switch (d.method) {
        case "project.info":
          return has("project.read") ? reply({ app: APP_NAME, extension: id, path: window.location.pathname }) : reply(undefined, "Permission project.read not granted");
        case "storage.get":
          return has("storage.local") ? reply(JSON.parse(localStorage.getItem(key) ?? "{}")) : reply(undefined, "Permission storage.local not granted");
        case "storage.set": {
          if (!has("storage.local")) return reply(undefined, "Permission storage.local not granted");
          const s = JSON.stringify(d.params ?? {});
          if (s.length > 100_000) return reply(undefined, "Storage limit is 100 KB");
          localStorage.setItem(key, s); return reply(true);
        }
        case "notify": return has("ui.panel") ? (toast(String(d.params).slice(0, 200)), reply(true)) : reply(undefined, "Permission ui.panel not granted");
        case "files.read": {
          const f = ext.files.find((x) => x.path === d.params && x.kind === "text");
          return reply(f ? f.content : null);
        }
        case "files.write": {
          if (!has("project.files")) return reply(undefined, "Permission project.files not granted");
          try {
            const path = safePath(String(d.params?.path));
            if (!path.startsWith("data/") || !path.endsWith(".json")) throw new Error("Only data/*.json can be written");
            const content = String(d.params?.content ?? "");
            if (content.length > 5_000_000) throw new Error("File is larger than 5 MB");
            parseLocalProjectFile(content);
            const others = ext.files.filter((x) => x.path !== path);
            onFiles([...others, { path, kind: "text", content }]);
            return reply(true);
          } catch (err) { return reply(undefined, (err as Error).message); }
        }
        case "psi.parse": {
          try { return reply(parseLocalProjectFile(String(d.params))); } catch (err) { return reply(undefined, (err as Error).message); }
        }
        case "psi.open": {
          if (!has("project.files")) return reply(undefined, "Permission project.files not granted");
          void (async () => {
            try {
              const picked = await pickOpenFile();
              if (!picked) return reply(null);
              reply(parseLocalProjectFile(await picked.file.text()));
            } catch (err) { reply(undefined, (err as Error).message); }
          })();
          return;
        }
        case "psi.openInDesigner": {
          if (!has("project.files")) return reply(undefined, "Permission project.files not granted");
          try {
            const f = parseLocalProjectFile(JSON.stringify(d.params));
            sessionStorage.setItem(PENDING_PROJECT_KEY, JSON.stringify(f));
            reply(true);
            window.location.assign("/pole-designer");
          } catch (err) { reply(undefined, (err as Error).message); }
          return;
        }
        case "psi.save": {
          if (!has("project.files")) return reply(undefined, "Permission project.files not granted");
          try {
            const f = parseLocalProjectFile(JSON.stringify(d.params?.file));
            const out = buildLocalProjectFile(f.design, f.projectName);
            return reply(downloadProjectFile(out, typeof d.params?.name === "string" ? d.params.name : f.projectName));
          } catch (err) { return reply(undefined, (err as Error).message); }
        }
        default: return reply(undefined, `Unknown method ${String(d.method).slice(0, 40)}`);
      }
    }
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [ext, id]);

  const init = () => frame.current?.contentWindow?.postMessage({ __ps: "init", payload: { settings: ext.settingsValues, extensionId: id, version: ext.manifest.version } }, "*");

  return (
    <Modal wide title={ext.manifest.ui.panelTitle || ext.manifest.name} onClose={onClose}>
      <iframe ref={frame} title={ext.manifest.name} sandbox="allow-scripts" srcDoc={doc} onLoad={init}
        className="w-full rounded-md border border-border bg-background" style={{ height: ext.manifest.ui.height }} />
      {ext.manifest.settings.length > 0 && (
        <div className="mt-3 grid sm:grid-cols-2 gap-2">
          {ext.manifest.settings.map((s) => (
            <label key={s.key} className="text-xs">
              {s.label}{s.required && " *"}
              {s.type === "boolean" ? (
                <input type="checkbox" className="ml-2" checked={!!ext.settingsValues[s.key]} onChange={(e) => onSettings({ ...ext.settingsValues, [s.key]: e.target.checked })} />
              ) : (
                <input className={input} type={s.type === "number" ? "number" : "text"} value={String(ext.settingsValues[s.key] ?? "")}
                  onChange={(e) => onSettings({ ...ext.settingsValues, [s.key]: s.type === "number" ? Number(e.target.value) : e.target.value })} />
              )}
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

function Editor({ ext, onClose, onSaved }: { ext: Extension; onClose: () => void; onSaved: (e: Extension) => void }) {
  const [m, setM] = useState<Manifest>(ext.manifest);
  const [files, setFiles] = useState<ExtFile[]>(ext.files);
  const [sel, setSel] = useState(ext.files[0]?.path ?? "");
  const [cfg, setCfg] = useState(JSON.stringify(ext.manifest.config, null, 2));
  const [settingsJson, setSettingsJson] = useState(JSON.stringify(ext.manifest.settings, null, 2));
  const assetRef = useRef<HTMLInputElement>(null);
  const current = files.find((f) => f.path === sel);
  const set = <K extends keyof Manifest>(k: K, v: Manifest[K]) => setM((p) => ({ ...p, [k]: v }));

  function addFile() {
    const p = window.prompt("New file path (e.g. scripts/util.js)");
    if (!p) return;
    try { safePath(p); } catch (e) { return toast.error((e as Error).message); }
    if (files.some((f) => f.path === p)) return toast.error("File exists");
    if (kindFor(p) === "binary") return toast.error("Use Upload asset for images");
    setFiles([...files, { path: p, kind: "text", content: "" }]); setSel(p);
  }
  async function uploadAsset(f: File) {
    const p = `assets/${f.name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
    try { safePath(p); } catch (e) { return toast.error((e as Error).message); }
    const kind = kindFor(p);
    const content = kind === "binary"
      ? await new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(",")[1]); fr.readAsDataURL(f); })
      : await f.text();
    setFiles([...files.filter((x) => x.path !== p), { path: p, kind, content }]); setSel(p);
  }

  function save() {
    let config: Manifest["config"], settings: Manifest["settings"];
    try { config = JSON.parse(cfg); settings = JSON.parse(settingsJson); } catch { return toast.error("Configuration or settings is not valid JSON"); }
    const manifest = { ...m, config, settings, formatVersion: FORMAT_VERSION, updatedAt: new Date().toISOString() };
    const v = validateExtension(manifest, files);
    if (!v.ok) return toast.error("Fix these first", { description: v.errors.slice(0, 5).join("\n") });
    const sv = { ...Object.fromEntries(v.manifest!.settings.map((s) => [s.key, s.default])), ...ext.settingsValues };
    const permsChanged = v.manifest!.permissions.some((p) => !ext.grantedPermissions.includes(p));
    onSaved({ ...ext, manifest: v.manifest!, files, settingsValues: sv, enabled: ext.enabled && !permsChanged });
    if (permsChanged && ext.enabled) toast.info("New permissions requested — re-enable to approve them.");
  }

  return (
    <Modal wide title={`Edit — ${m.name}`} onClose={onClose}>
      <div className="grid lg:grid-cols-[320px_1fr] gap-4">
        <div className="space-y-2 text-xs">
          <label className="block">Name<input className={input} value={m.name} onChange={(e) => set("name", e.target.value)} /></label>
          <label className="block">Extension ID<input className={cn(input, "opacity-70")} value={m.extensionId} readOnly /></label>
          <label className="block">Version<input className={input} value={m.version} onChange={(e) => set("version", e.target.value)} /></label>
          <label className="block">Description<textarea className={input} rows={2} value={m.description} onChange={(e) => set("description", e.target.value)} /></label>
          <label className="block">Author / creator<input className={input} value={m.author.name} onChange={(e) => set("author", { ...m.author, name: e.target.value })} /></label>
          <label className="block">License (SPDX, e.g. MIT, or "Proprietary")<input className={input} value={m.license} onChange={(e) => set("license", e.target.value)} /></label>
          <label className="block">License text (optional)<textarea className={input} rows={2} value={m.licenseText ?? ""} onChange={(e) => set("licenseText", e.target.value || undefined)} /></label>
          <label className="block">Notice / third-party attributions (optional)<textarea className={input} rows={2} value={m.notice ?? ""} onChange={(e) => set("notice", e.target.value || undefined)} /></label>
          <label className="block">Min app version<input className={input} value={m.compatibility.minAppVersion} onChange={(e) => set("compatibility", { ...m.compatibility, minAppVersion: e.target.value })} /></label>
          <label className="block">Panel title<input className={input} value={m.ui.panelTitle ?? ""} onChange={(e) => set("ui", { ...m.ui, panelTitle: e.target.value })} /></label>
          <label className="block">Panel height (px)<input className={input} type="number" value={m.ui.height} onChange={(e) => set("ui", { ...m.ui, height: Number(e.target.value) })} /></label>
          <label className="block">Icon file
            <select className={input} value={m.icon ?? ""} onChange={(e) => set("icon", e.target.value || undefined)}>
              <option value="">None</option>
              {files.filter((f) => f.kind === "binary").map((f) => <option key={f.path}>{f.path}</option>)}
            </select>
          </label>
          <div>Permissions
            {(Object.keys(PERMISSIONS) as Permission[]).map((p) => (
              <label key={p} className="flex items-center gap-2 mt-1">
                <input type="checkbox" checked={m.permissions.includes(p)} onChange={(e) => set("permissions", e.target.checked ? [...m.permissions, p] : m.permissions.filter((x) => x !== p))} />
                {PERMISSIONS[p]}
              </label>
            ))}
          </div>
          <label className="block">Required settings (JSON)<textarea className={cn(input, "font-mono text-[11px]")} rows={5} value={settingsJson} onChange={(e) => setSettingsJson(e.target.value)} /></label>
          <label className="block">Extension configuration (JSON)<textarea className={cn(input, "font-mono text-[11px]")} rows={4} value={cfg} onChange={(e) => setCfg(e.target.value)} /></label>
        </div>
        <div className="flex flex-col min-h-[480px]">
          <div className="flex flex-wrap gap-1.5 mb-2">
            {files.map((f) => (
              <button key={f.path} onClick={() => setSel(f.path)} className={cn("text-[11px] rounded px-2 py-1 border", f.path === sel ? "border-primary bg-primary/10" : "border-border")}>
                {f.path}{f.path === m.entry && " (entry)"}
              </button>
            ))}
            <button className={btn} onClick={addFile}><FilePlus2 className="w-3.5 h-3.5" />New file</button>
            <button className={btn} onClick={() => assetRef.current?.click()}><Upload className="w-3.5 h-3.5" />Upload asset</button>
            <input ref={assetRef} type="file" hidden accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.css,.js,.json,.md,.txt,.html" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadAsset(f); e.target.value = ""; }} />
          </div>
          {current ? (
            <>
              <div className="flex gap-2 mb-1.5">
                {current.path.endsWith(".html") && current.path !== m.entry && <button className={btn} onClick={() => set("entry", current.path)}>Set as entry</button>}
                {current.path !== m.entry && <button className={cn(btn, "text-destructive")} onClick={() => { setFiles(files.filter((f) => f.path !== current.path)); setSel(m.entry); }}><Trash2 className="w-3.5 h-3.5" />Remove file</button>}
              </div>
              {current.kind === "binary" ? (
                <img alt={current.path} className="max-h-80 object-contain border border-border rounded" src={`data:image/${current.path.split(".").pop()};base64,${current.content}`} />
              ) : (
                <textarea spellCheck={false} className={cn(input, "flex-1 font-mono text-xs")} value={current.content}
                  onChange={(e) => setFiles(files.map((f) => (f.path === current.path ? { ...f, content: e.target.value } : f)))} />
              )}
            </>
          ) : <div className="text-xs text-muted-foreground">No file selected</div>}
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button className={btn} onClick={onClose}>Cancel</button>
        <button className={btnPrimary} onClick={save}><Save className="w-3.5 h-3.5" />Save</button>
      </div>
    </Modal>
  );
}
