import { describe, expect, it } from "vitest";
import { loadCriteria, windPressure_psf } from "../load-criteria";

describe("NESC load criteria (report format)", () => {
  const c = loadCriteria({ district: "light", grade: "C" });
  const by = (id: string) => c.find(x => x.id === id)!;
  it("Grade C 250B uses 1.90 vertical, 1.75 wind, 1.30 tension, 0.85 wood", () => {
    expect([by("250BNA+").vertical, by("250BNA+").wind, by("250BNA+").tension, by("250BNA+").strength.woodPole]).toEqual([1.9, 1.75, 1.3, 0.85]);
  });
  it("250B uplift drops vertical factor to 1.00", () => { expect(by("250BUNA-").vertical).toBe(1); });
  it("Light district 250B weather is 9 psf, no ice, 0.05 lb/ft constant", () => {
    expect(by("250BNA+").weather).toMatchObject({ wind_psf: 9, ice_in: 0, kConstant_lbft: 0.05 });
  });
  it("Rule 261A at 90 mph is 20.7 psf with 0.75 wood / 0.90 guy factors", () => {
    expect(windPressure_psf(90)).toBeCloseTo(20.74, 2);
    expect(by("261A").strength).toMatchObject({ woodPole: 0.75, guy: 0.9 });
  });
  it("Rule 277 only checks insulators", () => { expect(by("277NA+").insulatorsOnly).toBe(true); });
  it("Grade C crossings use 2.20 wind factor; Grade B uses 2.50 / 0.65", () => {
    expect(loadCriteria({ district: "light", grade: "C", crossing: true })[0].wind).toBe(2.2);
    const b = loadCriteria({ district: "heavy", grade: "B" })[0];
    expect([b.wind, b.vertical, b.tension, b.strength.woodPole]).toEqual([2.5, 1.5, 1.65, 0.65]);
  });
});
