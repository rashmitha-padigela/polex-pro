import { useRef } from "react";
import { Download, FileText, Image as ImageIcon, Paperclip, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { PoleMediaAsset } from "./types";
import { createUniqueId } from "@/lib/pole-assembly/asset-operations";

const MAX_ASSET_BYTES = 4 * 1024 * 1024; // 4 MB per attached image/document

interface Props {
  title: string;
  assets: PoleMediaAsset[];
  attachmentId?: string;
  onChange: (nextAllAssets: PoleMediaAsset[]) => void;
  allPoleAssets: PoleMediaAsset[];
}

export function PoleAssetsSection({ title, assets, attachmentId, onChange, allPoleAssets }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);

  const visible = attachmentId
    ? assets.filter((a) => a.attachmentId === attachmentId)
    : assets.filter((a) => !a.attachmentId);

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const added: PoleMediaAsset[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_ASSET_BYTES) {
        toast.error(`${file.name} exceeds the 4 MB attachment limit.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Could not read file."));
        reader.readAsDataURL(file);
      });
      const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      added.push({
        id: createUniqueId(),
        kind: isImage ? "image" : "document",
        name: file.name,
        mimeType: file.type || (isImage ? "image/jpeg" : "application/octet-stream"),
        sizeBytes: file.size,
        dataUrl,
        ...(attachmentId ? { attachmentId } : {}),
        category: isImage ? (attachmentId ? "equipment" : "inspection") : "document",
        addedAt: new Date().toISOString(),
      });
    }
    if (added.length) {
      onChange([...allPoleAssets, ...added]);
      toast.success(`Attached ${added.length} file${added.length > 1 ? "s" : ""} — travels on Copy & Move.`);
    }
  };

  const removeAsset = (id: string) => {
    onChange(allPoleAssets.filter((a) => a.id !== id));
  };

  const downloadAsset = (asset: PoleMediaAsset) => {
    if (!asset.dataUrl) {
      toast.info("This asset references cloud storage and will stay linked on Copy/Move.");
      return;
    }
    const a = document.createElement("a");
    a.href = asset.dataUrl;
    a.download = asset.name;
    a.click();
  };

  return (
    <div className="mt-3 rounded-md border border-border p-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title} ({visible.length})
        </span>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px] font-medium hover:bg-accent"
        >
          <Paperclip className="w-3 h-3" /> Attach
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
          className="hidden"
          onChange={(e) => { void handleFiles(e.target.files); e.target.value = ""; }}
        />
      </div>
      {visible.length === 0 ? (
        <p className="text-[10px] text-muted-foreground">
          No images or documents attached yet. Attached files stay linked during Copy, Move, and Clone.
        </p>
      ) : (
        <ul className="space-y-1 max-h-36 overflow-y-auto">
          {visible.map((asset) => (
            <li key={asset.id} className="flex items-center gap-2 rounded border border-border bg-muted/20 p-1 text-[11px]">
              {asset.kind === "image" && asset.dataUrl ? (
                <img src={asset.dataUrl} alt={asset.name} className="w-8 h-8 rounded object-cover shrink-0 border border-border" />
              ) : (
                <span className="grid place-items-center w-8 h-8 rounded bg-muted shrink-0 text-muted-foreground">
                  {asset.kind === "image" ? <ImageIcon className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" title={asset.name}>{asset.name}</div>
                <div className="text-[9px] text-muted-foreground">
                  {asset.kind === "image" ? "Image" : "Document"}
                  {asset.sizeBytes ? ` · ${(asset.sizeBytes / 1024).toFixed(0)} KB` : ""}
                </div>
              </div>
              <button type="button" onClick={() => downloadAsset(asset)} title="Download" aria-label={`Download ${asset.name}`} className="p-1 text-muted-foreground hover:text-foreground">
                <Download className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => removeAsset(asset.id)} title="Remove" aria-label={`Remove ${asset.name}`} className="p-1 text-muted-foreground hover:text-destructive">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}