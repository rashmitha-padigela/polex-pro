import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui-kit";

export const LIBRARY_CATEGORIES = [
  "Cable and Conductor Data",
  "Design Criteria Files",
  "Sample Drawing Files",
  "Survey Specifications",
  "Pole and Structure Components",
  "Crossarms and Insulators",
  "Engineering Standards and Codes",
  "Technical Reference Documents",
  "Other Engineering Files",
] as const;

const ALLOWED = ["pdf", "csv", "txt", "xls", "xlsx", "doc", "docx", "json", "xml", "dxf", "dwg", "zip", "png", "jpg", "jpeg"];
const TEXT_PREVIEW = ["csv", "txt", "json", "xml", "dxf"];
const MAX_BYTES = 50 * 1024 * 1024;

// Leading bytes the real file must have for binary formats (stops renamed files).
const MAGIC: Record<string, number[][]> = {
  pdf: [[0x25, 0x50, 0x44, 0x46]],
  zip: [[0x50, 0x4b]], xlsx: [[0x50, 0x4b]], docx: [[0x50, 0x4b]],
  xls: [[0xd0, 0xcf, 0x11, 0xe0]], doc: [[0xd0, 0xcf, 0x11, 0xe0]],
  png: [[0x89, 0x50, 0x4e, 0x47]],
  jpg: [[0xff, 0xd8, 0xff]], jpeg: [[0xff, 0xd8, 0xff]],
  dwg: [[0x41, 0x43]],
};

const extOf = (n: string) => (n.split(".").pop() || "").toLowerCase();

async function validateFile(f: File): Promise<string | null> {
  const ext = extOf(f.name);
  if (!ALLOWED.includes(ext)) return `"${f.name}" is not a supported format. Supported: ${ALLOWED.join(", ").toUpperCase()}.`;
  if (f.size === 0) return `"${f.name}" is empty.`;
  if (f.size > MAX_BYTES) return `"${f.name}" is larger than 50 MB.`;
  const sig = MAGIC[ext];
  if (sig) {
    const head = new Uint8Array(await f.slice(0, 8).arrayBuffer());
    if (!sig.some((s) => s.every((b, i) => head[i] === b))) return `"${f.name}" does not look like a real ${ext.toUpperCase()} file.`;
  }
  if (ext === "json") {
    try { JSON.parse(await f.text()); } catch { return `"${f.name}" is not valid JSON.`; }
  }
  if (ext === "xml") {
    const doc = new DOMParser().parseFromString(await f.text(), "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return `"${f.name}" is not valid XML.`;
  }
  if (ext === "zip") {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(await f.arrayBuffer());
    const bad = Object.keys(zip.files).find((p) => p.startsWith("/") || p.split("/").includes("..") || (!zip.files[p].dir && !ALLOWED.includes(extOf(p))));
    if (bad) return `"${f.name}" contains an unsafe or unsupported entry: ${bad}`;
  }
  return null;
}

interface Row {
  id: string; file_name: string; category: string; description: string | null; file_format: string;
  size_bytes: number; storage_path: string; revision: string | null; source_reference: string | null;
  licence: string | null; processing_status: string; verification_status: string; archived: boolean;
  replaces_id: string | null; created_at: string; mime_type: string | null;
}

const inputCx = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";
const fmtSize = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export function LibraryFiles() {
  const [rows, setRows] = useState<Row[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [meta, setMeta] = useState({ category: LIBRARY_CATEGORIES[0] as string, description: "", revision: "", source: "", licence: "" });
  const [replacing, setReplacing] = useState<Row | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [showArchived, setShowArchived] = useState(false);
  const [sort, setSort] = useState<"new" | "name" | "size">("new");
  const [preview, setPreview] = useState<{ row: Row; url?: string; text?: string; table?: string[][] } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data: u } = await supabase.auth.getUser();
    setUserId(u.user?.id ?? null);
    if (!u.user) { setLoading(false); return; }
    const { data, error } = await supabase.from("library_files").select("*").order("created_at", { ascending: false });
    if (error) toast.error(`Could not load library files: ${error.message}`);
    setRows((data ?? []) as Row[]);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const upload = async (files: FileList | File[]) => {
    if (!userId) { toast.error("Sign in to upload files."); return; }
    const list = Array.from(files);
    if (replacing && list.length !== 1) { toast.error("Choose exactly one file to replace with."); return; }
    setBusy(true);
    for (const f of list) {
      const err = await validateFile(f);
      if (err) { toast.error(err); continue; }
      const path = `${userId}/${crypto.randomUUID()}.${extOf(f.name)}`;
      const up = await supabase.storage.from("library-files").upload(path, f, { contentType: f.type || undefined });
      if (up.error) { toast.error(`Upload failed for ${f.name}: ${up.error.message}`); continue; }
      const base = replacing ?? null;
      const { error } = await supabase.from("library_files").insert({
        uploaded_by: userId,
        file_name: f.name,
        category: base?.category ?? meta.category,
        description: (base ? base.description : meta.description.trim()) || null,
        file_format: extOf(f.name).toUpperCase(),
        mime_type: f.type || null,
        size_bytes: f.size,
        storage_path: path,
        revision: meta.revision.trim() || null,
        source_reference: (meta.source.trim() || base?.source_reference) ?? null,
        licence: (meta.licence.trim() || base?.licence) ?? null,
        processing_status: "validated",
        replaces_id: base?.id ?? null,
      });
      if (error) { toast.error(`Could not save details for ${f.name}: ${error.message}`); continue; }
      if (base) await supabase.from("library_files").update({ archived: true }).eq("id", base.id);
      toast.success(base ? `Replaced ${base.file_name} with ${f.name}` : `Uploaded ${f.name}`);
    }
    setReplacing(null);
    setBusy(false);
    void load();
  };

  const signed = async (r: Row) => {
    const { data, error } = await supabase.storage.from("library-files").createSignedUrl(r.storage_path, 600);
    if (error || !data) { toast.error("Could not open the file."); return null; }
    return data.signedUrl;
  };

  const openPreview = async (r: Row) => {
    const url = await signed(r); if (!url) return;
    const ext = r.file_format.toLowerCase();
    if (TEXT_PREVIEW.includes(ext)) {
      const text = (await (await fetch(url)).text()).slice(0, 200_000);
      if (ext === "csv") setPreview({ row: r, table: text.split(/\r?\n/).filter(Boolean).slice(0, 200).map((l) => l.split(",")) });
      else if (ext === "json") { try { setPreview({ row: r, text: JSON.stringify(JSON.parse(text), null, 2) }); } catch { setPreview({ row: r, text }); } }
      else setPreview({ row: r, text });
    } else if (["pdf", "png", "jpg", "jpeg"].includes(ext)) setPreview({ row: r, url });
    else setPreview({ row: r });
  };

  const download = async (r: Row) => {
    const url = await signed(r); if (!url) return;
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = r.file_name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const patch = async (r: Row, p: Partial<Row>) => {
    const { error } = await supabase.from("library_files").update(p).eq("id", r.id);
    if (error) toast.error(error.message); else void load();
  };

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = rows.filter((r) => (showArchived || !r.archived) && (cat === "all" || r.category === cat)
      && (!s || [r.file_name, r.description, r.source_reference, r.licence].some((v) => v?.toLowerCase().includes(s))));
    return out.sort((a, b) => sort === "name" ? a.file_name.localeCompare(b.file_name) : sort === "size" ? b.size_bytes - a.size_bytes : b.created_at.localeCompare(a.created_at));
  }, [rows, q, cat, showArchived, sort]);

  if (!loading && !userId) return <Card><p className="text-xs text-muted-foreground">Sign in to upload and manage library files.</p></Card>;

  return (
    <div className="space-y-4">
      <Card>
        <div className="text-sm font-semibold mb-2">{replacing ? `Replace "${replacing.file_name}" with a new version` : "Upload engineering files"}</div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {!replacing && (
            <label className="text-[11px]">Category<select className={inputCx} value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>
              {LIBRARY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          )}
          {!replacing && <label className="text-[11px]">Description<input className={inputCx} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} /></label>}
          <label className="text-[11px]">Version / revision<input className={inputCx} value={meta.revision} onChange={(e) => setMeta({ ...meta, revision: e.target.value })} /></label>
          <label className="text-[11px]">Source URL or document<input className={inputCx} value={meta.source} onChange={(e) => setMeta({ ...meta, source: e.target.value })} /></label>
          <label className="text-[11px]">Licence / permitted use<input className={inputCx} value={meta.licence} onChange={(e) => setMeta({ ...meta, licence: e.target.value })} /></label>
        </div>
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}
          className={`mt-3 rounded-md border-2 border-dashed p-6 text-center text-xs ${drag ? "border-primary bg-primary/5" : "border-border"}`}
        >
          <p>{busy ? "Uploading…" : "Drag files here, or"}</p>
          <button disabled={busy} onClick={() => inputRef.current?.click()} className="mt-2 h-8 px-3 rounded-md bg-primary text-primary-foreground text-xs disabled:opacity-50">Browse Files</button>
          {replacing && <button onClick={() => setReplacing(null)} className="mt-2 ml-2 h-8 px-3 rounded-md border border-border text-xs">Cancel replace</button>}
          <input ref={inputRef} type="file" multiple={!replacing} hidden accept={ALLOWED.map((e) => `.${e}`).join(",")}
            onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ""; }} />
          <p className="text-muted-foreground mt-2">Supported: {ALLOWED.join(", ").toUpperCase()} · up to 50 MB. Only upload files you have the right to use.</p>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap gap-2 mb-3">
          <input aria-label="Search files" placeholder="Search files…" className={`${inputCx} max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Filter by category" className={`${inputCx} max-w-xs`} value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="all">All categories</option>{LIBRARY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select aria-label="Sort" className={`${inputCx} max-w-[10rem]`} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="new">Newest first</option><option value="name">Name</option><option value="size">Largest first</option>
          </select>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label>
        </div>
        {loading ? <p className="text-xs text-muted-foreground">Loading…</p> : shown.length === 0 ? <p className="text-xs text-muted-foreground">No files yet.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead className="text-muted-foreground text-left"><tr>
              <th className="py-1 pr-3">File</th><th className="pr-3">Category</th><th className="pr-3">Format</th><th className="pr-3">Size</th>
              <th className="pr-3">Revision</th><th className="pr-3">Source / licence</th><th className="pr-3">Uploaded</th><th className="pr-3">Status</th><th />
            </tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id} className={`border-t border-border align-top ${r.archived ? "opacity-60" : ""}`}>
                <td className="py-1 pr-3"><div className="font-medium">{r.file_name}</div>{r.description && <div className="text-muted-foreground">{r.description}</div>}{r.replaces_id && <div className="text-muted-foreground">Newer version of an earlier file</div>}</td>
                <td className="pr-3">{r.category}</td><td className="pr-3">{r.file_format}</td><td className="pr-3">{fmtSize(r.size_bytes)}</td>
                <td className="pr-3">{r.revision ?? "—"}</td>
                <td className="pr-3">{r.source_reference ?? "—"}<div className="text-muted-foreground">{r.licence ?? "Licence not recorded"}</div></td>
                <td className="pr-3">{new Date(r.created_at).toLocaleDateString()}</td>
                <td className="pr-3">
                  <select aria-label="Verification status" className="h-7 rounded border border-input bg-background text-xs" value={r.verification_status} onChange={(e) => patch(r, { verification_status: e.target.value })}>
                    <option value="unverified">Unverified</option><option value="under_review">Under review</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
                  </select>
                  {r.archived && <div className="text-muted-foreground">Archived</div>}
                </td>
                <td className="whitespace-nowrap space-x-2">
                  <button className="text-primary" onClick={() => openPreview(r)}>Preview</button>
                  <button className="text-primary" onClick={() => download(r)}>Download</button>
                  {!r.archived && <button className="text-primary" onClick={() => { setReplacing(r); inputRef.current?.click(); }}>Replace</button>}
                  <button className="text-muted-foreground" onClick={() => patch(r, { archived: !r.archived })}>{r.archived ? "Restore" : "Archive"}</button>
                </td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Card>

      {preview && (
        <div className="fixed inset-0 z-50 bg-background/80 flex items-center justify-center p-6" onClick={() => setPreview(null)}>
          <div className="bg-card border border-border rounded-lg w-full max-w-5xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center px-4 py-2 border-b border-border">
              <div className="text-sm font-semibold">{preview.row.file_name}</div>
              <button onClick={() => setPreview(null)} className="text-xs">Close</button>
            </div>
            <div className="overflow-auto p-4 flex-1">
              {preview.table ? (
                <table className="text-xs">{preview.table.map((row, i) => (
                  <tr key={i} className={i === 0 ? "font-semibold" : "border-t border-border"}>{row.map((c, j) => <td key={j} className="pr-3 py-0.5">{c}</td>)}</tr>))}</table>
              ) : preview.text != null ? (
                <pre className="text-[11px] whitespace-pre-wrap">{preview.text}</pre>
              ) : preview.url && preview.row.file_format === "PDF" ? (
                <iframe title="PDF preview" src={preview.url} className="w-full h-[70vh]" />
              ) : preview.url ? (
                <img src={preview.url} alt={preview.row.file_name} className="max-w-full" />
              ) : (
                <p className="text-xs text-muted-foreground">Preview isn't available for {preview.row.file_format} files yet. Use Download to open it.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
