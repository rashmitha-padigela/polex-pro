// Common schema for every imported engineering/GIS file.
// The pipeline reprojects geometry to WGS84 (EPSG:4326) for Google Maps
// rendering but preserves the original CRS and raw coordinates on every
// feature so no engineering precision is lost.

import type { FeatureCollection, Feature, Geometry, BBox } from "geojson";

export type SupportedFormat =
  | "json"
  | "geojson"
  | "kml"
  | "kmz"
  | "gpx"
  | "dxf"
  | "dwg"
  | "shp"
  | "pfng"
  | "pplx"
  | "pdf"
  | "unknown";

export interface ImportWarning {
  code: string;
  message: string;
  layer?: string;
  featureId?: string | number;
}

export interface ImportLayerSummary {
  name: string;
  count: number;
  geometryTypes: string[];
  color?: string;
}

export interface ImportStyle {
  stroke?: string;
  strokeOpacity?: number;
  strokeWeight?: number;
  fill?: string;
  fillOpacity?: number;
  icon?: string;
  labelField?: string;
}

// Every feature preserves the original coords + CRS alongside the WGS84
// geometry we render on Google Maps.
export interface EngineeringFeatureProperties {
  layer?: string;
  originalCrs?: string;
  originalCoordinates?: unknown; // untouched from source
  style?: ImportStyle;
  attributes: Record<string, unknown>;
  labels?: Record<string, string>;
  z?: number;                     // elevation / altitude if available
  sourceId?: string | number;
  entityType?: string;            // DXF entity type, KML tag, etc.
  [key: string]: unknown;
}

export type EngineeringFeature = Feature<Geometry, EngineeringFeatureProperties>;

export interface ImportResult {
  format: SupportedFormat;
  filename: string;
  sizeBytes: number;
  sourceCrs?: string;             // e.g. "EPSG:2226"
  bbox?: BBox;                    // WGS84
  layers: ImportLayerSummary[];
  warnings: ImportWarning[];
  metadata: Record<string, unknown>;
  featureCollection: FeatureCollection<Geometry, EngineeringFeatureProperties>;
}

export interface ProgressReport {
  stage: "detect" | "read" | "extract" | "parse" | "project" | "render" | "save" | "done";
  message: string;
  loaded?: number;
  total?: number;
}

export type ProgressCallback = (r: ProgressReport) => void;
