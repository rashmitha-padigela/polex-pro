import { describe, expect, it } from "vitest";
import { Box3, Vector3, MOUSE, TOUCH } from "three";
import { DESIGN_MOUSE_BUTTONS, DESIGN_TOUCHES, focusObjectBounds } from "../design-navigation";

describe("Unified Design View navigation", () => {
  it("rotates on left drag", () => expect(DESIGN_MOUSE_BUTTONS.LEFT).toBe(MOUSE.ROTATE));
  it("pans on right drag", () => expect(DESIGN_MOUSE_BUTTONS.RIGHT).toBe(MOUSE.PAN));
  it("combines pinch zoom and two-finger pan", () => expect(DESIGN_TOUCHES.TWO).toBe(TOUCH.DOLLY_PAN));
  it("keeps one-finger orbit", () => expect(DESIGN_TOUCHES.ONE).toBe(TOUCH.ROTATE));
  it("focuses the actual device bounds, not the pole center", () => {
    const box = new Box3(new Vector3(101, 20, 2), new Vector3(103, 24, 4));
    const focus = focusObjectBounds(box, 40, 1);
    expect(focus?.target.toArray()).toEqual([102, 22, 3]);
    expect(focus?.distance).toBeCloseTo(Math.sqrt(6) / Math.sin(Math.PI / 9) * 1.2);
  });
  it("adds room on narrow screens", () => {
    const box = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
    const wide = focusObjectBounds(box, 40, 2);
    const narrow = focusObjectBounds(box, 40, 0.5);
    if (!wide || !narrow) throw new Error("Missing bounds");
    expect(narrow.distance).toBeGreaterThan(wide.distance);
  });
  it("does not invent a focus target for missing geometry", () => {
    expect(focusObjectBounds(new Box3(), 40, 1)).toBeNull();
  });
});