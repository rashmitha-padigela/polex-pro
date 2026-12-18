import type { SheetData } from "./model";
import type { SpanClearance } from "@/lib/pointcloud/clearance";
import { unitToFt, type Settings } from "@/lib/pointcloud/store";

/** Read-only projection of the same samples the 3D clearance engine uses. */
export function withTerrainProfiles(data: SheetData, results: SpanClearance[], settings: Settings): SheetData {
  const structures = new Map(data.structures.map(s => [s.id, s]));
  const u = unitToFt(settings);
  const profiles = results.flatMap(r => {
    const alignment = data.alignments.find(a => a.id === r.spanId);
    const from = alignment && structures.get(alignment.fromId), to = alignment && structures.get(alignment.toId);
    if (!from || !to || !Number.isFinite(from.station) || !Number.isFinite(to.station)) return [];
    const n = r.profile.length;
    const first = r.profile[0], last = r.profile[n - 1];
    const length = first && last ? Math.hypot(last.X - first.X, last.Y - first.Y) : 0;
    return [{ spanId: r.spanId, routeId: from.profileRouteId, required_ft: r.required_ft, status: r.status, issues: r.issues,
      points: r.profile.map(p => {
        const t = first && length > 0 ? Math.hypot(p.X - first.X, p.Y - first.Y) / length : 0;
        return { st: from.station + (to.station - from.station) * t, ground: p.ground == null ? null : p.ground * u, cable: p.cable * u };
      }) }];
  });
  return { ...data, terrainProfiles: profiles };
}