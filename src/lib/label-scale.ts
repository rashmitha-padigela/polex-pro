/**
 * Unified dynamic label scaling, object-proportional sizing, and overlap-avoidance rules
 * shared across 3D CAD views, Network Viewer sprites, and 2D/Street View overlays.
 * Pure TypeScript — no React dependency.
 */

export type SceneLabelKind = "pole" | "tower" | "device" | "equipment" | "connection" | "dimension" | "compass";

/** Strict scale bounds so labels never inflate on zoom-in or vanish on zoom-out. */
export const LABEL_SCALE_BOUNDS = {
  minZoomFactor: 0.78,
  maxZoomFactor: 1.12,
  minEffectiveScale: 0.72,
  maxEffectiveScale: 1.15,
  referenceVisibleSpanFt: 72,
  zoomExponent: 0.22,
  minCompassDegreeRadiusPx: 36,
} as const;

/** Base visual hierarchy weights by network element kind. */
export const LABEL_KIND_WEIGHT: Record<SceneLabelKind, number> = {
  pole: 1.0,
  tower: 1.03,
  device: 0.9,
  equipment: 0.9,
  connection: 0.88,
  dimension: 0.88,
  compass: 0.86,
};

/** Minimal camera descriptor accepted by visibleWorldSpan (matches Three.js cameras). */
export interface CameraSpanInput {
  isPerspectiveCamera?: boolean;
  isOrthographicCamera?: boolean;
  fov?: number;
  top?: number;
  bottom?: number;
  zoom?: number;
  position: { x: number; y: number; z: number };
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes the vertical world span (in scene units: ft in CAD, m in ENU viewer)
 * visible across the viewport at the label's depth. Works identically for
 * Perspective and Orthographic cameras.
 */
export function visibleWorldSpan(camera: CameraSpanInput, anchorWorldPos: Vec3Like): number {
  if (camera.isOrthographicCamera) {
    const span = Math.abs((camera.top ?? 100) - (camera.bottom ?? -100));
    const zoom = Math.max(camera.zoom ?? 1, 1e-4);
    return Math.max(1, span / zoom);
  }
  const dx = camera.position.x - anchorWorldPos.x;
  const dy = camera.position.y - anchorWorldPos.y;
  const dz = camera.position.z - anchorWorldPos.z;
  const dist = Math.hypot(dx, dy, dz);
  const fovRad = ((camera.fov ?? 40) * Math.PI) / 180;
  const zoom = Math.max(camera.zoom ?? 1, 1e-4);
  return Math.max(1, (2 * Math.max(dist, 0.5) * Math.tan(fovRad / 2)) / zoom);
}

/**
 * Proportional factor tied gently to an object's real-world size (e.g. pole height in ft
 * or equipment envelope in ft) without ever distorting hierarchy.
 */
export function objectSizeWeight(kind: SceneLabelKind, objectSizeFt?: number): number {
  if (!Number.isFinite(objectSizeFt) || (objectSizeFt ?? 0) <= 0) return 1;
  const ref = kind === "pole" || kind === "tower" ? 45 : kind === "connection" ? 120 : 4;
  return clamp(Math.pow((objectSizeFt as number) / ref, 0.14), 0.92, 1.08);
}

/**
 * Computes the bounded dynamic CSS scale factor for a 3D HTML label given the
 * current visible world span at the label's depth.
 */
export function computeLabelScale(params: {
  visibleSpanFt: number;
  kind: SceneLabelKind;
  objectSizeFt?: number;
}): number {
  const span = Math.max(1, Number.isFinite(params.visibleSpanFt) ? params.visibleSpanFt : LABEL_SCALE_BOUNDS.referenceVisibleSpanFt);
  const rawZoom = Math.pow(LABEL_SCALE_BOUNDS.referenceVisibleSpanFt / span, LABEL_SCALE_BOUNDS.zoomExponent);
  const zoomFactor = clamp(rawZoom, LABEL_SCALE_BOUNDS.minZoomFactor, LABEL_SCALE_BOUNDS.maxZoomFactor);
  const kindWeight = LABEL_KIND_WEIGHT[params.kind] ?? 1;
  const sizeWeight = objectSizeWeight(params.kind, params.objectSizeFt);
  return clamp(
    zoomFactor * kindWeight * sizeWeight,
    LABEL_SCALE_BOUNDS.minEffectiveScale,
    LABEL_SCALE_BOUNDS.maxEffectiveScale,
  );
}

/**
 * Proportional vertical clearance above the top of a pole/tower (in feet) so the label
 * sits cleanly above the shaft, top cap, and any top-mounted insulators or brackets.
 */
export function poleLabelTopOffsetFt(aboveGroundFt: number, extraHardwareClearanceFt = 0): number {
  const safeAbove = Number.isFinite(aboveGroundFt) && aboveGroundFt > 0 ? aboveGroundFt : 35;
  const baseGap = clamp(safeAbove * 0.06, 2.0, 4.2);
  return baseGap + Math.max(0, Number.isFinite(extraHardwareClearanceFt) ? extraHardwareClearanceFt : 0);
}

/**
 * Returns true when a pole base compass ring projects large enough on screen for
 * its four cardinal degree labels (0°, 90°, 180°, 270°) to sit cleanly without overlapping.
 */
export function compassRingShowsDegrees(radiusFt: number, visibleSpanFt: number, viewportHeightPx: number): boolean {
  if (!Number.isFinite(radiusFt) || !Number.isFinite(visibleSpanFt) || !Number.isFinite(viewportHeightPx)) return false;
  if (visibleSpanFt <= 0 || viewportHeightPx <= 0) return false;
  const projectedRadiusPx = (radiusFt / visibleSpanFt) * viewportHeightPx;
  return projectedRadiusPx >= LABEL_SCALE_BOUNDS.minCompassDegreeRadiusPx;
}

/**
 * Computes bounded world-space dimensions for a Three.js Sprite label (used in ENU meters)
 * so its apparent screen height stays within a crisp, compact pixel band across zoom levels.
 */
export function computeSpriteWorldScale(params: {
  visibleSpanM: number;
  viewportHeightPx: number;
  kind: SceneLabelKind;
  aspect: number;
  objectSizeM?: number;
}): { width: number; height: number } {
  const spanM = Math.max(1, params.visibleSpanM);
  const vpH = Math.max(200, params.viewportHeightPx);
  const scale = computeLabelScale({
    visibleSpanFt: spanM / 0.3048,
    kind: params.kind,
    objectSizeFt: params.objectSizeM !== undefined ? params.objectSizeM / 0.3048 : undefined,
  });
  const targetPxHeight = 20 * scale;
  const worldHeight = clamp((targetPxHeight / vpH) * spanM, 0.32, 3.2);
  return { width: worldHeight * Math.max(1, params.aspect), height: worldHeight };
}

/** Bounded font size (px) for Street View overlay pole labels based on camera distance (m). */
export function streetViewLabelFontSize(distanceM: number): number {
  const d = Math.max(2, Number.isFinite(distanceM) ? distanceM : 20);
  return clamp(Math.round((10.5 * Math.pow(20 / d, 0.14)) * 2) / 2, 9.5, 11.5);
}