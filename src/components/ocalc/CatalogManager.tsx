// MasterCatalog (.pplc) upload + indexing UI.
//
// The browser never parses the catalog: it only slices the file at top-level
// element boundaries and streams the slices to the server, which parses and
// indexes them into the database.

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Upload, Database, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { chunkCatalogXml } from "@/lib/ocalc/catalog-chunk";
import {
  createCatalogVersion,
  finalizeCatalogVersion,
  ingestCatalogChunk,
  listCatalogVersions,
} from "@/lib/ocalc/catalog.functions";

interface VersionRow {
  id: string;
  name: string;
  filename: string;
  item_count: number;
  created_at: string;
}

export function CatalogManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<string>("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const rows = (await listCatalogVersions()) as unknown as VersionRow[];
      setVersions(rows ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load catalog versions");
    }
  }, []);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  async function handleFile(file: File) {
    setBusy(true);
    setProgress(0);
    setStatus(`Reading ${file.name}…`);
    try {
      const text = await file.text();
      const { rootTag, chunks } = chunkCatalogXml(text);
      if (chunks.length === 0) throw new Error("No catalog elements found in this file");

      setStatus("Creating catalog version…");
      const { versionId } = await createCatalogVersion({
        data: { name: file.name.replace(/\.pplc$/i, ""), filename: file.name },
      });

      let indexed = 0;
      for (let i = 0; i < chunks.length; i++) {
        setStatus(`Indexing chunk ${i + 1} of ${chunks.length}…`);
        const res = await ingestCatalogChunk({ data: { versionId, rootTag, xml: chunks[i]!.xml } });
        indexed += res.inserted;
        setProgress(Math.round(((i + 1) / chunks.length) * 100));
      }

      const { itemCount } = await finalizeCatalogVersion({ data: { versionId } });
      setStatus(`Indexed ${itemCount.toLocaleString()} catalog items`);
      toast.success(`MasterCatalog indexed — ${itemCount.toLocaleString()} items (${indexed} streamed)`);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Catalog upload failed");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Database className="w-4 h-4" /> Master Engineering Component Catalog
          </DialogTitle>
          <DialogDescription>
            Upload <code>MasterCatalog.pplc</code> to resolve poles, insulators, cables and equipment referenced by
            imported <code>.pplx</code> projects. The file is parsed and indexed on the server — unresolved items always
            keep their original PPLX data.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <input
            ref={inputRef}
            type="file"
            accept=".pplc,.xml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void handleFile(f);
            }}
          />
          <button
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-6 rounded-md border border-dashed border-border text-sm hover:bg-accent disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {busy ? "Indexing…" : "Select MasterCatalog.pplc"}
          </button>

          {(busy || status) && (
            <div className="space-y-1">
              <Progress value={progress} />
              <p className="text-xs text-muted-foreground">{status}</p>
            </div>
          )}

          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Indexed catalogs</p>
            {versions.length === 0 ? (
              <p className="text-xs text-muted-foreground">No catalog indexed yet.</p>
            ) : (
              <ul className="space-y-1">
                {versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between text-xs border border-border rounded-md px-2 py-1.5">
                    <span className="flex items-center gap-1.5 truncate">
                      <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span className="truncate">{v.name}</span>
                    </span>
                    <span className="text-muted-foreground shrink-0 ml-2">
                      {v.item_count.toLocaleString()} items · {new Date(v.created_at).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-muted-foreground mt-1">
              The most recently indexed catalog is used when resolving imported projects.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
