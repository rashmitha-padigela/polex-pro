export interface StructureImage { dataUrl: string; width: number; height: number }
type Capture = (poleId: string) => StructureImage | null;
let renderer: Capture | undefined;
export function registerStructureCapture(capture: Capture) { renderer = capture; return () => { if (renderer === capture) renderer = undefined; }; }
export function captureStructure(poleId: string): StructureImage | null {
  try { return renderer?.(poleId) ?? null; } catch { return null; }
}