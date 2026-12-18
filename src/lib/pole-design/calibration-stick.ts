/** Calibration stick: a banded survey reference mounted on the pole face.
 *  Pure helpers — never invent missing measurements. */
export type CalibrationMountPosition = "base_ground" | "mid_bracket" | "custom_datum";
export type CalibrationStatus = "uncalibrated" | "calibrated" | "warning" | "error";
export interface CalibrationStickConfig {
  enabled: boolean;
  length_ft: number;
  mountingHeight_ft: number;
  mountingPosition: CalibrationMountPosition;
  referenceMeasurement_ft: number;
  calibrationOffset_ft: number;
  units: "ft" | "m";
  stickWeight_lb: number;
  status: CalibrationStatus;
  notes?: string;
}
export interface CalibrationResult { valid: boolean; status: CalibrationStatus; errors: string[]; warnings: string[]; offset_ft: number }

export const NESC_ROADWAY_CLEARANCE_FT = 15.5;
export const NESC_PEDESTRIAN_CLEARANCE_FT = 9.5;

export function defaultCalibrationStick(): CalibrationStickConfig {
  return { enabled: false, length_ft: 10, mountingHeight_ft: 0, mountingPosition: "base_ground", referenceMeasurement_ft: 10, calibrationOffset_ft: 0, units: "ft", stickWeight_lb: 12, status: "uncalibrated" };
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function validateCalibrationStick(stick: CalibrationStickConfig | undefined, aboveGroundHeight_ft: number): CalibrationResult {
  if (!stick?.enabled) return { valid: true, status: "uncalibrated", errors: [], warnings: [], offset_ft: 0 };
  const errors: string[] = [], warnings: string[] = [];
  if (!fin(stick.length_ft) || stick.length_ft <= 0) errors.push("Stick length must be a positive number");
  if (!fin(stick.referenceMeasurement_ft) || stick.referenceMeasurement_ft <= 0) errors.push("Reference measurement must be a positive number");
  if (!fin(stick.mountingHeight_ft) || stick.mountingHeight_ft < 0) errors.push("Mounting height cannot be negative or missing");
  if (!fin(stick.stickWeight_lb) || stick.stickWeight_lb < 0) errors.push("Stick weight cannot be negative or missing");
  if (!errors.length && fin(aboveGroundHeight_ft) && stick.mountingHeight_ft + stick.length_ft > aboveGroundHeight_ft)
    errors.push(`Stick top ${(stick.mountingHeight_ft + stick.length_ft).toFixed(2)} ft exceeds pole height above ground ${aboveGroundHeight_ft.toFixed(2)} ft`);
  if (errors.length) return { valid: false, status: "error", errors, warnings, offset_ft: 0 };
  const offset = stick.referenceMeasurement_ft - stick.length_ft;
  if (Math.abs(offset) > 0.05 * stick.length_ft) warnings.push(`Reference differs from stick length by ${(100 * Math.abs(offset) / stick.length_ft).toFixed(1)}% (> 5%)`);
  return { valid: true, status: warnings.length ? "warning" : "calibrated", errors, warnings, offset_ft: offset };
}

/** Apply the verified datum offset only when the stick is ON and calibrated. */
export function applyCalibratedHeight(nominalHeight_ft: number, stick: CalibrationStickConfig | undefined, aboveGroundHeight_ft = Infinity): number {
  const r = validateCalibrationStick(stick, aboveGroundHeight_ft);
  return stick?.enabled && r.status === "calibrated" ? nominalHeight_ft + r.offset_ft : nominalHeight_ft;
}

/** Dead load contributed by the stick (zero when OFF). */
export function calibrationStickLoad(stick: CalibrationStickConfig | undefined): { weight_lb: number; arm_ft: number } {
  if (!stick?.enabled || !fin(stick.stickWeight_lb) || stick.stickWeight_lb <= 0) return { weight_lb: 0, arm_ft: 0 };
  return { weight_lb: stick.stickWeight_lb, arm_ft: stick.mountingHeight_ft + stick.length_ft / 2 };
}

/** Ground clearance at the low point of a hanging cable, with calibration applied. */
export function calibratedClearance(attachHeight_ft: number, sag_ft: number, stick: CalibrationStickConfig | undefined, above_ft = Infinity) {
  const clearance_ft = applyCalibratedHeight(attachHeight_ft, stick, above_ft) - sag_ft;
  const warnings: string[] = [];
  if (clearance_ft < NESC_PEDESTRIAN_CLEARANCE_FT) warnings.push(`Clearance ${clearance_ft.toFixed(2)} ft below pedestrian ${NESC_PEDESTRIAN_CLEARANCE_FT} ft`);
  else if (clearance_ft < NESC_ROADWAY_CLEARANCE_FT) warnings.push(`Clearance ${clearance_ft.toFixed(2)} ft below roadway ${NESC_ROADWAY_CLEARANCE_FT} ft`);
  return { clearance_ft, warnings };
}

/** Keep the stick on the pole: lower the mount first, then shorten only if the stick alone is taller than the pole above ground. */
export function fitCalibrationStick(stick: CalibrationStickConfig, aboveGroundHeight_ft: number): CalibrationStickConfig {
  if (!fin(aboveGroundHeight_ft) || aboveGroundHeight_ft <= 0) return stick;
  let { mountingHeight_ft: m, length_ft: l } = stick;
  if (fin(l) && l > aboveGroundHeight_ft) l = aboveGroundHeight_ft;
  if (fin(m) && fin(l) && m + l > aboveGroundHeight_ft) m = Math.max(0, aboveGroundHeight_ft - l);
  if (m === stick.mountingHeight_ft && l === stick.length_ft) return stick;
  const next = { ...stick, mountingHeight_ft: +m.toFixed(3), length_ft: +l.toFixed(3) };
  const v = validateCalibrationStick(next, aboveGroundHeight_ft);
  return { ...next, status: next.enabled ? v.status : "uncalibrated", calibrationOffset_ft: v.offset_ft };
}
