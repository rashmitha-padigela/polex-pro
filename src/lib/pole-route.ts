/** Display-only stationing; never sort coordinates or rewrite connectivity. */
export function poleRoute<T extends { id: string; layoutX_ft?: number; layoutZ_ft?: number }>(
  poles: T[], spans: { fromPoleId: string; toPoleId: string }[],
) {
  const byId = new Map(poles.map(p => [p.id, p]));
  const neighbors = new Map(poles.map(p => [p.id, new Set<string>()]));
  for (const s of spans) {
    if (s.fromPoleId === s.toPoleId || !byId.has(s.fromPoleId) || !byId.has(s.toPoleId)) continue;
    neighbors.get(s.fromPoleId)?.add(s.toPoleId);
    neighbors.get(s.toPoleId)?.add(s.fromPoleId);
  }
  const linked = poles.filter(p => (neighbors.get(p.id)?.size ?? 0) > 0);
  const ends = linked.filter(p => neighbors.get(p.id)?.size === 1);
  let ordered = [...poles];
  let issue: string | null = poles.length > 1 && !linked.length
    ? "No connected spans. Connect the poles before generating profile chainage."
    : null;
  if (linked.length) {
    if (linked.length !== poles.length || ends.length !== 2 || linked.some(p => (neighbors.get(p.id)?.size ?? 0) > 2)) {
      issue = "Profile requires one connected, unbranched pole route. Separate disconnected routes, branches or loops before generating chainage.";
    } else {
      const start = ends.find(p => spans.some(s => s.fromPoleId === p.id)) ?? ends[0];
      const chain: T[] = [];
      const visited = new Set<string>();
      let current: T | undefined = start;
      while (current) {
        chain.push(current); visited.add(current.id);
        const nextId: string | undefined = [...(neighbors.get(current.id) ?? [])].find(id => !visited.has(id));
        current = nextId ? byId.get(nextId) : undefined;
      }
      if (chain.length === poles.length) ordered = chain;
      else issue = "Profile requires one connected pole route; disconnected components cannot share invented chainage.";
    }
  }
  let distance = 0;
  const stations = ordered.map((p, i) => {
    if (issue) return Number.NaN;
    const prev = ordered[i - 1];
    if (prev) distance += Math.hypot((p.layoutX_ft ?? 0) - (prev.layoutX_ft ?? 0), (p.layoutZ_ft ?? 0) - (prev.layoutZ_ft ?? 0));
    return distance;
  });
  return { poles: ordered, stations, issue };
}