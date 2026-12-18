import { AlertTriangle, CheckCircle2, Info, Upload } from "lucide-react";
import type { ScaleFactorResponse, TransformResponse } from "@/lib/crs/api";
import { cn } from "@/lib/utils";

interface Props {
  result: TransformResponse;
  scaleFactor?: ScaleFactorResponse | null;
  outsideBboxCount?: number;
  redProceeded?: boolean;
  onUploadGrid?: () => void;
  onProceedAnyway?: () => void;
}

export function TransformWarningsBanner({
  result,
  scaleFactor,
  outsideBboxCount = 0,
  redProceeded = false,
  onUploadGrid,
  onProceedAnyway,
}: Props) {
  const redWarnings = result.warnings.filter((w) => w.level.toLowerCase() === "red");
  const otherWarnings = result.warnings.filter((w) => w.level.toLowerCase() !== "red");
  const combinedScale =
    scaleFactor != null ? (scaleFactor.meridional_scale + scaleFactor.parallel_scale) / 2 : null;

  return (
    <div className="space-y-2 text-xs">
      {/* Blocking red warning banner — NEVER hidden */}
      {redWarnings.length > 0 && (
        <div
          role="alert"
          className="rounded-md border-2 border-red-600 bg-red-600/10 p-3 space-y-2"
        >
          <div className="flex items-start gap-2 text-red-700 dark:text-red-400 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div>Grid Shift File Required for Full Accuracy</div>
              {redWarnings.map((w, i) => (
                <p key={i} className="text-[11px] font-normal text-foreground">
                  {w.message}
                </p>
              ))}
            </div>
          </div>
          {!redProceeded ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {onUploadGrid && (
                <button
                  type="button"
                  onClick={onUploadGrid}
                  className="inline-flex items-center gap-1.5 rounded bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                >
                  <Upload className="w-3 h-3" /> Upload grid file
                </button>
              )}
              {onProceedAnyway && (
                <button
                  type="button"
                  onClick={onProceedAnyway}
                  className="rounded border border-red-600/50 bg-background px-2.5 py-1 text-[11px] font-medium text-red-700 dark:text-red-300 hover:bg-red-600/10"
                >
                  Proceed anyway
                </button>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              Proceeded without missing grid file — reduced accuracy acknowledged and logged.
            </div>
          )}
        </div>
      )}

      {/* Non-red warnings */}
      {otherWarnings.map((w, i) => (
        <div
          key={i}
          className={cn(
            "flex items-start gap-2 rounded border px-2.5 py-1.5 text-[11px]",
            w.level.toLowerCase() === "yellow" || w.level.toLowerCase() === "amber"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
              : "border-border bg-muted/60 text-muted-foreground",
          )}
        >
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{w.message}</span>
        </div>
      ))}

      {outsideBboxCount > 0 && (
        <div className="flex items-start gap-2 rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            {outsideBboxCount} coordinate{outsideBboxCount === 1 ? "" : "s"} fall outside the selected CRS area of use bounding box.
          </span>
        </div>
      )}

      {/* Operation metadata + scale factor summary */}
      <div className="rounded border border-border bg-muted/40 px-2.5 py-2 space-y-1 text-[11px]">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>Operation: {result.operation.description || "Coordinate transformation"}</span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground font-mono text-[10px]">
          <span>
            Accuracy: {result.operation.accuracy_m != null ? `${result.operation.accuracy_m} m` : "unknown"}
          </span>
          {result.operation.grids_needed.length > 0 && (
            <span>Grids: {result.operation.grids_needed.join(", ")}</span>
          )}
          {combinedScale != null && (
            <span>Combined scale factor: {combinedScale.toFixed(8)}</span>
          )}
          {scaleFactor != null && (
            <span>Convergence: {scaleFactor.meridian_convergence_deg.toFixed(6)}°</span>
          )}
        </div>
      </div>
    </div>
  );
}