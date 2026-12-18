import { useMemo } from "react";
import { cloudToDesign, effectiveOrigin, unitToFt, usePointCloud } from "@/lib/pointcloud/store";

/** Shared read-only TIN/contour overlay; coordinate projection belongs to the existing canvas. */
export function TerrainPlanLayer({ project }: { project: (x: number, z: number) => [number, number] }) {
  const state = usePointCloud(); const t = state.terrain; const o = effectiveOrigin(state); const u = unitToFt(state.settings);
  const geometry = useMemo(() => {
    if (!t?.tin || !o) return null;
    const vertices = Array.from({ length: t.tin.xyz.length / 3 }, (_, i) => {
      const p = cloudToDesign(o, u, t.tin?.xyz[i * 3] ?? 0, t.tin?.xyz[i * 3 + 1] ?? 0, t.tin?.xyz[i * 3 + 2] ?? 0);
      return { x: p.x, z: p.z };
    });
    const contours: { x: number; z: number }[] = [];
    for (let k = 0; k < (t.contours?.length ?? 0); k += 3) {
      const p = cloudToDesign(o, u, t.contours?.[k] ?? 0, t.contours?.[k + 1] ?? 0, t.contours?.[k + 2] ?? 0);
      contours.push(p);
    }
    return { vertices, contours };
  }, [t, o?.x, o?.y, o?.z, o?.rot, o?.geo, u]);
  if (!geometry || !t?.tin || !state.settings.groundOn) return null;
  const paths: string[] = [];
  if (state.settings.groundMeshVisible || state.settings.tinEdgesVisible) {
    for (let k = 0; k < t.tin.triangles.length; k += 3) {
      const points = [0, 1, 2].flatMap(j => {
        const p = geometry.vertices[t.tin?.triangles[k + j] ?? -1];
        if (!p) return [];
        const xy = project(p.x, p.z);
        return Number.isFinite(xy[0]) && Number.isFinite(xy[1]) ? [xy] : [];
      });
      if (points.length === 3) paths.push(`M${points.map(p => p.join(",")).join("L")}Z`);
    }
  }
  const contours: string[] = [];
  if (state.settings.contoursVisible) {
    for (let i = 0; i < geometry.contours.length; i += 2) {
      const a = geometry.contours[i], b = geometry.contours[i + 1];
      if (!a || !b) continue;
      const pa = project(a.x, a.z), pb = project(b.x, b.z);
      if (Number.isFinite(pa[0]) && Number.isFinite(pa[1]) && Number.isFinite(pb[0]) && Number.isFinite(pb[1])) {
        contours.push(`M${pa.join(",")}L${pb.join(",")}`);
      }
    }
  }
  return <g aria-label="Terrain plan overlay" pointerEvents="none">
    {paths.length > 0 && <path d={paths.join("")} fill={state.settings.groundMeshVisible ? "var(--primary)" : "none"} fillOpacity={state.settings.groundOpacity * 0.15} stroke={state.settings.tinEdgesVisible ? "var(--muted-foreground)" : "none"} strokeWidth={0.5} />}
    {contours.length > 0 && <path d={contours.join("")} fill="none" stroke="var(--primary)" strokeWidth={0.8} />}
  </g>;
}