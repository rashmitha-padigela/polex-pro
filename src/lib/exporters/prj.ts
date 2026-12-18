// ESRI WKT projection strings for the CRS codes exposed in the export UI.
// These get written verbatim to `<layer>.prj` sidecars in every exported
// shapefile so QGIS/ArcGIS/AutoCAD Map read back the correct coordinate
// system without prompting the user.

import { buildCrsDetails, getBuiltInRecord } from "@/lib/crs/built-in-catalog";
import { loadProjectCrsConfig } from "@/lib/crs/persistence";

export const WGS84_WKT =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
  'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

const NAD83_WKT =
  'GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",' +
  'SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],' +
  'UNIT["Degree",0.0174532925199433]]';

const WEB_MERC_WKT =
  'PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",' + WGS84_WKT +
  ',PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],' +
  'PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],' +
  'PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],' +
  'UNIT["Meter",1.0]]';

function utmWkt(zone: number, datum: "WGS84" | "NAD83"): string {
  const geog = datum === "WGS84" ? WGS84_WKT : NAD83_WKT;
  const name = `${datum === "WGS84" ? "WGS_1984" : "NAD_1983"}_UTM_Zone_${zone}N`;
  const centralMeridian = -183 + zone * 6;
  return (
    `PROJCS["${name}",${geog},PROJECTION["Transverse_Mercator"],` +
    `PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],` +
    `PARAMETER["Central_Meridian",${centralMeridian}.0],` +
    `PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],` +
    `UNIT["Meter",1.0]]`
  );
}

function spcsFtUsWkt(name: string, lat1: number, lat2: number, lat0: number, lon0: number, fe = 2000000, fn = 500000): string {
  return (
    `PROJCS["${name}",${NAD83_WKT},PROJECTION["Lambert_Conformal_Conic"],` +
    `PARAMETER["False_Easting",${fe}.0],PARAMETER["False_Northing",${fn}.0],` +
    `PARAMETER["Central_Meridian",${lon0}],PARAMETER["Standard_Parallel_1",${lat1}],` +
    `PARAMETER["Standard_Parallel_2",${lat2}],PARAMETER["Latitude_Of_Origin",${lat0}],` +
    `UNIT["Foot_US",0.3048006096012192]]`
  );
}

export const PRJ_WKT: Record<string, string> = {
  "EPSG:4326": WGS84_WKT,
  "EPSG:4269": NAD83_WKT,
  "EPSG:3857": WEB_MERC_WKT,
  "EPSG:2226": spcsFtUsWkt("NAD_1983_StatePlane_California_I_FIPS_0401_Feet",
    41.66666666666666, 39.83333333333334, 39.33333333333334, -122),
  "EPSG:2227": spcsFtUsWkt("NAD_1983_StatePlane_California_III_FIPS_0403_Feet",
    38.43333333333333, 37.06666666666667, 36.5, -120.5),
  "EPSG:2229": spcsFtUsWkt("NAD_1983_StatePlane_California_V_FIPS_0405_Feet",
    35.46666666666667, 34.03333333333333, 33.5, -118),
  "EPSG:26910": utmWkt(10, "NAD83"),
  "EPSG:26911": utmWkt(11, "NAD83"),
  "EPSG:32610": utmWkt(10, "WGS84"),
  "EPSG:32611": utmWkt(11, "WGS84"),
  "EPSG:2193":
    'PROJCS["NZGD_2000_New_Zealand_Transverse_Mercator",' +
    'GEOGCS["GCS_NZGD_2000",DATUM["D_NZGD_2000",SPHEROID["GRS_1980",6378137.0,298.257222101]],' +
    'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],' +
    'PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",1600000.0],' +
    'PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",173.0],' +
    'PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]',
};

export function prjFor(code: string): string {
  const wkt = PRJ_WKT[code];
  if (wkt) return wkt;
  const active = loadProjectCrsConfig();
  if (active?.id === code && active.wkt2) return active.wkt2;
  const rec = getBuiltInRecord(code);
  if (rec) {
    const det = buildCrsDetails(rec);
    if (det.wkt1_esri) return det.wkt1_esri;
  }
  throw new Error(`No .prj definition is available for ${code}; export stopped to prevent incorrect CRS metadata`);
}
