// Compares each GPS pole's stated ground elevation with the point-cloud ground
// beneath it, converted to NAVD88 (GEOID18) when the cloud uses ellipsoid heights.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import type { PoleState } from "@/components/pole-designer/types";
import { usePointCloud, unitToM } from "@/lib/pointcloud/store";
import { geoDesignToCloud } from "@/lib/pointcloud/geo";
import { resolveCloudGround, SNAP_DIRECT_RADIUS_M } from "@/lib/pointcloud/snap";
import { resolveCloudCrs } from "@/lib/pointcloud/alignment";
import { cloudVerticalRef, poleVerticalLabel, toNavd88_m } from "@/lib/pointcloud/vertical";
import { getGeoidHeights } from "@/lib/pointcloud/geoid.functions";

type Row = { id: string; name: string; cloud_m: number | null; N_m: number | null; navd_ft: number | null; pole_ft: number | null; poleRef: string; note?: string };
const f = (v: number | null, d = 2) => (v == null ? "—" : v.toFixed(d));

export function VerticalDatumCheck({ poles, onApply }: { poles: PoleState[]; onApply?: (m: Record<string, { ft: number; datum: string }>) => void }) {
  const s = usePointCloud();
  const geoid = useServerFn(getGeoidHeights);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const declared = resolveCloudCrs(s.datasets, s.settings.crs).parsed.verticalDatum;
  const vref = cloudVerticalRef(declared, s.settings.verticalDatum);
  const geo = s.settings.geo;
  if (!geo) return null;

  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const gps = poles.filter((p) => p.gpsLat != null && p.gpsLng != null);
      if (!gps.length) throw new Error("No pole has GPS coordinates.");
      const g = await geoid({ data: { points: gps.slice(0, 50).map((p) => ({ lat: p.gpsLat!, lng: p.gpsLng! })) } });
      const toM = unitToM(s.settings);
      setRows(gps.slice(0, 50).map((p, i) => {
        const c = geoDesignToCloud(geo, p.layoutX_ft, p.layoutZ_ft ?? 0);
        const gr = resolveCloudGround(s.terrain, s.datasets, c.X, c.Y, s.settings, SNAP_DIRECT_RADIUS_M);
        const N = g.results[i]?.N_m ?? null;
        const cloud_m = gr ? gr.z * toM : null;
        const navd = cloud_m == null ? null : toNavd88_m(cloud_m, vref.ref, N);
        return {
          id: p.id, name: p.label || p.id, cloud_m, N_m: N, navd_ft: navd == null ? null : navd / 0.3048,
          pole_ft: p.groundElevation_ft ?? null, poleRef: poleVerticalLabel(p.elevationSource, p.elevationDatum),
          note: !gr ? "No cloud ground under pole" : navd == null ? (vref.ref === "ellipsoid" ? g.results[i]?.message ?? "No geoid height" : "Cloud vertical datum not convertible") : undefined,
        };
      }));
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const usable = rows?.filter((r) => r.navd_ft != null) ?? [];

  return (
    <div className="rounded border border-border p-2 space-y-1.5">
      <div className="font-semibold">Vertical datum</div>
      <div className="text-muted-foreground">Cloud heights: {vref.label}{declared ? " · from file" : s.settings.verticalDatum ? " · your entry" : ""}. Conversion: {vref.ref === "navd88" ? "none needed (NAVD88)" : vref.ref === "ellipsoid" ? "NAVD88 = ellipsoid height − GEOID18 (NOAA NGS)" : "not available — enter NAVD88 or “NAD83 ellipsoid” in the vertical datum field if known"}.</div>
      <button onClick={run} disabled={busy} className="h-6 px-2 rounded border border-border inline-flex items-center gap-1 hover:bg-accent disabled:opacity-50">{busy && <Loader2 className="w-3 h-3 animate-spin" />} Check pole elevations against cloud</button>
      {err && <div className="text-destructive">{err}</div>}
      {rows && (
        <table className="w-full font-mono">
          <thead className="text-muted-foreground"><tr><th className="text-left">Pole</th><th>Cloud (m)</th><th>GEOID18 N</th><th>NAVD88 ft</th><th>Pole ft</th><th>Δ ft</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} title={r.poleRef + (r.note ? ` · ${r.note}` : "")}>
              <td>{r.name}</td><td className="text-right">{f(r.cloud_m, 3)}</td><td className="text-right">{f(r.N_m, 3)}</td>
              <td className="text-right">{f(r.navd_ft)}</td><td className="text-right">{f(r.pole_ft)}</td>
              <td className="text-right">{r.navd_ft != null && r.pole_ft != null ? f(r.pole_ft - r.navd_ft) : r.note ? "!" : "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {rows?.some((r) => r.poleRef.startsWith("EGM96")) && <div className="text-warning-foreground">Google elevations are EGM96 mean sea level, not NAVD88; in the US they typically differ by up to ~1.5 m. Differences above include that.</div>}
      {rows?.some((r) => r.note) && <div className="text-warning-foreground">{rows.filter((r) => r.note).map((r) => `${r.name}: ${r.note}`).join(" · ")}</div>}
      {onApply && usable.length > 0 && (
        <button onClick={() => onApply(Object.fromEntries(usable.map((r) => [r.id, { ft: +r.navd_ft!.toFixed(3), datum: vref.ref === "ellipsoid" ? "NAVD88 (point cloud, GEOID18)" : "NAVD88 (point cloud)" }])))}
          className="h-6 px-2 rounded bg-primary text-primary-foreground">Use cloud ground (NAVD88) for {usable.length} pole elevation(s)</button>
      )}
    </div>
  );
}
