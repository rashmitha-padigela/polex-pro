// User-facing coordinate reference system (CRS) options for display.
// The app's internal storage is WGS84 lat/lng; this module reprojects for
// display and export previews so users can work in their local system
// (State Plane, UTM, NAD83, etc.) without changing underlying data.

import proj4 from "proj4";
import { registerCrs } from "@/lib/importers/crs";
import { ensureCrsRegistered } from "@/lib/crs/built-in-catalog";
import { loadProjectCrsConfig } from "@/lib/crs/persistence";

export interface CrsOption {
  code: string;         // "EPSG:4326"
  label: string;
  category: "Geographic" | "Projected · US" | "Projected · UTM" | "Projected · World";
  units: "degrees" | "meters" | "us-ft";
}

export const CRS_OPTIONS: CrsOption[] = [
  { code: "EPSG:4326", label: "WGS 84 (lat/lng)",                category: "Geographic",        units: "degrees" },
  { code: "EPSG:4269", label: "NAD 83 (lat/lng)",                category: "Geographic",        units: "degrees" },
  { code: "EPSG:3857", label: "Web Mercator",                    category: "Projected · World", units: "meters"  },
  { code: "EPSG:2226", label: "NAD83 / California zone 1 (ftUS)",category: "Projected · US",    units: "us-ft"   },
  { code: "EPSG:2227", label: "NAD83 / California zone 3 (ftUS)",category: "Projected · US",    units: "us-ft"   },
  { code: "EPSG:2229", label: "NAD83 / California zone 5 (ftUS)",category: "Projected · US",    units: "us-ft"   },
  { code: "EPSG:26910", label: "NAD83 / UTM zone 10N",           category: "Projected · UTM",   units: "meters"  },
  { code: "EPSG:26911", label: "NAD83 / UTM zone 11N",           category: "Projected · UTM",   units: "meters"  },
  { code: "EPSG:32610", label: "WGS84 / UTM zone 10N",           category: "Projected · UTM",   units: "meters"  },
  { code: "EPSG:32611", label: "WGS84 / UTM zone 11N",           category: "Projected · UTM",   units: "meters"  },
  { code: "EPSG:2193",  label: "NZGD2000 / New Zealand TM",      category: "Projected · World", units: "meters"  },
];

export function findCrs(code: string): CrsOption | undefined {
  return CRS_OPTIONS.find((c) => c.code === code);
}

export function registerCustomCrs(code: string, proj4Def: string) {
  registerCrs(code, proj4Def);
}

/** Reproject a WGS84 lat/lng to the target CRS. Returns null on failure. */
export function projectFromWgs84(
  lat: number, lng: number, to: string,
): { x: number; y: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !to || to === "UNKNOWN") return null;
  if (to === "EPSG:4326") return { x: lng, y: lat };
  try {
    const active = loadProjectCrsConfig();
    const registered =
      active?.id === to
        ? ensureCrsRegistered(to, active.proj4 || active.wkt2, active.us_survey_foot)
        : ensureCrsRegistered(to);
    if (!registered) return null;
    const [x, y] = proj4("EPSG:4326", to, [lng, lat]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  } catch {
    return null;
  }
}

export function formatCrsCoord(
  lat: number, lng: number, crs: string,
): { x: string; y: string; units: string } {
  const opt = findCrs(crs);
  const active = loadProjectCrsConfig();
  const activeUnits = (active?.units ?? "").toLowerCase();
  const units =
    opt?.units ??
    (active?.id === crs
      ? activeUnits.includes("deg")
        ? "degrees"
        : active.us_survey_foot
          ? "us-ft"
          : activeUnits.includes("foot") || activeUnits === "ft"
            ? "ft"
            : "meters"
      : "meters");
  if (units === "degrees") {
    return { x: lng.toFixed(7) + "°", y: lat.toFixed(7) + "°", units };
  }
  const p = projectFromWgs84(lat, lng, crs);
  if (!p) return { x: "—", y: "—", units };
  const suffix = units === "us-ft" ? " ftUS" : units === "ft" ? " ft" : " m";
  return { x: p.x.toFixed(3) + suffix, y: p.y.toFixed(3) + suffix, units };
}

const STORAGE_KEY = "pole.userCrs";

export function loadUserCrs(): string {
  if (typeof window === "undefined") return "EPSG:4326";
  return window.localStorage.getItem(STORAGE_KEY) || "EPSG:4326";
}

export function saveUserCrs(code: string) {
  if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, code);
}
