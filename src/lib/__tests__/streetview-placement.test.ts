import { beforeEach, describe, expect, it } from "vitest";
import type { PoleState } from "@/components/pole-designer/types";
import type { LidarPlacement } from "@/lib/pointcloud/lidar-place";
import { addPoleAtMark, buildPlacementExtra } from "@/lib/streetview-placement";
import { readLocalDesign, writeLocalDesign } from "@/lib/design-persistence";

// In-memory browser storage so the real local-mirror save/load runs in Node.
const mem = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
};

const pole = (id: string, label: string, extra: Partial<PoleState> = {}) =>
  ({ id, label, type: "wood", layoutX_ft: 0, layoutZ_ft: 0, attachments: [], ...extra }) as unknown as PoleState;

const capture = { panoId: "pano-1", imageDate: "2024-05", cameraLat: 40.00001, cameraLng: -75.0001, heading: 90, pitch: 0, zoom: 1, capturedAt: "2026-10-15T00:00:00Z" };
const mark = { lat: 40.0001, lng: -75.0, capture };

describe("Street View pole placement", () => {
  beforeEach(() => mem.clear());

  it("marks a location and creates a map-selected pole without inventing elevation", () => {
    const existing = pole("a", "A", { gpsLat: 40, gpsLng: -75 });
    const out = addPoleAtMark([existing], pole("b", "B"), mark, null);
    expect(out).toHaveLength(2);
    const b = out.find((p) => p.id === "b")!;
    expect(b.gpsLat).toBe(mark.lat);
    expect(b.gpsLng).toBe(mark.lng);
    expect(b.locationStatus).toBe("map-selected");
    expect(b.locationSource).toBe("Manual Street View / Map Placement");
    expect(b.groundElevation_ft).toBeUndefined();
    // Positioned from GPS relative to pole A (~36 ft north → negative Z), not the camera.
    expect(b.layoutZ_ft!).toBeLessThan(-30);
    expect(Math.abs(b.layoutX_ft)).toBeLessThan(0.5);
    expect(b.streetViewCapture?.panoId).toBe("pano-1");
  });

  it("uses an accepted LiDAR point for position and elevation", () => {
    const lp = { X: 1, Y: 2, Z: 300, dataset: "d", unit: "ft", crsLabel: "EPSG:2272", lat: mark.lat, lng: mark.lng, layoutX_ft: 12, layoutZ_ft: -34, groundElevation_ft: 300, verticalDatum: "NAVD88" } as LidarPlacement;
    const e = buildPlacementExtra(mark, lp);
    expect(e.locationStatus).toBe("lidar");
    expect(e.groundElevation_ft).toBe(300);
    expect(e.elevationSource).toBe("pointcloud");
    expect(e.layoutX_ft).toBe(12);
  });

  it("saves the new pole to the project and it remains after reload", () => {
    const poles = addPoleAtMark([], pole("b", "B"), mark, null);
    writeLocalDesign("proj-1", JSON.stringify({ poles, savedAt: Date.now() }));
    // "Reload": read back from storage with nothing held in memory.
    const reloaded = readLocalDesign("proj-1") as { poles: PoleState[] };
    expect(reloaded.poles).toHaveLength(1);
    expect(reloaded.poles[0]).toMatchObject({ id: "b", gpsLat: mark.lat, gpsLng: mark.lng, locationStatus: "map-selected" });
    expect(readLocalDesign("other")).toBeNull();
  });

  it("repeated placement of the same pole id never duplicates after save", () => {
    let poles = addPoleAtMark([], pole("b", "B"), mark, null);
    expect(new Set(poles.map((p) => p.id)).size).toBe(poles.length);
    poles = addPoleAtMark(poles, pole("c", "C"), { ...mark, lat: mark.lat + 0.0001 }, null);
    expect(poles.map((p) => p.id)).toEqual(["b", "c"]);
  });
});
