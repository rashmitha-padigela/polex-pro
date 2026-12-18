import { describe, it, expect } from "vitest";
import { designPole } from "../structural";
import { applyCalibratedHeight, calibratedClearance, defaultCalibrationStick, validateCalibrationStick } from "../calibration-stick";
import type { PoleState } from "@/components/pole-designer/types";

const base = { id: "b", label: "B", type: "wood", height_ft: 40, poleClass: "4", groundEmbed_ft: 6, attachments: [], layoutX_ft: 0, topCircumference_in: 23, circumference6ftFromButt_in: 37, attributes: { mor_ksi: 8 } };
const pole = (calibrationStick?: unknown) => ({ ...base, calibrationStick } as unknown as PoleState);
const opts = { district: "medium" as const, grade: "C" as const };
const on = (p: object = {}) => ({ ...defaultCalibrationStick(), enabled: true, ...p });

describe("calibration stick", () => {
  it("OFF leaves loads identical to no stick", () => {
    expect(designPole(pole({ ...defaultCalibrationStick(), stickWeight_lb: 500 }), [], opts).cases[0].vertical_lb).toBe(designPole(pole(), [], opts).cases[0].vertical_lb);
  });
  it("ON adds the stick weight to vertical load", () => {
    expect(designPole(pole(on({ stickWeight_lb: 12 })), [], opts).cases[0].vertical_lb - designPole(pole(), [], opts).cases[0].vertical_lb).toBeCloseTo(12);
  });
  it("rejects negative mounting, too-tall stick and zero reference", () => {
    expect(validateCalibrationStick(on({ mountingHeight_ft: -1 }), 34).status).toBe("error");
    expect(validateCalibrationStick(on({ mountingHeight_ft: 30 }), 34).status).toBe("error");
    expect(validateCalibrationStick(on({ referenceMeasurement_ft: 0 }), 34).status).toBe("error");
  });
  it("error state blocks every strength PASS", () => {
    const d = designPole(pole(on({ length_ft: 0 })), [], opts);
    expect(d.checks.filter(c => c.id.startsWith("util-") || c.id === "calibration").every(c => c.status === "fail")).toBe(true);
  });
  it("warns over 5% discrepancy and applies offset only when calibrated", () => {
    expect(validateCalibrationStick(on({ referenceMeasurement_ft: 11 }), 34).status).toBe("warning");
    expect(applyCalibratedHeight(20, on({ referenceMeasurement_ft: 10.2 }))).toBeCloseTo(20.2);
    expect(applyCalibratedHeight(20, defaultCalibrationStick())).toBe(20);
  });
  it("flags clearance below NESC roadway and pedestrian limits", () => {
    expect(calibratedClearance(16, 2, undefined).warnings[0]).toMatch(/roadway/);
    expect(calibratedClearance(10, 2, undefined).warnings[0]).toMatch(/pedestrian/);
  });
});

import { fitCalibrationStick } from "../calibration-stick";
import { applyPolePropertyPatch, aboveGroundHeight } from "@/components/pole-designer/types";
describe("calibration stick auto-fit", () => {
  it("lowers mount then shortens to stay within pole height", () => {
    const f = fitCalibrationStick(on({ mountingHeight_ft: 30, length_ft: 10 }), 34);
    expect(f.mountingHeight_ft + f.length_ft).toBeLessThanOrEqual(34);
    expect(f.length_ft).toBe(10);
    expect(fitCalibrationStick(on({ length_ft: 50 }), 34).length_ft).toBe(34);
  });
  it("refits when pole height shrinks", () => {
    const p = applyPolePropertyPatch(pole(on({ mountingHeight_ft: 25, length_ft: 8 })), { height_ft: 30 });
    expect(p.calibrationStick!.mountingHeight_ft + p.calibrationStick!.length_ft).toBeLessThanOrEqual(aboveGroundHeight(p));
    expect(validateCalibrationStick(p.calibrationStick, aboveGroundHeight(p)).status).not.toBe("error");
  });
});
