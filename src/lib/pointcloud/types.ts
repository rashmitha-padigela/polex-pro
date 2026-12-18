// Shared point cloud model. Coordinates are kept in the file's own CRS and
// units; per-dataset positions are stored as Float32 offsets from a Float64
// origin so survey-scale coordinates keep millimetre precision.

export type PointFormat = "las" | "laz" | "xyz";
/** What the dataset holds. "mixed" relies on file classification codes. */
export type DatasetKind = "mixed" | "ground" | "pole" | "cable";

/** Internal point category used by the viewer and analysis. */
export const CAT = { other: 0, ground: 1, pole: 2, cable: 3, vegetation: 4, building: 5, noise: 6 } as const;
export type Category = (typeof CAT)[keyof typeof CAT];

export interface RawCloud {
  count: number;          // points kept
  sourceCount: number;    // points in file
  stride: number;         // 1 = every point kept
  origin: [number, number, number];
  pos: Float32Array;      // xyz offsets from origin, interleaved
  cls: Uint8Array | null; // LAS / mapped classification codes (null = none in file)
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  crs: string | null;     // only when declared in the file
  warnings: string[];
  /** LAS header version and point data record format (LAS/LAZ only). */
  lasVersion?: string; pointFormat?: number;
}

/** Map an ASPRS LAS classification code to an internal category. */
export function categoryForLasClass(c: number, pointFormat = 6): Category {
  // Codes 13–16 are only defined for point formats 6–10.
  if (pointFormat < 6 && c >= 13) return CAT.other;
  switch (c) {
    case 2: return CAT.ground;
    case 3: case 4: case 5: return CAT.vegetation;
    case 6: return CAT.building;
    case 7: case 18: return CAT.noise;
    case 14: return CAT.cable;   // wire – conductor (phase)
    case 13: return CAT.cable;   // wire – guard (shield)
    case 15: return CAT.pole;    // transmission tower
    case 16: return CAT.cable;   // wire-structure connector
    default: return CAT.other;
  }
}

export const MAX_STORED_POINTS = 8_000_000;
