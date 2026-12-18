// Live PDF preview for the NESC report. Re-renders the embedded document
// whenever the caller signals that inputs (AUTO/MANUAL choices) changed, and
// exposes a manual "Regenerate report" action plus download.
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface PdfPreviewModalProps {
  open: boolean;
  onClose: () => void;
  /** Builds the current report. Called on open, on watchKey change, and on demand. */
  build: () => Blob;
  /** Serialized snapshot of the inputs — a change triggers an automatic refresh. */
  watchKey: string;
  title?: string;
  fileName?: string;
}

export function PdfPreviewModal({ open, onClose, build, watchKey, title = "NESC report preview", fileName }: PdfPreviewModalProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stamp, setStamp] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const urlRef = useRef<string | null>(null);

  const regenerate = useCallback(() => {
    setBusy(true);
    try {
      const blob = build();
      const next = URL.createObjectURL(blob);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = next;
      setUrl(next);
      setStamp(new Date());
      setError(null);
    } catch (e) {
      setError((e as Error).message || "Failed to build the report");
    } finally {
      setBusy(false);
    }
  }, [build]);

  // Rebuild on open and whenever the watched inputs change.
  useEffect(() => {
    if (!open) return;
    regenerate();
  }, [open, watchKey, regenerate]);

  // Release the blob URL when the modal closes / unmounts.
  useEffect(() => {
    if (open) return;
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
    setUrl(null);
    setStamp(null);
  }, [open]);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-background/80 backdrop-blur-sm p-4">
      <div className="flex h-full w-full max-w-5xl flex-col rounded-xl border border-border bg-surface shadow-elevation-1">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          <span className="text-[11px] text-muted-foreground">
            {busy ? "Rendering…" : stamp ? `Updated ${stamp.toLocaleTimeString()}` : ""}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={regenerate}
              disabled={busy}
              className={cn("rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50")}
            >
              Regenerate report
            </button>
            <a
              href={url ?? undefined}
              download={fileName ?? `nesc-report-${Date.now()}.pdf`}
              className={cn("rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary-hover",
                !url && "pointer-events-none opacity-50")}
            >
              Download
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent"
            >
              Close
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 p-3">
          {error ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">{error}</div>
          ) : url ? (
            <iframe key={url} src={url} title={title} className="h-full w-full rounded-md border border-border bg-muted" />
          ) : (
            <div className="grid h-full place-items-center text-xs text-muted-foreground">Building report…</div>
          )}
        </div>
      </div>
    </div>
  );
}

export default PdfPreviewModal;
