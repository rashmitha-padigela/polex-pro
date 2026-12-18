import { useState } from "react";
import { ChevronDown, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import type { Bbox, CrsDetails } from "@/lib/crs/api";
import { CrsAreaMap } from "./CrsAreaMap";

interface Props {
  details: CrsDetails | null;
  selectedId: string | null;
  loading: boolean;
  pickMode: boolean;
  pickedBbox: Bbox | null;
  onTogglePickMode: () => void;
  onClearPickedArea: () => void;
  onPickArea: (bbox: Bbox) => void;
}

export function CrsDetailsPanel({
  details,
  selectedId,
  loading,
  pickMode,
  pickedBbox,
  onTogglePickMode,
  onClearPickedArea,
  onPickArea,
}: Props) {
  const [wktOpen, setWktOpen] = useState(false);

  const copyWkt2 = async () => {
    if (!details?.wkt2) return;
    try {
      await navigator.clipboard.writeText(details.wkt2);
      toast.success("Copied WKT2 definition");
    } catch {
      toast.error("Could not copy WKT2 to clipboard");
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">
          Area of Use &amp; Map Filter
        </span>
        <div className="flex items-center gap-1.5">
          {pickedBbox && (
            <button
              type="button"
              onClick={onClearPickedArea}
              className="rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-accent"
            >
              Clear area
            </button>
          )}
          <button
            type="button"
            onClick={onTogglePickMode}
            className={
              pickMode
                ? "rounded border border-red-600 bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white"
                : "rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-accent"
            }
          >
            {pickMode ? "Picking area on map…" : "Pick area on map"}
          </button>
        </div>
      </div>

      <CrsAreaMap
        bbox={details?.area_of_use?.bbox ?? null}
        pickMode={pickMode}
        pickedBbox={pickedBbox}
        onPickArea={onPickArea}
        height={170}
      />

      {loading && (
        <div className="rounded border border-border bg-background p-3 space-y-2 animate-pulse">
          <div className="h-3 w-2/3 rounded bg-muted" />
          <div className="h-3 w-1/2 rounded bg-muted" />
          <div className="h-3 w-3/4 rounded bg-muted" />
        </div>
      )}

      {!loading && details && (
        <div className="rounded border border-border bg-background p-3 space-y-2.5">
          <div className="flex items-start justify-between gap-2 border-b border-border pb-2">
            <div>
              <div className="font-semibold text-foreground">{details.name}</div>
              <div className="text-[11px] text-muted-foreground">
                {details.area_of_use?.name || "Global / Unspecified"}
              </div>
            </div>
            <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-muted">
              {details.id || selectedId}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
            <div>
              <dt className="text-muted-foreground">Projection Method</dt>
              <dd className="font-medium">{details.projection_method || details.type}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Datum</dt>
              <dd className="font-medium">{details.datum || "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Ellipsoid</dt>
              <dd className="font-mono text-[10px]">
                a={details.ellipsoid?.semi_major_m ?? "—"} m · 1/f={details.ellipsoid?.inverse_flattening ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Axis Units</dt>
              <dd className="font-mono text-[10px]">
                {details.axes?.map((a) => `${a.name}: ${a.unit}`).join(", ") || "—"}
              </dd>
            </div>
          </dl>

          {details.parameters && Object.keys(details.parameters).length > 0 && (
            <div className="space-y-1 pt-1 border-t border-border">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Projection Parameters
              </div>
              <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                {Object.entries(details.parameters).map(([k, v]) => (
                  <div key={k} className="rounded bg-muted/50 px-1.5 py-1 flex justify-between gap-2">
                    <span className="truncate text-muted-foreground" title={k}>{k}</span>
                    <span className="shrink-0 text-foreground">
                      {v.value} {v.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-1 border-t border-border">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setWktOpen((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground hover:underline"
              >
                {wktOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                WKT2
              </button>
              <button
                type="button"
                onClick={copyWkt2}
                disabled={!details.wkt2}
                className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px] hover:bg-accent disabled:opacity-50"
              >
                <Copy className="w-3 h-3" /> Copy WKT2
              </button>
            </div>
            {wktOpen && (
              <pre className="mt-1.5 max-h-36 overflow-auto rounded bg-muted p-2 font-mono text-[10px] whitespace-pre-wrap break-all">
                {details.wkt2 || "Not provided by API"}
              </pre>
            )}
          </div>
        </div>
      )}

      {!loading && !details && (
        <div className="rounded border border-dashed border-border p-4 text-center text-[11px] text-muted-foreground">
          Select a coordinate system to inspect its projection parameters, datum, ellipsoid, axis units, and WKT2 definition.
        </div>
      )}
    </div>
  );
}