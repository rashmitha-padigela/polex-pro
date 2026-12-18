import { poleRoute } from "@/lib/pole-route";
import type { CrossingClearance } from "./crossings";

/** Display the crossing section at the active route station, not fabricated chainage on the other route. */
export function profileCrossingStations(c: Pick<CrossingClearance, "upperStation_ft" | "lowerStation_ft">) {
  const upper = Number.isFinite(c.upperStation_ft) ? c.upperStation_ft : null;
  const lower = Number.isFinite(c.lowerStation_ft) ? c.lowerStation_ft : null;
  const active = upper ?? lower;
  if (active == null) return null;
  return { upper: upper ?? active, lower: lower ?? active, projected: upper == null || lower == null };
}

/** Connected components only: a plan crossing is not a junction. */
export function profileRoutes<T extends { id: string; label?: string }>(
  poles: T[], spans: { fromPoleId: string; toPoleId: string }[],
) {
  const byId = new Map(poles.map(p => [p.id, p]));
  const neighbors = new Map(poles.map(p => [p.id, new Set<string>()]));
  for (const span of spans) {
    if (span.fromPoleId === span.toPoleId || !byId.has(span.fromPoleId) || !byId.has(span.toPoleId)) continue;
    neighbors.get(span.fromPoleId)?.add(span.toPoleId);
    neighbors.get(span.toPoleId)?.add(span.fromPoleId);
  }
  const visited = new Set<string>();
  return poles.flatMap(pole => {
    if (visited.has(pole.id) || !neighbors.get(pole.id)?.size) return [];
    const ids = new Set<string>();
    const queue = [pole.id];
    while (queue.length) {
      const id = queue.pop();
      if (!id || ids.has(id)) continue;
      ids.add(id); visited.add(id);
      queue.push(...(neighbors.get(id) ?? []));
    }
    const component = poles.filter(p => ids.has(p.id));
    const route = poleRoute(component, spans);
    const first = route.poles[0], last = route.poles.at(-1);
    return [{ id: pole.id, poleIds: [...ids], issue: route.issue,
      label: `${first?.label || first?.id || ""} → ${last?.label || last?.id || ""}` }];
  });
}