import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROUTE_SOURCE = readFileSync(
  fileURLToPath(new URL("../../routes/_app.pole-designer.tsx", import.meta.url)),
  "utf8",
);

/** Text of the ribbon's "View" section, up to the next section key. */
function viewSection(source: string): string {
  const start = source.indexOf('"View": <>');
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf("status={<", start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("Design View view-mode controls", () => {
  it("offers 2D and Plan & Profile from exactly one place each", () => {
    const twoD = ROUTE_SOURCE.match(/setViewMode\("2d"\)/g) ?? [];
    const profile = ROUTE_SOURCE.match(/setViewMode\("profile"\)/g) ?? [];
    expect(twoD).toHaveLength(1);
    expect(profile).toHaveLength(1);
  });

  it("keeps the floating Design Space view switcher out of the viewport", () => {
    expect(ROUTE_SOURCE).not.toContain('aria-label="Design Space View Mode"');
    expect(ROUTE_SOURCE).not.toContain("Integrated Design Space view switcher");
  });

  it("keeps all three view options inside the ribbon View section", () => {
    const section = viewSection(ROUTE_SOURCE);
    expect(section).toContain('setViewMode("3d")');
    expect(section).toContain('setViewMode("2d")');
    expect(section).toContain('setViewMode("profile")');
    expect(section).toContain("3D View");
    expect(section).toContain(">2D<");
    expect(section).toContain("Plan &amp; Profile");
  });
});
