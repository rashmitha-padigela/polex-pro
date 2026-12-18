/** Original schematic profiles, not manufacturer CAD. Outer envelope is exact;
 * unpublished shed/neck/fitting details are visual approximations only.
 * Coordinates are feet, with the mounting endpoint at y=0.
 */
export type InsulatorProfileKind = "porcelain-pin" | "polymer-post" | "porcelain-disc" | "porcelain-spool";
export interface ProfilePoint { x: number; y: number }
export interface InsulatorProfile {
  points: ProfilePoint[];
  lengthFt: number;
  radiusFt: number;
  shedCount: number;
}

export function buildInsulatorProfile(
  kind: InsulatorProfileKind, heightIn: number, diameterIn: number, visualSheds = 6, rodDiameterIn?: number,
): InsulatorProfile {
  if (!Number.isFinite(heightIn) || heightIn <= 0 || !Number.isFinite(diameterIn) || diameterIn <= 0) {
    throw new Error("Insulator length and diameter must be positive finite dimensions");
  }
  const lengthFt = heightIn / 12;
  const radiusFt = diameterIn / 24;
  const shedCount = kind === "porcelain-disc" ? 1 : Math.max(1, Math.min(64, Math.round(Number.isFinite(visualSheds) ? visualSheds : 6)));
  const points: ProfilePoint[] = [];
  const add = (radius: number, y: number) => points.push({ x: radius * radiusFt, y: y * lengthFt });
  if (kind === "porcelain-spool") {
    // Original spool contour: two flanges, recessed conductor groove, axial bore.
    for (const [radius, y] of [[0.22,0],[0.86,0],[1,0.06],[1,0.22],[0.65,0.34],[0.58,0.5],[0.65,0.66],[1,0.78],[1,0.94],[0.86,1],[0.22,1],[0.22,0]]) add(radius, y);
    return { points, lengthFt, radiusFt, shedCount: 1 };
  }
  const slim = kind === "polymer-post";
  const documentedCore = rodDiameterIn !== undefined && Number.isFinite(rodDiameterIn) && rodDiameterIn > 0 && rodDiameterIn <= diameterIn;
  const core = documentedCore ? rodDiameterIn / diameterIn : slim ? 0.18 : kind === "porcelain-disc" ? 0.24 : 0.38;
  // The entire assembly envelope includes the two end fittings.
  add(core, 0.1);
  for (let i = 0; i < shedCount; i++) {
    const bottom = 0.14 + i * 0.7 / shedCount;
    const pitch = 0.7 / shedCount;
    const wide = slim && i % 2 === 1 ? 0.78 : 1;
    add(core, bottom);
    add(wide * 0.92, bottom + pitch * 0.12);
    add(wide, bottom + pitch * 0.2);
    add(wide * 0.97, bottom + pitch * 0.29);
    add(core * 1.15, bottom + pitch * 0.76);
    add(core, bottom + pitch * 0.85);
  }
  add(core, 0.9);
  return { points, lengthFt, radiusFt, shedCount };
}