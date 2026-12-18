import { describe, expect, it } from "vitest";
import { readWorkspaceLayout, workspaceShortcut, WORKSPACE_PANELS } from "@/components/pole-designer/workspace-layout";
const event = { key: "f", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
describe("CAD workspace layout rules", () => {
  it("uses F for focus without triggering while editing", () => {
    expect(workspaceShortcut(event, false)).toBe("focus");
    expect(workspaceShortcut(event, true)).toBeNull();
    expect(workspaceShortcut({ ...event, ctrlKey: true }, false)).toBeNull();
  });
  it("uses Ctrl+Shift+R for layout reset", () => {
    expect(workspaceShortcut({ ...event, key: "R", ctrlKey: true, shiftKey: true }, false)).toBe("reset");
    expect(workspaceShortcut({ ...event, key: "r", ctrlKey: true }, false)).toBeNull();
  });
  it("rejects corrupt layouts and layouts without the existing viewport", () => {
    expect(readWorkspaceLayout("bad json")).toBeNull();
    expect(readWorkspaceLayout('{"grid":{},"panels":{}}')).toBeNull();
    expect(readWorkspaceLayout('{"grid":{},"panels":{"viewport":{},"unknown":{}}}')).toBeNull();
    expect(readWorkspaceLayout('{"grid":{},"panels":{"viewport":{},"poles":{}}}')).not.toBeNull();
  });
  it("keeps every registered tool unique and separates left right bottom tools", () => {
    expect(new Set(WORKSPACE_PANELS.map((p) => p.id)).size).toBe(14);
    expect(WORKSPACE_PANELS.find((p) => p.id === "analysis")?.edge).toBe("right");
    expect(WORKSPACE_PANELS.find((p) => p.id === "downloads")?.edge).toBe("bottom");
  });
});