// CRS registry + reprojection.  We keep the source CRS on every feature.

import proj4 from "proj4";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import type { EngineeringFeatureProperties } from "./types";

// Common utility/GIS projections beyond the WGS84 default.  Anything else is
// treated as WGS84 unless the caller supplies a proj4 string.
const KNOWN: Record<string, string> = {
  "EPSG:4326": "+proj=longlat +datum=WGS84 +no_defs",
  "EPSG:4269": "+proj=longlat +datum=NAD83 +no_defs",
  "EPSG:3857":
    "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs",
  "EPSG:3395":
    "+proj=merc +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs",
  "EPSG:2193":
    "+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 +units=m +no_defs",
  // A handful of the most common US State Plane / UTM zones.
  "EPSG:2226":
    "+proj=lcc +lat_1=41.66666666666666 +lat_2=39.83333333333334 +lat_0=39.33333333333334 +lon_0=-122 +x_0=2000000 +y_0=500000 +datum=NAD83 +units=us-ft +no_defs",
  "EPSG:2227":
    "+proj=lcc +lat_1=38.43333333333333 +lat_2=37.06666666666667 +lat_0=36.5 +lon_0=-120.5 +x_0=2000000 +y_0=500000 +datum=NAD83 +units=us-ft +no_defs",
  "EPSG:2229":
    "+proj=lcc +lat_1=35.46666666666667 +lat_2=34.03333333333333 +lat_0=33.5 +lon_0=-118 +x_0=2000000 +y_0=500000 +datum=NAD83 +units=us-ft +no_defs",
  "EPSG:26910":
    "+proj=utm +zone=10 +datum=NAD83 +units=m +no_defs",
  "EPSG:26911":
    "+proj=utm +zone=11 +datum=NAD83 +units=m +no_defs",
  "EPSG:32610":
    "+proj=utm +zone=10 +datum=WGS84 +units=m +no_defs",
  "EPSG:32611":
    "+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs",
};

for (const [code, def] of Object.entries(KNOWN)) proj4.defs(code, def);
// Register the complete standard UTM families used by survey/GIS files.
for (let zone = 1; zone <= 60; zone++) {
  proj4.defs(`EPSG:${32600 + zone}`, `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`);
  proj4.defs(`EPSG:${32700 + zone}`, `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs`);
}
for (let zone = 3; zone <= 23; zone++) {
  proj4.defs(`EPSG:${26900 + zone}`, `+proj=utm +zone=${zone} +datum=NAD83 +units=m +no_defs`);
}
// NAD83(2011) UTM zones 1N-23N used by modern USGS 3DEP LiDAR tiles.
for (let zone = 1; zone <= 23; zone++) {
  proj4.defs(`EPSG:${6329 + zone}`, `+proj=utm +zone=${zone} +ellps=GRS80 +units=m +no_defs`);
}

export function registerCrs(code: string, def: string) {
  proj4.defs(code, def);
}

export function normalizeCrs(input?: string | null): string {
  if (!input) return "";
  const s = String(input).trim();
  if (!s) return "";
  if (/^EPSG:\d+$/i.test(s)) return s.toUpperCase();
  if (s.startsWith("+proj")) {
    // Cache under a hash so subsequent calls reuse the defn.
    const key = `LOCAL:${simpleHash(s)}`;
    if (!proj4.defs(key)) proj4.defs(key, s);
    return key;
  }
  if (/^(?:PROJCS|GEOGCS|COMPD_CS|BOUNDCRS|PROJCRS|GEOGCRS)\s*\[/i.test(s)) {
    const key = `LOCAL:${simpleHash(s)}`;
    if (!proj4.defs(key)) proj4.defs(key, s);
    return key;
  }
  const urn = s.match(/(?:EPSG(?::|::|_))(\d{4,6})/i);
  if (urn) return `EPSG:${urn[1]}`;
  return s;
}

function simpleHash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

export function canProject(from: string): boolean {
  if (from === "EPSG:4326") return true;
  try {
    return !!proj4.defs(from);
  } catch {
    return false;
  }
}

function projectPos(pos: Position, from: string): Position {
  if (from === "EPSG:4326") return pos;
  const [x, y, z] = pos;
  const [lng, lat] = proj4(from, "EPSG:4326", [x, y]);
  return z != null ? [lng, lat, z] : [lng, lat];
}

function projectCoords(coords: unknown, from: string): unknown {
  if (!Array.isArray(coords)) return coords;
  if (typeof coords[0] === "number") return projectPos(coords as Position, from);
  return (coords as unknown[]).map((c) => projectCoords(c, from));
}

export function projectGeometry(geom: Geometry, from: string): Geometry {
  if (from === "EPSG:4326") return geom;
  if (geom.type === "GeometryCollection") {
    return {
      type: "GeometryCollection",
      geometries: geom.geometries.map((g) => projectGeometry(g, from)),
    };
  }
  return {
    ...geom,
    coordinates: projectCoords((geom as { coordinates: unknown }).coordinates, from),
  } as Geometry;
}

export function projectFeatureCollection(
  fc: FeatureCollection<Geometry, EngineeringFeatureProperties>,
  from: string,
): FeatureCollection<Geometry, EngineeringFeatureProperties> {
  if (!from) throw new Error("Source CRS is required before coordinates can be placed on the map");
  if (!canProject(from)) throw new Error(`CRS ${from} is not registered; select a supported CRS or provide its proj4 definition`);
  if (from === "EPSG:4326") return fc;
  return {
    ...fc,
    features: fc.features.map((f): Feature<Geometry, EngineeringFeatureProperties> => {
      // stash raw coords for later engineering-accurate export
      const originalCoordinates = (f.geometry as { coordinates?: unknown } | null)?.coordinates;
      return {
        ...f,
        geometry: projectGeometry(f.geometry, from),
        properties: {
          ...(f.properties ?? { attributes: {} }),
          originalCrs: from,
          originalCoordinates,
        },
      };
    }),
  };
}
