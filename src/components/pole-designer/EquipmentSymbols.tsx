import type { AttachmentKind } from "./types";

/** Original engineering glyphs, independent of interface icon libraries. */
const paths: Record<string, string> = {
  fuse: "M8 3v18M4 6h8M4 10h8M4 14h8M4 18h8M8 3h9l3 2M18 5v14M8 21h10l2-2M18 7h3M17 18h4",
  arrester: "M12 2v20M7 5h10M5 8h14M5 11h14M4 14h16M4 17h16M8 21h8M9 23h6",
  regulator: "M5 8c0-3 14-3 14 0v12c0 3-14 3-14 0V8M8 2v5M12 1v6M16 2v5M1 10h4M1 13h4M1 16h4M1 19h4M9 13h6v6H9zM11 15h2",
  poletag: "M7 2h10v20H7zM9 5h6M10 8h4M10 11h4M9 15v4M11 15v4M13 15v4M15 15v4",
  transformer: "M5 8c0-3 14-3 14 0v12c0 3-14 3-14 0V8M8 2v5M16 2v5M5 11h14M8 14v5M12 14v5M16 14v5",
  streetlight: "M3 22V10c0-6 5-8 10-8h5M15 2h7v4h-7zM17 7h3M5 22H1",
  riser: "M9 22V6q0-4 5-4h4v3h-4q-2 0-2 2v15M6 11h9M6 17h9",
  groundwire: "M9 2v16h6M6 6h6M6 12h6M15 18v3M11 21h8M13 23h4",
  guy: "M5 2v20M5 5l14 15M16 20h6M17 22h4M9 9l3 3M10 8l3 3",
  crossarm: "M2 10h20v4H2zM6 5v5M12 4v6M18 5v5M12 14v8M5 14l7 6 7-6",
  insulator: "M12 2v20M8 4h8M6 7h12M4 10h16M5 13h14M6 16h12M9 20h6",
  conductor: "M2 5q10 15 20 0M2 9q10 15 20 0M2 13q10 15 20 0",
  bolt: "M3 9h4v6H3zM7 11h14v2H7M10 10v4M13 10v4M16 10v4M19 10v4",
};
export function EquipmentSymbol({ kind, className }: { kind: AttachmentKind; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind] ?? paths.bolt} /></svg>;
}
export const FuseSymbol = (p: { className?: string }) => <EquipmentSymbol kind="fuse" {...p} />;
export const ArresterSymbol = (p: { className?: string }) => <EquipmentSymbol kind="arrester" {...p} />;
export const RegulatorSymbol = (p: { className?: string }) => <EquipmentSymbol kind="regulator" {...p} />;
export const PoleTagSymbol = (p: { className?: string }) => <EquipmentSymbol kind="poletag" {...p} />;