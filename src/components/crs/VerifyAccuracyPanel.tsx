import { useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { transformPoints, type CrsHealth, type TransformResponse } from "@/lib/crs/api";
import { metersToFeetExact } from "@/lib/crs/units";
import { TransformWarningsBanner } from "./TransformWarningsBanner";

interface Props {
  defaultSourceCrs: string;
  defaultTargetCrs: string;
  usSurveyFoot: boolean;
  health: CrsHealth | null;
}

const PASS_THRESHOLD_M = 0.001;

export function VerifyAccuracyPanel({
  defaultSourceCrs,
  defaultTargetCrs,
  usSurveyFoot,
  health,
}: Props) {
  const [sourceCrs, setSourceCrs] = useState(defaultSourceCrs);
  const [targetCrs, setTargetCrs] = useState(defaultTargetCrs);
  const [srcX, setSrcX] = useState("");
  const [srcY, setSrcY] = useState("");
  const [expectedX, setExpectedX] = useState("");
  const [expectedY, setExpectedY] = useState("");
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState<TransformResponse | null>(null);
  const [residual, setResidual] = useState<{
    computedX: number;
    computedY: number;
    dx: number;
    dy: number;
    distM: number;
    distFt: number;
    pass: boolean;
  } | null>(null);

  const runVerify = async () => {
    const sx = Number(srcX);
    const sy = Number(srcY);
    const ex = Number(expectedX);
    const ey = Number(expectedY);
    if (!sourceCrs.trim() || !targetCrs.trim()) {
      toast.error("Enter both Source CRS and Target CRS.");
      return;
    }
    if (![sx, sy, ex, ey].every(Number.isFinite)) {
      toast.error("Enter valid numeric source and expected target coordinates.");
      return;
    }
    setBusy(true);
    try {
      const res = await transformPoints({
        source_crs: sourceCrs.trim(),
        target_crs: targetCrs.trim(),
        points: [[sx, sy]],
      });
      setResponse(res);
      const pt = res.points[0];
      if (!pt) throw new Error("CRS API returned no transformed point.");
      const dx = pt[0] - ex;
      const dy = pt[1] - ey;
      const distM = Math.hypot(dx, dy);
      const distFt = metersToFeetExact(distM, usSurveyFoot);
      setResidual({
        computedX: pt[0],
        computedY: pt[1],
        dx,
        dy,
        distM,
        distFt,
        pass: distM <= PASS_THRESHOLD_M,
      });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    "w-full rounded border border-border bg-background px-2 py-1 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600";

  return (
    <div className="space-y-3 text-xs">
      <div className="text-muted-foreground">
        Enter a known control point in the source and target CRS. Residual is checked against the{" "}
        <span className="font-mono font-medium text-foreground">0.001 m</span> engineering threshold.
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div className="rounded border border-border bg-muted/40 p-2.5 space-y-2">
          <div className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">Source Control Point</div>
          <label className="block space-y-1">
            <span>Source CRS</span>
            <input value={sourceCrs} onChange={(e) => setSourceCrs(e.target.value)} placeholder="e.g. EPSG:4326" className={inputClass} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span>Latitude / Northing</span>
              <input value={srcY} onChange={(e) => setSrcY(e.target.value)} placeholder="29.7604" className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span>Longitude / Easting</span>
              <input value={srcX} onChange={(e) => setSrcX(e.target.value)} placeholder="-95.3698" className={inputClass} />
            </label>
          </div>
        </div>

        <div className="rounded border border-border bg-muted/40 p-2.5 space-y-2">
          <div className="font-semibold text-[11px] uppercase tracking-wide text-muted-foreground">Expected Target Point</div>
          <label className="block space-y-1">
            <span>Target CRS</span>
            <input value={targetCrs} onChange={(e) => setTargetCrs(e.target.value)} placeholder="e.g. EPSG:2278" className={inputClass} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span>Expected Latitude / Northing</span>
              <input value={expectedY} onChange={(e) => setExpectedY(e.target.value)} placeholder="13844200.000" className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span>Expected Longitude / Easting</span>
              <input value={expectedX} onChange={(e) => setExpectedX(e.target.value)} placeholder="3116180.000" className={inputClass} />
            </label>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={runVerify}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded bg-blue-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Verify Control Point
        </button>
        {health && (
          <span className="ml-auto text-[10px] font-mono text-muted-foreground">
            Verified against PROJ {health.proj_version} / EPSG {health.epsg_version}
          </span>
        )}
      </div>

      {residual && (
        <div className="rounded border border-border bg-background p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold">Control Point Residual</span>
            <span
              className={
                residual.pass
                  ? "inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white"
                  : "inline-flex items-center gap-1 rounded bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white"
              }
            >
              {residual.pass ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
              {residual.pass ? "PASS (≤ 0.001 m)" : "FAIL (> 0.001 m)"}
            </span>
          </div>
          <div className="grid sm:grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="rounded bg-muted/50 px-2 py-1.5">
              Computed Latitude / Northing: {residual.computedY.toFixed(6)}
            </div>
            <div className="rounded bg-muted/50 px-2 py-1.5">
              Computed Longitude / Easting: {residual.computedX.toFixed(6)}
            </div>
            <div className="rounded bg-muted/50 px-2 py-1.5">
              Residual (m): {residual.distM.toFixed(6)} m
            </div>
            <div className="rounded bg-muted/50 px-2 py-1.5">
              Residual ({usSurveyFoot ? "ftUS" : "ft"}): {residual.distFt.toFixed(6)} {usSurveyFoot ? "ftUS" : "ft"}
            </div>
          </div>
        </div>
      )}

      {response && <TransformWarningsBanner result={response} />}
    </div>
  );
}