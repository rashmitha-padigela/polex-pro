import { buildGroundSurface } from "./terrain-build";

self.onmessage = (e: MessageEvent<{ xs: Float64Array; ys: Float64Array; zs: Float64Array; cell: number | null; maxEdge: number | null; contourInterval: number }>) => {
  try {
    const { xs, ys, zs, cell, maxEdge, contourInterval } = e.data;
    self.postMessage({ terrain: buildGroundSurface(xs, ys, zs, cell, maxEdge, contourInterval) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Surface calculation failed." });
  }
};