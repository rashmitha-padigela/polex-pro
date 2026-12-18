import { useEffect, useMemo, useRef } from "react";
import { Line, Html } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { aboveGroundHeight, embedDepth, normalizePoleHeading, type PoleState } from "./types";
import { azimuthPoint, headingToAzimuth, pointerHeading } from "./compass-geometry";
import type { CadAppearance } from "./useCadAppearance";
import { Button } from "@/components/ui/button";
import { cameraAzimuth } from "@/lib/design-orientation";
import { compassRingShowsDegrees, computeLabelScale, visibleWorldSpan } from "@/lib/label-scale";
import { cameraCommand } from "./CameraRig";

export function PoleSelectionBox({ pole, settings, color }: { pole: PoleState; settings: CadAppearance; color: string }) {
  const bottom = -embedDepth(pole), top = aboveGroundHeight(pole);
  const edges = useMemo(() => {
    const r = 1.2;
    const points: [number, number, number][] = [[-r,bottom,-r],[r,bottom,-r],[r,bottom,r],[-r,bottom,r],[-r,top,-r],[r,top,-r],[r,top,r],[-r,top,r]];
    return [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]].map(([a,b]) => [points[a], points[b]]);
  }, [bottom, top]);
  return <group position={[pole.layoutX_ft, 0, 0]}>
    {edges.map((points, i) => <Line key={i} points={points} color={color} lineWidth={settings.thickness} transparent opacity={settings.opacity} dashed={settings.appearance === "dashed"} dashSize={0.8} gapSize={0.5} depthTest={false} renderOrder={10} />)}
    {settings.appearance === "filled" && <mesh position={[0, (top + bottom) / 2, 0]}><boxGeometry args={[2.4, top - bottom, 2.4]} /><meshBasicMaterial color={color} transparent opacity={settings.opacity * 0.12} depthWrite={false} /></mesh>}
  </group>;
}

export function PoleCompass({ pole, color, baseRadius = 0.6, onHeading }: { pole: PoleState; color: string; baseRadius?: number; onHeading?: (degrees: number) => void }) {
  const heading = normalizePoleHeading(pole.headingDeg ?? 0);
  const root = useRef<THREE.Group>(null), needle = useRef<THREE.Group>(null);
  const viewNeedle = useRef<THREE.Group>(null);
  const readout = useRef<HTMLOutputElement>(null);
  const degreeEls = useRef<(HTMLDivElement | null)[]>([null, null, null, null]);
  const worldPos = useRef(new THREE.Vector3());
  const drag = useRef(false), previousEnabled = useRef(true);
  const controls = useThree(state => state.controls) as { enabled: boolean } | null;
  const radius = Math.max(4, baseRadius * 3), inner = baseRadius + 0.18;
  const circle = useMemo(() => Array.from({ length: 145 }, (_, i) => azimuthPoint(i * 2.5, radius)), [radius]);
  useEffect(() => () => { if (drag.current && controls) controls.enabled = previousEnabled.current; }, [controls]);
  useFrame(({ camera, size }) => {
    const bearing = cameraAzimuth(camera.quaternion);
    if (needle.current) needle.current.rotation.y = -headingToAzimuth(heading) * Math.PI / 180;
    if (viewNeedle.current) viewNeedle.current.rotation.y = -bearing * Math.PI / 180;
    if (root.current) {
      root.current.getWorldPosition(worldPos.current);
      const spanFt = visibleWorldSpan(camera, worldPos.current);
      const scale = Math.round(computeLabelScale({ visibleSpanFt: spanFt, kind: "compass", objectSizeFt: radius * 2 }) * 100) / 100;
      const showDegrees = compassRingShowsDegrees(radius, spanFt, size.height);
      for (const el of degreeEls.current) {
        if (!el) continue;
        el.style.opacity = showDegrees ? "1" : "0";
        el.style.visibility = showDegrees ? "visible" : "hidden";
        el.style.pointerEvents = showDegrees ? "auto" : "none";
        el.style.transform = `scale(${scale})`;
      }
      if (readout.current) {
        readout.current.textContent = `View ${bearing.toFixed(1)}° · Pole ${headingToAzimuth(heading).toFixed(1)}°`;
        readout.current.style.transform = `translateY(22px) scale(${scale})`;
      }
    } else if (readout.current) {
      readout.current.textContent = `View ${bearing.toFixed(1)}° · Pole ${headingToAzimuth(heading).toFixed(1)}°`;
    }
  });
  const update = (e: ThreeEvent<PointerEvent>) => {
    if (!root.current || !onHeading) return;
    const worldBase = root.current.getWorldPosition(new THREE.Vector3());
    const point = e.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -worldBase.y), new THREE.Vector3());
    if (!point) return;
    root.current.worldToLocal(point);
    const degrees = pointerHeading(point.x, point.z);
    if (degrees !== null) onHeading(degrees);
  };
  const release = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation(); drag.current = false;
    const target = e.target as (EventTarget & { releasePointerCapture?: (id: number) => void }) | null;
    target?.releasePointerCapture?.(e.pointerId);
    if (controls) controls.enabled = previousEnabled.current;
  };
  const lineProps = { color, depthTest: false, depthWrite: false, renderOrder: 12, transparent: true, opacity: 0.85 };
  const arrow = (degree: number, tip: number) => [azimuthPoint(degree - 2.5, tip - 0.23), azimuthPoint(degree, tip), azimuthPoint(degree + 2.5, tip - 0.23)];
  return <group ref={root} position={[pole.layoutX_ft, 0.02, 0]} name={`pole-compass-${pole.id}`}>
    <Line points={circle} {...lineProps} lineWidth={0.7} opacity={0.38} />
    {Array.from({ length: 72 }, (_, i) => {
      const degree = i * 5, major = degree % 30 === 0 || degree % 45 === 0;
      const length = major ? 0.5 : degree % 10 === 0 ? 0.35 : 0.2;
      return <Line key={degree} points={[azimuthPoint(degree, radius - length), azimuthPoint(degree, radius)]} {...lineProps} lineWidth={major ? 1.3 : 0.8} />;
    })}
    {[0, 90, 180, 270].map((degree, idx) => <group key={degree}>
      <Line points={[azimuthPoint(degree, inner), azimuthPoint(degree, radius + 0.3)]} {...lineProps} lineWidth={1} />
      <Line points={arrow(degree, radius + 0.3)} {...lineProps} lineWidth={1.4} />
      <Html position={azimuthPoint(degree, radius + 0.85)} center zIndexRange={[20, 0]}>
        <div ref={(el) => { degreeEls.current[idx] = el; }} style={{ transformOrigin: "50% 50%" }}>
          <ButtonDegree degree={degree} onHeading={() => cameraCommand({ kind: "bearing", degrees: degree })} />
        </div>
      </Html>
    </group>)}
    <group ref={needle} position={[0, 0.005, 0]}>
      <Line points={[azimuthPoint(0, inner), azimuthPoint(0, radius - 0.65)]} {...lineProps} lineWidth={2.5} />
      <Line points={arrow(0, radius - 0.65)} {...lineProps} lineWidth={2.5} />
    </group>
    <group ref={viewNeedle} position={[0, 0.015, 0]} name={`camera-bearing-${pole.id}`}>
      <Line points={[azimuthPoint(0, radius + 0.35), azimuthPoint(0, radius + 1)]} {...lineProps} lineWidth={2} dashed dashSize={0.12} gapSize={0.08} />
      <Line points={arrow(0, radius + 1)} {...lineProps} lineWidth={1.4} />
    </group>
    <Html position={[0, 0.1, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
      <output ref={readout} aria-label={`Orientation of ${pole.label}`} style={{ transform: "translateY(22px) scale(1)", transformOrigin: "50% 0%" }} className="cad-scene-label cad-scene-label--readout block">View 0.0° · Pole {headingToAzimuth(heading).toFixed(1)}°</output>
    </Html>
    {onHeading && <mesh rotation={[-Math.PI / 2, 0, 0]}
      onPointerDown={e => { e.stopPropagation(); drag.current = true; if (controls) { previousEnabled.current = controls.enabled; controls.enabled = false; } const target = e.target as (EventTarget & { setPointerCapture?: (id: number) => void }) | null; target?.setPointerCapture?.(e.pointerId); update(e); }}
      onPointerMove={e => { if (drag.current) { e.stopPropagation(); update(e); } }}
      onPointerUp={release} onPointerCancel={release}
      onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <ringGeometry args={[Math.max(inner, radius - 0.8), radius + 0.5, 96]} />
      <meshBasicMaterial transparent opacity={0} colorWrite={false} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>}
  </group>;
}

function ButtonDegree({ degree, onHeading }: { degree: number; onHeading?: (degrees: number) => void }) {
  return <Button variant="ghost" size="sm" className="h-6 min-w-6 px-1 text-[10px] font-mono font-medium text-foreground" title={`Look toward ${degree}°`} aria-label={`Look toward ${degree} degrees`} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); onHeading?.(degree); }}>{degree}°</Button>;
}