import { useRef, type ReactNode } from "react";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { computeLabelScale, visibleWorldSpan, type SceneLabelKind } from "@/lib/label-scale";
import { cn } from "@/lib/utils";

export type SceneLabelAnchor = "above" | "center" | "below";

export interface SceneLabelProps {
  position: [number, number, number];
  kind: SceneLabelKind;
  objectSizeFt?: number;
  anchor?: SceneLabelAnchor;
  active?: boolean;
  zIndexRange?: [number, number];
  className?: string;
  ariaLabel?: string;
  children: ReactNode;
}

const ANCHOR_TRANSLATE: Record<SceneLabelAnchor, string> = {
  above: "translate(-50%, calc(-100% - 6px))",
  center: "translate(-50%, -50%)",
  below: "translate(-50%, 6px)",
};

const ANCHOR_ORIGIN: Record<SceneLabelAnchor, string> = {
  above: "50% 100%",
  center: "50% 50%",
  below: "50% 0%",
};

const VARIANT_CLASS: Record<SceneLabelKind, string> = {
  pole: "cad-scene-label--pole",
  tower: "cad-scene-label--pole",
  device: "cad-scene-label--device",
  equipment: "cad-scene-label--device",
  connection: "cad-scene-label--connection",
  dimension: "cad-scene-label--dimension",
  compass: "cad-scene-label--readout",
};

/**
 * Camera-zoom-responsive 3D HTML label with strict min/max scale bounds.
 * Never uses Drei's unbounded `distanceFactor`, preventing oversized banners on zoom-in
 * and unreadable specks on zoom-out across both Perspective and Orthographic cameras.
 */
export function SceneLabel({
  position,
  kind,
  objectSizeFt,
  anchor = "above",
  active = false,
  zIndexRange,
  className,
  ariaLabel,
  children,
}: SceneLabelProps) {
  const groupRef = useRef<THREE.Group>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const worldPos = useRef(new THREE.Vector3());
  const lastScale = useRef<number>(-1);

  useFrame(({ camera }) => {
    const g = groupRef.current;
    const el = boxRef.current;
    if (!g || !el) return;
    g.getWorldPosition(worldPos.current);
    const spanFt = visibleWorldSpan(camera, worldPos.current);
    const scale = computeLabelScale({ visibleSpanFt: spanFt, kind, objectSizeFt });
    const rounded = Math.round(scale * 100) / 100;
    if (rounded !== lastScale.current) {
      lastScale.current = rounded;
      el.style.transform = `${ANCHOR_TRANSLATE[anchor]} scale(${rounded})`;
    }
  });

  const range: [number, number] = zIndexRange ?? (active ? [30, 15] : [18, 0]);

  return (
    <group ref={groupRef} position={position}>
      <Html zIndexRange={range} style={{ pointerEvents: "none" }}>
        <div
          ref={boxRef}
          role={ariaLabel ? "status" : undefined}
          aria-label={ariaLabel}
          data-scene-label={kind}
          style={{
            transform: `${ANCHOR_TRANSLATE[anchor]} scale(1)`,
            transformOrigin: ANCHOR_ORIGIN[anchor],
          }}
          className={cn(
            "cad-scene-label",
            VARIANT_CLASS[kind],
            active && "cad-scene-label--active",
            className,
          )}
        >
          {children}
        </div>
      </Html>
    </group>
  );
}