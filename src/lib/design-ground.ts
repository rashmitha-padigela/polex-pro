/** Modeled design ground, not a replacement for surveyed LiDAR coverage. */
export function designGroundGeometry(
  poles: { id: string; layoutX_ft: number; layoutZ_ft?: number }[],
  spans: { fromPoleId: string; toPoleId: string }[],
  baseY: (pole: typeof poles[number]) => number,
) {
  const points = poles.filter(p => Number.isFinite(p.layoutX_ft) && Number.isFinite(p.layoutZ_ft ?? 0));
  const margin = 30;
  const xs = points.map(p => p.layoutX_ft), zs = points.map(p => p.layoutZ_ft ?? 0);
  const minX = points.length ? Math.min(...xs) - margin : -400;
  const maxX = points.length ? Math.max(...xs) + margin : 400;
  const minZ = points.length ? Math.min(...zs) - margin : -400;
  const maxZ = points.length ? Math.max(...zs) + margin : 400;
  const vertices: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => vertices.push(...a, ...c, ...b, ...b, ...c, ...d);
  for (const p of points) {
    const x = p.layoutX_ft, z = p.layoutZ_ft ?? 0, y = baseY(p);
    quad([x-margin,y,z-margin], [x+margin,y,z-margin], [x-margin,y,z+margin], [x+margin,y,z+margin]);
  }
  const byId = new Map(points.map(p => [p.id,p]));
  for (const s of spans) {
    const a = byId.get(s.fromPoleId), b = byId.get(s.toPoleId);
    if (!a || !b) continue;
    const dx = b.layoutX_ft-a.layoutX_ft, dz = (b.layoutZ_ft ?? 0)-(a.layoutZ_ft ?? 0), length = Math.hypot(dx,dz);
    if (!length) continue;
    const ox = -dz/length*margin, oz = dx/length*margin;
    quad([a.layoutX_ft+ox,baseY(a),(a.layoutZ_ft ?? 0)+oz], [a.layoutX_ft-ox,baseY(a),(a.layoutZ_ft ?? 0)-oz],
      [b.layoutX_ft+ox,baseY(b),(b.layoutZ_ft ?? 0)+oz], [b.layoutX_ft-ox,baseY(b),(b.layoutZ_ft ?? 0)-oz]);
  }
  return { centerX: (minX+maxX)/2, centerZ: (minZ+maxZ)/2, width: maxX-minX, depth: maxZ-minZ, vertices };
}