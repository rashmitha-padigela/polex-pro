import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dispatchEscapeEvent,
  ESCAPE_PRIORITY,
  registerEscapeHandler,
  resetEscapeHandlers,
} from "../escape-command";

function makeEscEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  let defaultPrevented = Boolean(overrides.defaultPrevented);
  return {
    key: "Escape",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault: vi.fn(() => {
      defaultPrevented = true;
    }),
    stopPropagation: vi.fn(),
    ...overrides,
  } as unknown as KeyboardEvent;
}

describe("escape-command priority stack", () => {
  afterEach(() => {
    resetEscapeHandlers();
  });

  it("unwinds active operations strictly from highest priority to lowest, one per press", () => {
    const steps: string[] = [];
    let dragging = true;
    let modalOpen = true;
    let activeTool: "draw" | "select" = "draw";
    let selectedId: string | null = "att-1";
    let focusMode = true;

    registerEscapeHandler(ESCAPE_PRIORITY.WORKSPACE, () => {
      if (!focusMode) return false;
      focusMode = false;
      steps.push("workspace");
      return "Exited focus mode";
    });
    registerEscapeHandler(ESCAPE_PRIORITY.SELECTION, () => {
      if (!selectedId) return false;
      selectedId = null;
      steps.push("selection");
      return "Selection cleared";
    });
    registerEscapeHandler(ESCAPE_PRIORITY.TOOL_MODE, () => {
      if (activeTool === "select") return false;
      activeTool = "select";
      steps.push("tool-mode");
      return "Returned to Select tool";
    });
    registerEscapeHandler(ESCAPE_PRIORITY.MODAL, () => {
      if (!modalOpen) return false;
      modalOpen = false;
      steps.push("modal");
      return "Closed dialog";
    });
    registerEscapeHandler(ESCAPE_PRIORITY.INLINE_EDIT, () => {
      if (!dragging) return false;
      dragging = false;
      steps.push("drag");
      return "Cancelled drag";
    });

    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Cancelled drag");
    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Closed dialog");
    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Returned to Select tool");
    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Selection cleared");
    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Exited focus mode");
    expect(dispatchEscapeEvent(makeEscEvent())).toBe(false);
    expect(steps).toEqual(["drag", "modal", "tool-mode", "selection", "workspace"]);
  });

  it("uses LIFO order when two handlers share the same priority", () => {
    let innerOpen = true;
    let outerOpen = true;
    registerEscapeHandler(ESCAPE_PRIORITY.MODAL, () => {
      if (!outerOpen) return false;
      outerOpen = false;
      return "Outer closed";
    });
    registerEscapeHandler(ESCAPE_PRIORITY.MODAL, () => {
      if (!innerOpen) return false;
      innerOpen = false;
      return "Inner closed";
    });

    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Inner closed");
    expect(outerOpen).toBe(true);
    expect(dispatchEscapeEvent(makeEscEvent())).toBe("Outer closed");
  });

  it("ignores non-Escape keys, modifier combos, repeat events, and already-prevented events", () => {
    const fn = vi.fn(() => true);
    registerEscapeHandler(ESCAPE_PRIORITY.SELECTION, fn);

    expect(dispatchEscapeEvent(makeEscEvent({ key: "Enter" }))).toBe(false);
    expect(dispatchEscapeEvent(makeEscEvent({ ctrlKey: true }))).toBe(false);
    expect(dispatchEscapeEvent(makeEscEvent({ altKey: true }))).toBe(false);
    expect(dispatchEscapeEvent(makeEscEvent({ metaKey: true }))).toBe(false);
    expect(dispatchEscapeEvent(makeEscEvent({ repeat: true }))).toBe(false);
    expect(dispatchEscapeEvent(makeEscEvent({ defaultPrevented: true }))).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it("stops invoking unregistered handlers", () => {
    const fn = vi.fn(() => true);
    const off = registerEscapeHandler(ESCAPE_PRIORITY.MODAL, fn);
    off();
    expect(dispatchEscapeEvent(makeEscEvent())).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it("falls through when higher-priority handlers have nothing active", () => {
    let selected = true;
    registerEscapeHandler(ESCAPE_PRIORITY.INLINE_EDIT, () => false);
    registerEscapeHandler(ESCAPE_PRIORITY.MODAL, () => false);
    registerEscapeHandler(ESCAPE_PRIORITY.SELECTION, () => {
      if (!selected) return false;
      selected = false;
      return "Selection cleared";
    });

    const ev = makeEscEvent();
    expect(dispatchEscapeEvent(ev)).toBe("Selection cleared");
    expect(selected).toBe(false);
    expect(ev.preventDefault).toHaveBeenCalledTimes(1);
  });
});