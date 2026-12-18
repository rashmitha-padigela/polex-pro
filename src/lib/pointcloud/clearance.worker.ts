import { analyzeSpans } from "./clearance";

self.onmessage = (e: MessageEvent<Parameters<typeof analyzeSpans>>) => {
  try { self.postMessage({ result: analyzeSpans(...e.data) }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : "Terrain clearance calculation failed." }); }
};