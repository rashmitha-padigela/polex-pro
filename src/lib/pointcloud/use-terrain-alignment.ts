import { useEffect } from "react";
import type { PoleState } from "@/components/pole-designer/types";
import { anchorPole, buildGeoFrame, resolveCloudCrs } from "./alignment";
import { geoDesignToCloud } from "./geo";
import { updateSettings, usePointCloud } from "./store";
import { anchorSurfaceZ } from "./snap";

/** Alignment is workspace-owned, so closing the existing inspector cannot disable synchronization. */
export function useTerrainAlignment(poles: PoleState[], projectCrs: string) {
  const state = usePointCloud();
  useEffect(() => {
    if (state.settings.projectCrs !== projectCrs) updateSettings({ projectCrs });
    if (state.settings.manualAlign) return;
    const anchor = anchorPole(poles);
    if (!anchor || !state.datasets.length || !resolveCloudCrs(state.datasets, state.settings.crs).text) return;
    try {
      const { frame, units } = buildGeoFrame(poles, state.datasets, state.settings.crs);
      const old = state.settings.geo;
      const at = geoDesignToCloud(frame, frame.anchorLayout.x, frame.anchorLayout.z);
      const refZ = anchorSurfaceZ(state.terrain, state.datasets, at.X, at.Y, { units, geo: frame });
      const targetZ = refZ?.z ?? 0;
      const sameFrame = old?.code === frame.code && old.def === frame.def && old.ref.lat === frame.ref.lat && old.ref.lng === frame.ref.lng && old.anchorLayout.x === frame.anchorLayout.x && old.anchorLayout.z === frame.anchorLayout.z;
      const sameOrigin = state.settings.origin != null && Math.abs(state.settings.origin.x - at.X) < 1e-6 && Math.abs(state.settings.origin.y - at.Y) < 1e-6 && Math.abs(state.settings.origin.z - targetZ) < 1e-6;
      if (sameFrame && sameOrigin && state.settings.units === units) return;
      updateSettings({
        geo: frame, units, origin: { x: at.X, y: at.Y, z: targetZ }, rotation_deg: 0,
        alignNote: refZ?.fromAnchor
          ? "Design ground level set to the cloud ground under the anchor pole."
          : refZ
            ? "No cloud ground under the anchor pole — design ground level set to the lowest ground point."
            : null,
      });
    } catch {
      // The existing coordinate matching report provides the specific missing-CRS/control-point reason.
    }
  }, [poles, projectCrs, state.datasets, state.terrain, state.settings.crs, state.settings.projectCrs, state.settings.geo, state.settings.origin, state.settings.units, state.settings.manualAlign]);
}