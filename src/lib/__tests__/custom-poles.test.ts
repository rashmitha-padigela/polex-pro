import { describe, it, expect } from "vitest";
import { parsePoleFile, poleRadiiFromEntry, normaliseClass } from "../custom-poles";
describe("custom poles", () => {
  it("parses csv, keeps blanks null, skips rows without class/length", () => {
    const r = parsePoleFile("species,class,length_ft,top_circumference_in,circumference_6ft_in\nSP,4,40,27,\n,,35,1,2\n", "t.csv");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ species: "SP", poleClass: "Class 4", length_ft: 40, topCircumference_in: 27, circumference6ftFromButt_in: null });
  });
  it("normalises class", () => { expect(normaliseClass("h1")).toBe("Class H1"); });
  it("radii from file values only", () => {
    const e = { id: "", species: null, poleClass: "Class 4", length_ft: 40, topCircumference_in: 27, circumference6ftFromButt_in: null, source: "" };
    const r = poleRadiiFromEntry(e, 40)!; expect(r.top).toBeCloseTo(27 / (2 * Math.PI) / 12, 6); expect(r.bottom).toBe(r.top);
    expect(poleRadiiFromEntry({ ...e, topCircumference_in: null }, 40)).toBeNull();
  });
});
