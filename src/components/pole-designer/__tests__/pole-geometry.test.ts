import { describe, expect, test } from "vitest";
import { aboveGroundHeight, embedDepth, validatePoleGeometry } from "../types";
import { toFeet } from "@/lib/nesc/evaluation";

describe("pole geometry", () => {
  test("50 ft pole with 7 ft embed is 43 ft above ground", () => {
    const p = { height_ft: 50, groundEmbed_ft: 7 };
    expect(p.height_ft).toBe(50);
    expect(embedDepth(p)).toBe(7);
    expect(aboveGroundHeight(p)).toBe(43);
    expect(validatePoleGeometry(p)).toEqual([]);
  });
  test.each([[40, 6, 34], [45, 6.5, 38.5], [60, 8, 52], [35, 0, 35]])("%d ft / %d ft → %d ft", (h, e, out) => {
    expect(aboveGroundHeight({ height_ft: h, groundEmbed_ft: e })).toBe(out);
  });
  test("metric inputs convert explicitly", () => {
    const h = toFeet(15.24, "m")!, e = toFeet(2.1336, "m")!;
    expect(aboveGroundHeight({ height_ft: h, groundEmbed_ft: e })).toBeCloseTo(43, 6);
  });
  test("invalid inputs are flagged, never negative", () => {
    expect(validatePoleGeometry({ height_ft: 40, groundEmbed_ft: -1 })[0].severity).toBe("error");
    expect(validatePoleGeometry({ height_ft: 10, groundEmbed_ft: 10 })[0].field).toBe("groundEmbed_ft");
    expect(validatePoleGeometry({ height_ft: NaN, groundEmbed_ft: 6 })[0].field).toBe("height_ft");
    expect(aboveGroundHeight({ height_ft: 10, groundEmbed_ft: 12 })).toBe(0);
  });
});
