import type { Attachment } from "./types";

/** Display envelopes only: never used by loading, clearance or exports. */
export const EQUIPMENT_ENVELOPES = {
  fuse: [0.2, 0.7, 0.2], arrester: [0.22, 0.55, 0.22],
  regulator: [0.9, 1.2, 0.9], riser: [0.15, 5, 0.15], poletag: [0.5, 0.35, 0.02],
} as const;
export type EquipmentKind = keyof typeof EQUIPMENT_ENVELOPES;
export function positiveValue(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
/** Approximate visual class variation, not manufacturer envelope dimensions. */
export function equipmentEnvelope(a: Attachment): [number, number, number] {
  const kind = a.kind as EquipmentKind;
  const nominal = EQUIPMENT_ENVELOPES[kind] ?? [0.3, 0.55, 0.3];
  const voltage = positiveValue(a.props.voltage_kV, kind === "fuse" ? 15 : 10);
  const classScale = kind === "fuse" ? Math.sqrt(voltage / 15) : kind === "arrester" ? Math.sqrt(voltage / 10) : 1;
  const measuredFt = (v: unknown, fallback: number) => {
    const n = Number(v); return Number.isFinite(n) && n > 0 ? n / 12 : fallback;
  };
  const kva = positiveValue(a.props.kva, 25);
  const transformerDiameter = Math.max(0.6, Math.min(2.4, 0.55 + Math.cbrt(kva) * 0.17));
  const diameter = positiveValue(a.props.diameter_ft, a.kind === 'transformer' ? measuredFt(a.props.width_in, transformerDiameter) : measuredFt(a.props.width_in, nominal[0]));
  return [
    diameter,
    positiveValue(a.props.height_ft, measuredFt(a.props.height_in, a.kind === 'transformer' ? Math.max(1, Math.min(4.5, diameter * 1.7)) : nominal[1] * classScale)),
    positiveValue(a.props.diameter_ft, measuredFt(a.props.depth_in, a.kind === 'transformer' ? diameter : nominal[2])),
  ];
}
export function equipmentTag(a: Attachment): string {
  return [a.props.ownerCode, a.props.circuitId, a.props.text, a.props.fiberText].filter(v => typeof v === "string" && v.trim()).join("\n") || a.name;
}

/** Rear contact locations of the actual procedural bodies, not the pick envelope. */
export function equipmentMountContacts(a: Attachment, size: [number, number, number]) {
  const [w, h, d] = size;
  if (a.props.shape === 'Box') return [0.25, 0.75].map(y => ({ x: 0, y: y * h, rearZ: -d / 2 }));
  if (a.props.shape === 'Cylinder') return [0.25, 0.75].map(y => ({ x: 0, y: y * h, rearZ: -d / 2 }));
  if (a.props.shape === 'Antenna') return [0.25, 0.75].map(y => ({ x: 0, y: y * h, rearZ: -d / 8 }));
  if (a.kind === "fuse") return [{ x: -0.15 * w, y: 0.45 * h, rearZ: -0.35 * d }];
  if (a.kind === "arrester") return [{ x: 0, y: 0.08 * h, rearZ: -0.35 * d }];
  if (a.kind === "regulator") return [0.22, 0.62].map(y => ({ x: 0, y: y * h, rearZ: -0.30 * d }));
  if (a.kind === "poletag") return [{ x: 0, y: 0.5 * h, rearZ: -0.006 * d }];
  return [0.2, 0.5, 0.8].map(y => ({ x: 0, y: y * h, rearZ: -0.34 * d }));
}

/** Continuous support from the cylindrical face to the real equipment body. */
export function equipmentSupport(radius: number, offset: number, rearZ: number, tangentX = 0) {
  const surfaceZ = Math.sqrt(Math.max(0, radius * radius - tangentX * tangentX)) - offset;
  const endZ = rearZ + 0.015;
  const startZ = Math.min(surfaceZ - 0.015, endZ - 0.015);
  return { centerZ: (startZ + endZ) / 2, length: endZ - startZ, startZ, endZ };
}