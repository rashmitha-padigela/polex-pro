// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoordinateSystemDialog } from "@/components/crs/CoordinateSystemDialog";
import { TerrainControls } from "@/components/pole-designer/TerrainControls";
import { useTerrainAlignment } from "@/lib/pointcloud/use-terrain-alignment";
import { __resetPointCloud, addGroundPoints, getPointCloudState, updateSettings } from "@/lib/pointcloud/store";
import type { ProjectCrsConfig } from "@/lib/crs/persistence";
import type { PoleState } from "@/components/pole-designer/types";

vi.mock("@/components/crs/CrsAreaMap", () => ({
  CrsAreaMap: () => React.createElement("div", { "data-testid": "mock-crs-map" }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_POLES: PoleState[] = [
  {
    id: "p1", label: "P1", type: "wood", poleClass: "4", height_ft: 40, groundEmbed_ft: 6,
    layoutX_ft: 0, layoutZ_ft: 0, gpsLat: 30.3494, gpsLng: -97.5222, attachments: [],
  },
];

function Harness({ onConfirmSpy }: { onConfirmSpy: (cfg: ProjectCrsConfig) => void }) {
  const [open, setOpen] = useState(false);
  const [projectCrs, setProjectCrs] = useState<ProjectCrsConfig | null>(null);
  const activeCode = projectCrs?.id && projectCrs.id !== "UNKNOWN" ? projectCrs.id : "EPSG:4326";
  useTerrainAlignment(TEST_POLES, activeCode);

  return React.createElement(
    "div",
    null,
    React.createElement(TerrainControls, {
      projectCrs: activeCode,
      onCoordinateSystem: () => setOpen(true),
    }),
    React.createElement(CoordinateSystemDialog, {
      open,
      initialCrs: projectCrs,
      projectCrsId: activeCode,
      onClose: () => setOpen(false),
      onConfirm: (cfg) => {
        setProjectCrs(cfg);
        onConfirmSpy(cfg);
      },
    }),
  );
}

describe("CoordinateSystemDialog + TerrainControls integration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    __resetPointCloud();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("opens, selects, confirms, closes, and reopens without violating Rules of Hooks and syncs to TIN/LiDAR store", async () => {
    updateSettings({ tinMaxEdge: 30, units: "m" });
    await addGroundPoints(
      [[642000, 3358000, 163.5], [642020, 3358000, 163.6], [642000, 3358020, 163.7]],
      "EPSG:32614",
      { source: "Test survey", title: "Test TIN", license: "Test", url: "" },
    );
    const confirmed: ProjectCrsConfig[] = [];

    await act(async () => {
      root.render(React.createElement(Harness, { onConfirmSpy: (c) => confirmed.push(c) }));
    });

    // Click "Coordinate System" in TerrainControls (open: false -> true)
    const openBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Coordinate System"),
    );
    expect(openBtn).toBeDefined();

    await act(async () => {
      openBtn!.click();
    });
    // Allow async list + details load
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("Coordinate System Selection");

    // Click OK to apply default NAD83 Texas South Central (EPSG:32140)
    const okBtn = Array.from(dialog!.querySelectorAll("button")).find((b) => b.textContent?.trim() === "OK");
    expect(okBtn).toBeDefined();

    await act(async () => {
      okBtn!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // Dialog closed cleanly (open: true -> false) and confirmed EPSG:32140
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.id).toBe("EPSG:32140");

    // Terrain/LiDAR store received projectCrs while preserving source CRS EPSG:32614 and TIN surface
    const pc = getPointCloudState();
    expect(pc.settings.projectCrs).toBe("EPSG:32140");
    expect(pc.datasets[0]?.crs).toBe("EPSG:32614");
    expect(pc.terrain?.tin?.triangles.length ?? 0).toBeGreaterThan(0);
    expect(container.textContent).toContain("EPSG:32140");

    // Reopen dialog again (open: false -> true) and cancel without error
    await act(async () => {
      openBtn!.click();
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  });
});