import { MOUSE, TOUCH, Box3, Sphere } from "three";

/** Presentation-only input mapping; never mutates engineering coordinates. */
export const DESIGN_MOUSE_BUTTONS = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
export const DESIGN_TOUCHES = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };

export function focusObjectBounds(box: Box3, fovDegrees: number, aspect: number) {
  if (box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new Sphere());
  const vertical = fovDegrees * Math.PI / 180;
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * Math.max(aspect, 0.01));
  return { target: sphere.center, distance: Math.max(1, sphere.radius / Math.sin(Math.min(vertical, horizontal) / 2) * 1.2) };
}