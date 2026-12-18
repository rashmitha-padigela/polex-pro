// Renders an imported PLS-CADD network inside the designer's 3D view.
// Geometry comes straight from the parsed KMZ (see lib/importers/plscadd),
// batched per asset type so very large transmission lines stay interactive.
// Visibility follows the same per-type layer toggles as the map view, and the
// selected asset is drawn again in highlight colour on top.

import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { buildPlsScene3D, type PlsScene3D } from "@/lib/importers/plscadd/scene3d";
import type { PlsAssetType, PlsCaddModel } from "@/lib/importers/plscadd/types";

export function usePlsScene3D(
  model: PlsCaddModel | null,
  anchor?: { lat: number; lng: number } | null,
): PlsScene3D | null {
  return useMemo(
    () => (model ? buildPlsScene3D(model, anchor ?? null) : null),
    [model, anchor?.lat, anchor?.lng],
  );
}

/** Frames the imported extent once per model so it is never off-screen. */
function FitCamera({ scene3d }: { scene3d: PlsScene3D }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as
    | { target: THREE.Vector3; maxDistance: number; update: () => void }
    | null;
  useEffect(() => {
    const [cx, cy, cz] = scene3d.center;
    const d = Math.max(60, scene3d.radius_ft * 1.9);
    const persp = camera as THREE.PerspectiveCamera;
    if (persp.isPerspectiveCamera) {
      persp.far = Math.max(persp.far, d * 12);
      persp.near = Math.max(0.1, d / 20000);
      persp.updateProjectionMatrix();
    }
    camera.position.set(cx + d * 0.6, cy + d * 0.5, cz + d * 0.6);
    if (controls) {
      controls.maxDistance = Math.max(controls.maxDistance, d * 6);
      controls.target.set(cx, cy, cz);
      controls.update();
    } else {
      camera.lookAt(cx, cy, cz);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene3d]);
  return null;
}

export function PlsScene3DLayer({
  scene3d, visibleTypes, selectedAssetId, fit = true,
}: {
  scene3d: PlsScene3D;
  visibleTypes?: Set<string> | null;
  selectedAssetId?: string | null;
  fit?: boolean;
}) {
  const visible = (t: PlsAssetType) => !visibleTypes || visibleTypes.has(t);
  const highlightLines = selectedAssetId ? scene3d.assetLines.get(selectedAssetId) : undefined;
  const highlightPoints = selectedAssetId ? scene3d.assetPoints.get(selectedAssetId) : undefined;

  return (
    <group>
      {fit && <FitCamera scene3d={scene3d} />}
      {scene3d.lines.map((batch) => (
        <lineSegments key={`l-${batch.type}`} visible={visible(batch.type)} frustumCulled={false}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[batch.positions, 3]} />
          </bufferGeometry>
          <lineBasicMaterial color={batch.color} transparent opacity={0.95} />
        </lineSegments>
      ))}
      {scene3d.points.map((batch) => (
        <points key={`p-${batch.type}`} visible={visible(batch.type)} frustumCulled={false}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[batch.positions, 3]} />
          </bufferGeometry>
          <pointsMaterial color={batch.color} size={4} sizeAttenuation={false} />
        </points>
      ))}
      {highlightLines && (
        <lineSegments frustumCulled={false} renderOrder={10}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[highlightLines, 3]} />
          </bufferGeometry>
          <lineBasicMaterial color="#f59e0b" depthTest={false} />
        </lineSegments>
      )}
      {highlightPoints && (
        <points frustumCulled={false} renderOrder={10}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[highlightPoints, 3]} />
          </bufferGeometry>
          <pointsMaterial color="#f59e0b" size={10} sizeAttenuation={false} depthTest={false} />
        </points>
      )}
    </group>
  );
}
