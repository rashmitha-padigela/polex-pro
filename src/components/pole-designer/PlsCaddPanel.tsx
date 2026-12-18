// PLS-CADD imported-asset browser: import summary, per-type layer toggles,
// the original KMZ folder hierarchy (expand/collapse) and an inspector showing
// every attribute preserved from the source file.

import { useMemo, useState } from "react";
import {
  ChevronRight, ChevronDown, Eye, EyeOff, AlertTriangle, FileWarning, ListTree, Info,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PLS_ASSET_TYPES, PLS_TYPE_COLORS, PLS_TYPE_LABELS,
  type PlsAsset, type PlsAssetType, type PlsCaddModel, type PlsNode,
} from "@/lib/importers/plscadd";

interface Props {
  model: PlsCaddModel;
  visibleTypes: Set<PlsAssetType>;
  onToggleType: (t: PlsAssetType) => void;
  selectedAssetId: string | null;
  onSelectAsset: (id: string | null) => void;
}

export function PlsCaddPanel({ model, visibleTypes, onToggleType, selectedAssetId, onSelectAsset }: Props) {
  const [tab, setTab] = useState<"layers" | "tree" | "report">("layers");
  const byId = useMemo(() => new Map(model.assets.map((a) => [a.id, a])), [model.assets]);
  const selected = selectedAssetId ? byId.get(selectedAssetId) ?? null : null;
  const counts = model.report.counts;
  const errors = model.report.issues.filter((i) => i.level === "error");
  const warnings = model.report.issues.filter((i) => i.level !== "error");

  return (
    <div className="rounded-lg border border-border bg-background">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        {([["layers", "Layers", Eye], ["tree", "Hierarchy", ListTree], ["report", "Report", Info]] as const).map(
          ([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium border transition",
                tab === id ? "border-primary bg-primary text-primary-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="w-3 h-3" /> {label}
            </button>
          ),
        )}
        <span className="ml-auto text-[10px] text-muted-foreground">{model.report.totalAssets} objects</span>
      </div>

      {tab === "layers" && (
        <div className="p-2 space-y-1 max-h-64 overflow-auto">
          {PLS_ASSET_TYPES.filter((t) => counts[t] > 0).map((t) => {
            const on = visibleTypes.has(t);
            return (
              <button
                key={t}
                onClick={() => onToggleType(t)}
                className="w-full flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-accent text-left"
              >
                {on ? <Eye className="w-3.5 h-3.5 text-primary" /> : <EyeOff className="w-3.5 h-3.5 text-muted-foreground" />}
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: PLS_TYPE_COLORS[t] }} />
                <span className={cn("font-medium", !on && "text-muted-foreground line-through")}>{PLS_TYPE_LABELS[t]}</span>
                <span className="ml-auto tabular-nums text-muted-foreground">{counts[t]}</span>
              </button>
            );
          })}
        </div>
      )}

      {tab === "tree" && (
        <div className="p-1 max-h-64 overflow-auto">
          {model.tree.map((n) => (
            <TreeNode key={n.id} node={n} depth={0} selectedAssetId={selectedAssetId} onSelectAsset={onSelectAsset} />
          ))}
        </div>
      )}

      {tab === "report" && (
        <div className="p-2 space-y-2 max-h-64 overflow-auto text-[11px]">
          <div className="font-semibold text-xs">KMZ import complete</div>
          <div className="grid grid-cols-2 gap-1">
            {PLS_ASSET_TYPES.filter((t) => counts[t] > 0).map((t) => (
              <Row key={t} k={PLS_TYPE_LABELS[t]} v={counts[t]} />
            ))}
            <Row k="3D models loaded" v={model.report.modelsLoaded} />
            <Row k="Missing resources" v={model.report.missingResources.length} />
            <Row k="KML files" v={model.report.kmlFiles.length} />
            <Row k="Geometries" v={model.report.geometries} />
          </div>
          {!!model.report.missingResources.length && (
            <div className="rounded border border-warning/40 bg-warning/5 p-2">
              <div className="flex items-center gap-1 font-medium"><FileWarning className="w-3 h-3" /> Missing resources</div>
              <ul className="list-disc pl-4 mt-1 text-muted-foreground">
                {model.report.missingResources.slice(0, 20).map((r) => <li key={r}>{r}</li>)}
              </ul>
            </div>
          )}
          <IssueList title={`Errors (${errors.length})`} items={errors.map((i) => i.message)} tone="error" />
          <IssueList title={`Warnings (${warnings.length})`} items={warnings.map((i) => i.message)} tone="warn" />
          {!!Object.keys(model.project).length && (
            <details className="rounded border border-border p-2">
              <summary className="cursor-pointer font-medium">Project information</summary>
              <div className="mt-1 space-y-0.5">
                {Object.entries(model.project).map(([k, v]) => <Row key={k} k={k} v={String(v)} />)}
              </div>
            </details>
          )}
        </div>
      )}

      {selected && <Inspector asset={selected} parent={selected.parentAssetId ? byId.get(selected.parentAssetId) : undefined} />}
    </div>
  );
}

function TreeNode({
  node, depth, selectedAssetId, onSelectAsset,
}: { node: PlsNode; depth: number; selectedAssetId: string | null; onSelectAsset: (id: string | null) => void }) {
  const [open, setOpen] = useState(depth < 1);
  const hasKids = node.children.length > 0;
  const isSelected = node.assetId != null && node.assetId === selectedAssetId;
  return (
    <div>
      <div
        className={cn("flex items-center gap-1 rounded px-1 py-0.5 text-[11px] cursor-pointer hover:bg-accent",
          isSelected && "bg-primary/15 ring-1 ring-primary/40")}
        style={{ paddingLeft: 4 + depth * 10 }}
        onClick={() => {
          if (node.kind === "asset" && node.assetId) onSelectAsset(node.assetId);
          if (hasKids) setOpen((o) => !o);
        }}
      >
        {hasKids ? (open ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />)
          : <span className="w-3 shrink-0" />}
        {node.assetType && (
          <span className="w-2 h-2 rounded-sm shrink-0" style={{ background: PLS_TYPE_COLORS[node.assetType] }} />
        )}
        <span className="truncate">{node.name || "(unnamed)"}</span>
        {node.kind === "folder" && <span className="ml-auto text-muted-foreground tabular-nums">{node.assetCount}</span>}
      </div>
      {open && hasKids && node.children.map((c) => (
        <TreeNode key={c.id} node={c} depth={depth + 1} selectedAssetId={selectedAssetId} onSelectAsset={onSelectAsset} />
      ))}
    </div>
  );
}

function Inspector({ asset, parent }: { asset: PlsAsset; parent?: PlsAsset }) {
  const c = asset.centroid;
  return (
    <div className="border-t border-border p-2 space-y-1 text-[11px] max-h-72 overflow-auto">
      <div className="flex items-center gap-2">
        <span className="w-2.5 h-2.5 rounded-sm" style={{ background: PLS_TYPE_COLORS[asset.type] }} />
        <span className="font-semibold text-xs truncate">{asset.name || "(unnamed)"}</span>
        <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[10px]">{PLS_TYPE_LABELS[asset.type]}</span>
      </div>
      <Row k="External CAD ID" v={asset.sourceId ?? "—"} />
      <Row k="Parent structure" v={asset.parentStructure ?? "—"} />
      {parent && <Row k="Parent asset" v={parent.name} />}
      <Row k="Latitude" v={c ? c[1].toFixed(9) : "—"} />
      <Row k="Longitude" v={c ? c[0].toFixed(9) : "—"} />
      <Row k="Elevation (m)" v={asset.minAltitude != null ? `${asset.minAltitude.toFixed(3)} – ${(asset.maxAltitude ?? asset.minAltitude).toFixed(3)}` : "—"} />
      <Row k="Altitude mode" v={asset.altitudeMode ?? "—"} />
      <Row k="Geometry" v={asset.geometries.map((g) => g.kind).join(", ") || "—"} />
      <Row k="Folder path" v={asset.folderPath.join(" / ") || "—"} />
      {asset.description && (
        <details className="rounded border border-border p-1.5">
          <summary className="cursor-pointer font-medium">Description</summary>
          <div className="mt-1 whitespace-pre-wrap text-muted-foreground">{asset.description}</div>
        </details>
      )}
      {!!Object.keys(asset.attributes).length && (
        <details open className="rounded border border-border p-1.5">
          <summary className="cursor-pointer font-medium">Attributes ({Object.keys(asset.attributes).length})</summary>
          <div className="mt-1 space-y-0.5">
            {Object.entries(asset.attributes).map(([k, v]) => <Row key={k} k={k} v={fmt(v)} />)}
          </div>
        </details>
      )}
      {!!asset.resources.length && (
        <details className="rounded border border-border p-1.5">
          <summary className="cursor-pointer font-medium">Resources ({asset.resources.length})</summary>
          <div className="mt-1 space-y-0.5">
            {asset.resources.map((r, i) => (
              <Row key={i} k={`${r.kind}`} v={`${r.href}${r.resolved ? "" : " (missing)"}`} />
            ))}
          </div>
        </details>
      )}
      {!!Object.keys(asset.raw.unknownElements ?? {}).length && (
        <details className="rounded border border-border p-1.5">
          <summary className="cursor-pointer font-medium">
            Raw source elements ({Object.keys(asset.raw.unknownElements ?? {}).length})
          </summary>
          <pre className="mt-1 whitespace-pre-wrap break-all text-[10px] text-muted-foreground">
            {Object.entries(asset.raw.unknownElements ?? {}).map(([tag, xml]) => `${tag}: ${xml.slice(0, 400)}`).join("\n\n")}
          </pre>
        </details>
      )}
    </div>
  );
}

function IssueList({ title, items, tone }: { title: string; items: string[]; tone: "error" | "warn" }) {
  if (!items.length) return null;
  return (
    <details className={cn("rounded border p-2", tone === "error" ? "border-destructive/40 bg-destructive/5" : "border-border")}>
      <summary className="cursor-pointer font-medium flex items-center gap-1">
        <AlertTriangle className={cn("w-3 h-3", tone === "error" ? "text-destructive" : "text-warning")} /> {title}
      </summary>
      <ul className="list-disc pl-4 mt-1 text-muted-foreground space-y-0.5">
        {items.slice(0, 50).map((m, i) => <li key={i}>{m}</li>)}
      </ul>
    </details>
  );
}

function Row({ k, v }: { k: string; v: string | number }) {
  return (
    <div className="flex gap-2">
      <span className="text-muted-foreground min-w-[92px] shrink-0 truncate">{k}</span>
      <span className="font-medium break-all">{v}</span>
    </div>
  );
}

function fmt(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object") try { return JSON.stringify(v); } catch { return String(v); }
  return String(v);
}
