// Runs autoClassify / detectPoles off the main thread so the viewer stays responsive.
import { autoClassify, type AutoParams } from "./auto-classify";
import { detectPoles, type PoleParams } from "./pole-detect";

type Msg = { kind?: "classify"; pos: Float32Array; count: number; params: AutoParams }
  | { kind: "poles"; pos: Float32Array; count: number; params: PoleParams; ground: Uint8Array | null };

self.onmessage = (e: MessageEvent<Msg>) => {
  try {
    const m = e.data;
    const prog = (p: number, stage: string) => self.postMessage({ type: "progress", p, stage });
    if (m.kind === "poles") {
      const g = m.ground;
      const r = detectPoles(m.pos, m.count, m.params, g ? (i) => g[i] === 1 : null, prog);
      (self as unknown as Worker).postMessage({ type: "done", result: r }, [r.poleOf.buffer]);
      return;
    }
    const r = autoClassify(m.pos, m.count, m.params, prog);
    (self as unknown as Worker).postMessage({ type: "done", result: r }, [r.cls.buffer, r.conf.buffer]);
  } catch (err) {
    self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
