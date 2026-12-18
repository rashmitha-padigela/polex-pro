import * as THREE from "three";

export type ViewCubeZoneKind = "face" | "edge" | "corner";

export interface ViewCubeZoneDef {
  id: string;
  label: string;
  kind: ViewCubeZoneKind;
  /** Axis signs in ENU Z-up (+X=East/RIGHT, +Y=North/BACK, +Z=Up/TOP). */
  sx: -1 | 0 | 1;
  sy: -1 | 0 | 1;
  sz: -1 | 0 | 1;
  /** Normalized view direction d (from target toward camera). */
  direction: THREE.Vector3;
}

const RAW_ZONES: Array<Omit<ViewCubeZoneDef, "direction">> = [
  // 6 Faces
  { id: "TOP", label: "TOP", kind: "face", sx: 0, sy: 0, sz: 1 },
  { id: "BOTTOM", label: "BOTTOM", kind: "face", sx: 0, sy: 0, sz: -1 },
  { id: "FRONT", label: "FRONT", kind: "face", sx: 0, sy: -1, sz: 0 },
  { id: "BACK", label: "BACK", kind: "face", sx: 0, sy: 1, sz: 0 },
  { id: "LEFT", label: "LEFT", kind: "face", sx: -1, sy: 0, sz: 0 },
  { id: "RIGHT", label: "RIGHT", kind: "face", sx: 1, sy: 0, sz: 0 },

  // 12 Edges (4 vertical, 4 top, 4 bottom)
  { id: "FRONT-RIGHT", label: "FRONT-RIGHT", kind: "edge", sx: 1, sy: -1, sz: 0 },
  { id: "FRONT-LEFT", label: "FRONT-LEFT", kind: "edge", sx: -1, sy: -1, sz: 0 },
  { id: "BACK-RIGHT", label: "BACK-RIGHT", kind: "edge", sx: 1, sy: 1, sz: 0 },
  { id: "BACK-LEFT", label: "BACK-LEFT", kind: "edge", sx: -1, sy: 1, sz: 0 },
  { id: "TOP-FRONT", label: "TOP-FRONT", kind: "edge", sx: 0, sy: -1, sz: 1 },
  { id: "TOP-BACK", label: "TOP-BACK", kind: "edge", sx: 0, sy: 1, sz: 1 },
  { id: "TOP-LEFT", label: "TOP-LEFT", kind: "edge", sx: -1, sy: 0, sz: 1 },
  { id: "TOP-RIGHT", label: "TOP-RIGHT", kind: "edge", sx: 1, sy: 0, sz: 1 },
  { id: "BOTTOM-FRONT", label: "BOTTOM-FRONT", kind: "edge", sx: 0, sy: -1, sz: -1 },
  { id: "BOTTOM-BACK", label: "BOTTOM-BACK", kind: "edge", sx: 0, sy: 1, sz: -1 },
  { id: "BOTTOM-LEFT", label: "BOTTOM-LEFT", kind: "edge", sx: -1, sy: 0, sz: -1 },
  { id: "BOTTOM-RIGHT", label: "BOTTOM-RIGHT", kind: "edge", sx: 1, sy: 0, sz: -1 },

  // 8 Corners (4 upper ISO + 4 lower ISO)
  { id: "SW-ISO", label: "SW ISO", kind: "corner", sx: -1, sy: -1, sz: 1 },
  { id: "SE-ISO", label: "SE ISO", kind: "corner", sx: 1, sy: -1, sz: 1 },
  { id: "NE-ISO", label: "NE ISO", kind: "corner", sx: 1, sy: 1, sz: 1 },
  { id: "NW-ISO", label: "NW ISO", kind: "corner", sx: -1, sy: 1, sz: 1 },
  { id: "SW-BOTTOM", label: "SW BOTTOM", kind: "corner", sx: -1, sy: -1, sz: -1 },
  { id: "SE-BOTTOM", label: "SE BOTTOM", kind: "corner", sx: 1, sy: -1, sz: -1 },
  { id: "NE-BOTTOM", label: "NE BOTTOM", kind: "corner", sx: 1, sy: 1, sz: -1 },
  { id: "NW-BOTTOM", label: "NW BOTTOM", kind: "corner", sx: -1, sy: 1, sz: -1 },
];

export const VIEW_CUBE_ZONES: readonly ViewCubeZoneDef[] = RAW_ZONES.map((z) => ({
  ...z,
  direction: new THREE.Vector3(z.sx, z.sy, z.sz).normalize(),
}));

export function getViewCubeZone(id: string): ViewCubeZoneDef | undefined {
  return VIEW_CUBE_ZONES.find((z) => z.id === id);
}