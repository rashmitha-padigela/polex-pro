import { expect, test } from "vitest";
import { PARTS_LIBRARY, partProps } from "../parts-library";
test("every part has a source and no unconfirmed value is guessed", () => {
  for (const p of PARTS_LIBRARY) {
    expect(p.source.standard.length).toBeGreaterThan(0);
    const props = partProps(p);
    expect(props.partId).toBe(p.id);
    if (p.weight_lb === null) expect(props.weight_lb).toBeUndefined();
  }
  expect(new Set(PARTS_LIBRARY.map((p) => p.id)).size).toBe(PARTS_LIBRARY.length);
});

test("manufacturer selections use documented dimensions and clear unknown values", () => {
  const hubbell = PARTS_LIBRARY.find(p => p.id === "ins-hubbell-80s0150k09");
  const kline = PARTS_LIBRARY.find(p => p.id === "ins-kline-kl15sk");
  expect(hubbell?.props.height_in).toBe(13);
  expect(hubbell?.props.diameter_in).toBe(4.8);
  expect(hubbell?.weight_lb).toBe(6.9);
  expect(kline?.props.height_in).toBeCloseTo(297 / 25.4, 10);
  if (!kline) throw new Error("Missing K-Line part");
  expect(partProps(kline).diameter_in).toBe("");
  for (const part of PARTS_LIBRARY.filter(p => p.verification === "manufacturer-published")) {
    expect(part.source.url).toMatch(/^https:\/\//);
    expect(part.props.profileKind).toBeTruthy();
  }
});
