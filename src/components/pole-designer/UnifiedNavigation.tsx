import { useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { GizmoHelper, GizmoViewcube, Html } from "@react-three/drei";
import { Crosshair, Maximize2, RotateCcw, RotateCw, Terminal, ZoomIn, ZoomOut } from "lucide-react";
import { Vector3 } from "three";
import { cameraAzimuth, cubeDirection, CUBE_FACES, CAD_NORTH } from "@/lib/design-orientation";
import { Button } from "@/components/ui/button";
import { cameraCommand } from "./CameraRig";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";

/** One camera, one scene: cube, toolbar and diagnostics share the live CAD camera. */
export function UnifiedNavigation({ activePoleId, colors }: { activePoleId: string; colors: { panel: string; selection: string; highlight: string } }) {
  const { camera, gl, size } = useThree();
  const controls = useThree(s => s.controls) as unknown as { target: Vector3 } | null;
  const [debug, setDebug] = useState(false);
  const telemetry = useRef<HTMLPreElement>(null);
  const elapsed = useRef(0);
  const direction = useRef(new Vector3());
  const compass = useRef<HTMLDivElement>(null);
  const bearing = useRef<HTMLOutputElement>(null);
  const projectedNorth = useRef(new Vector3());
  useEscapeHandler(ESCAPE_PRIORITY.TOOL_STEP, () => {
    if (!debug) return false;
    setDebug(false);
    return "Closed navigation diagnostics";
  }, debug);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[contenteditable=true]"))) return;
      if (e.key.toLowerCase() === "d") { e.preventDefault(); setDebug(v => !v); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useFrame((_, delta) => {
    gl.domElement.dataset['sceneReady'] = "true";
    const angle = cameraAzimuth(camera.quaternion);
    // Project world North onto screen axes, including exact top/bottom and camera roll.
    projectedNorth.current.copy(CAD_NORTH).applyQuaternion(camera.quaternion.clone().invert());
    const north = projectedNorth.current;
    const rotation = Math.hypot(north.x, north.y) > 1e-8 ? Math.atan2(north.x, north.y) * 180 / Math.PI : -angle;
    if (compass.current) compass.current.style.transform = `rotate(${rotation}deg)`;
    if (bearing.current) bearing.current.textContent = `${angle.toFixed(1)}°`;
    gl.domElement.dataset['cameraAzimuth'] = angle.toFixed(4);
    if (!debug || !telemetry.current) return;
    elapsed.current += delta;
    if (elapsed.current < 1 / 30) return;
    elapsed.current = 0;
    camera.getWorldDirection(direction.current);
    const d = direction.current;
    const target = controls?.target ?? new Vector3();
    telemetry.current.textContent = `Heading  ${angle.toFixed(2)}°\nPitch    ${(Math.asin(Math.max(-1, Math.min(1, d.y))) * 180 / Math.PI).toFixed(2)}°\nDistance ${camera.position.distanceTo(target).toFixed(2)} ft\nTarget   ${target.toArray().map(v => v.toFixed(2)).join(", ")} ft\nQuat     ${camera.quaternion.toArray().map(v => v.toFixed(3)).join(", ")}\nDraws    ${gl.info.render.calls}`;
  });
  const actions = [
    { label: "Zoom In", Icon: ZoomIn, run: () => cameraCommand({ kind: "zoom", factor: 0.7 }) },
    { label: "Zoom Out", Icon: ZoomOut, run: () => cameraCommand({ kind: "zoom", factor: 1.4 }) },
    { label: "Reset View", Icon: RotateCcw, run: () => cameraCommand({ kind: "fit", scope: "all", dir: "iso" }) },
    { label: "Fit to Screen", Icon: Maximize2, run: () => cameraCommand({ kind: "fit", scope: "all" }) },
    { label: "Focus Selected Pole", Icon: Crosshair, run: () => cameraCommand({ kind: "focus", poleId: activePoleId }) },
    { label: "Rotate counter-clockwise 90 degrees", Icon: RotateCcw, run: () => cameraCommand({ kind: "orbitStep", radians: Math.PI / 2 }) },
    { label: "Rotate clockwise 90 degrees", Icon: RotateCw, run: () => cameraCommand({ kind: "orbitStep", radians: -Math.PI / 2 }) },
  ];
  return <>
    <GizmoHelper alignment="bottom-right" margin={size.width < 500 ? [56, 116] : [72, 128]}>
      <GizmoViewcube faces={CUBE_FACES} font="600 18px IBM Plex Mono, monospace" color={colors.panel} textColor={colors.highlight} strokeColor={colors.selection} hoverColor={colors.selection}
        onClick={e => {
          e.stopPropagation();
          const v = cubeDirection(e.object.position, e.face?.normal);
          if (v) cameraCommand({ kind: "orient", direction: v.toArray(), orthographic: [v.x, v.y, v.z].filter(n => Math.abs(n) > 1e-8).length === 1 });
          return null;
        }} />
    </GizmoHelper>
    <Html fullscreen calculatePosition={(_, __, viewport) => [viewport.width / 2, viewport.height / 2]} style={{ pointerEvents: "none" }}>
      <div className="pointer-events-none absolute inset-0" onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
        <div aria-label="Navigation compass" className="pointer-events-auto absolute right-3 top-3 flex flex-col items-center gap-1">
          <div ref={compass} className="relative h-20 w-20 rounded-full border-2 border-primary/60 bg-surface/95 shadow-elevation-2">
            <span className="pointer-events-none absolute left-1/2 top-1/2 h-7 w-1 -translate-x-1/2 -translate-y-full rounded-full bg-destructive" />
            <span className="pointer-events-none absolute left-1/2 top-1/2 h-7 w-1 -translate-x-1/2 rounded-full bg-primary" />
            {[{ name: "North", label: "N", degree: 0, className: "top-0 left-1/2 -translate-x-1/2 text-destructive" },
              { name: "East", label: "E", degree: 90, className: "right-0 top-1/2 -translate-y-1/2" },
              { name: "South", label: "S", degree: 180, className: "bottom-0 left-1/2 -translate-x-1/2" },
              { name: "West", label: "W", degree: 270, className: "left-0 top-1/2 -translate-y-1/2" }].map(d =>
              <span key={d.name} className={`absolute ${d.className}`}><Button variant="ghost" size="icon" title={`Look ${d.name} (${d.degree}°)`} aria-label={`Look ${d.name}`} className="h-6 w-6 text-[10px] font-semibold" onClick={() => cameraCommand({ kind: "bearing", degrees: d.degree })}>{d.label}</Button></span>)}
          </div>
          <output ref={bearing} aria-label="Camera bearing" className="rounded border border-border bg-surface/95 px-1.5 text-[10px] font-mono text-foreground">0.0°</output>
        </div>
        <div role="toolbar" aria-label="3D View navigation" className="pointer-events-auto absolute bottom-3 left-1/2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-0.5 rounded-md border border-border bg-surface/95 p-1 shadow-elevation-2">
          {actions.map(({ label, Icon, run }) => <Button key={label} variant="ghost" size="icon" title={label} aria-label={label} onClick={run} className="h-8 w-8 shrink-0 sm:h-9 sm:w-9"><Icon /></Button>)}
          <Button variant="ghost" size="icon" title="Navigation diagnostics (D)" aria-label="Navigation diagnostics" aria-pressed={debug} onClick={() => setDebug(v => !v)} className="h-8 w-8 shrink-0 sm:h-9 sm:w-9"><Terminal /></Button>
        </div>
        {debug && <pre ref={telemetry} aria-label="Navigation telemetry" className="pointer-events-auto absolute bottom-16 left-2 max-w-[calc(100%-1rem)] overflow-x-auto rounded-md border border-border bg-surface/95 p-3 text-[10px] text-foreground shadow-elevation-2" />}
      </div>
    </Html>
  </>;
}