// 3D viewer camera: Fit to Screen, pole navigation, standard views and smooth
// animated moves on top of the existing OrbitControls. Camera actions never
// touch pole or point-cloud coordinates — only the camera and orbit target.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import {
  Maximize, Crosshair, ZoomIn, ZoomOut, RotateCcw, ArrowDownToLine, PanelLeft, PanelTop, Rotate3d,
  ChevronLeft, ChevronRight, List, Mountain, UtilityPole, Ruler,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { aboveGroundHeight, type PoleState } from "@/components/pole-designer/types";
import { cloudToDesign, effectiveOrigin, unitToFt, usePointCloud } from "@/lib/pointcloud/store";
import { liveBaseY } from "@/lib/pointcloud/snap";
import { expandPoleBox } from "@/lib/pointcloud/pole-bounds";
import { focusObjectBounds } from "@/lib/design-navigation";
import { bearingOutward, interpolateView, viewQuaternion, CAD_UP } from "@/lib/design-orientation";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";
import { Button } from "@/components/ui/button";

// ── Command bus (DOM toolbar → in-canvas rig) ───────────────────────────────
export type FitScope = "all" | "poles" | "ground" | "selected";
export type ViewDir = "keep" | "top" | "front" | "side" | "iso";
export type CamCmd =
  | { kind: "fit"; scope: FitScope; dir?: ViewDir; visibleOnly?: boolean }
  | { kind: "focus"; poleId: string; at?: "base" | "mid" }
  | { kind: "zoom"; factor: number }
  | { kind: "focusAt"; x: number; y: number; z: number; height: number }
  | { kind: "focusObject"; min: [number, number, number]; max: [number, number, number] }
  | { kind: "orient"; direction: [number, number, number]; orthographic?: boolean }
  | { kind: "bearing"; degrees: number }
  | { kind: "orbitStep"; radians: number }
  | { kind: "view"; dir: ViewDir };
let cmd: { seq: number; c: CamCmd | null } = { seq: 0, c: null };
const subs = new Set<() => void>();
export function cameraCommand(c: CamCmd) { cmd = { seq: cmd.seq + 1, c }; subs.forEach((f) => f()); }
const useCmd = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => cmd, () => cmd);

const DIRS: Record<Exclude<ViewDir, "keep">, THREE.Vector3> = {
  top: new THREE.Vector3(0, 1, 0),
  front: new THREE.Vector3(0, 0, 1),
  side: new THREE.Vector3(1, 0, 0),
  iso: new THREE.Vector3(0.6, 0.55, 0.6).normalize(),
};

type Box = THREE.Box3;
function poleBox(p: PoleState, _ref: number | null, box: Box) {
  return expandPoleBox(p, liveBaseY(p), box);
}

/** Inside <Canvas>: executes camera commands with smooth eased motion and adaptive clipping planes. */
export function CameraRig({ poles, selectedPoleIds, activePoleId }: { poles: PoleState[]; selectedPoleIds: string[]; activePoleId: string }) {
  const { camera, size, gl, invalidate, set } = useThree();
  const controls = useThree((st) => st.controls) as unknown as { target: THREE.Vector3; update: () => void; maxDistance: number; minDistance: number; enabled: boolean; enableDamping: boolean } | null;
  const pc = usePointCloud();
  const o = effectiveOrigin(pc);
  const u = unitToFt(pc.settings);
  const ref = o ? o.z * u : null;
  const perspective = useRef(camera as THREE.PerspectiveCamera);
  const orthographic = useRef<THREE.OrthographicCamera | null>(null);
  const anim = useRef<{ camera: THREE.PerspectiveCamera | THREE.OrthographicCamera; q0: THREE.Quaternion; q1: THREE.Quaternion; r0: number; r1: number; t0: THREE.Vector3; t1: THREE.Vector3; k: number } | null>(null);
  const controlEnabled = useRef(true);
  const verticalHold = useRef(false);
  const releaseControls = () => {
    anim.current = null;
    verticalHold.current = false;
    camera.up.copy(CAD_UP);
    if (controls) controls.enabled = controlEnabled.current;
  };
  useEffect(() => {
    if (controls && (anim.current || verticalHold.current)) controls.enabled = false;
  }, [controls]);
  useEffect(() => {
    const cam = orthographic.current;
    if (!cam) return;
    const halfHeight = (cam.top - cam.bottom) / 2;
    cam.left = -halfHeight * size.width / Math.max(size.height, 1);
    cam.right = -cam.left;
    cam.updateProjectionMatrix();
  }, [size.width, size.height]);
  const c = useCmd();
  useEscapeHandler(ESCAPE_PRIORITY.TOOL_STEP, () => {
    if (!anim.current) return false;
    releaseControls();
    return "View transition cancelled";
  }, true);
  useEffect(() => {
    const cancel = () => { if (anim.current || verticalHold.current) releaseControls(); };
    gl.domElement.addEventListener("pointerdown", cancel, true);
    gl.domElement.addEventListener("wheel", cancel, { passive: true, capture: true });
    return () => {
      gl.domElement.removeEventListener("pointerdown", cancel, true);
      gl.domElement.removeEventListener("wheel", cancel, true);
    };
  }, [gl, camera, controls]);

  const groundBox = (visibleOnly: boolean) => {
    const box = new THREE.Box3();
    if (!o) {
      for (const p of poles) {
        const y = liveBaseY(p), z = p.layoutZ_ft ?? 0;
        box.expandByPoint(new THREE.Vector3(p.layoutX_ft - 30, y, z - 30));
        box.expandByPoint(new THREE.Vector3(p.layoutX_ft + 30, y, z + 30));
      }
      return box;
    }
    for (const d of pc.datasets) {
      if (visibleOnly && !d.visible) continue;
      const b = d.bounds;
      if (![b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ].every(Number.isFinite) || !d.count) continue;
      for (const X of [b.minX, b.maxX]) for (const Y of [b.minY, b.maxY]) for (const Z of [b.minZ, b.maxZ]) {
        const q = cloudToDesign(o, u, X, Y, Z); box.expandByPoint(new THREE.Vector3(q.x, q.y, q.z));
      }
    }
    return box;
  };

  const moveTo = (target: THREE.Vector3, dist: number, dir: THREE.Vector3, projection?: boolean) => {
    if (!Number.isFinite(dist) || dist < 1e-6 || ![dir.x, dir.y, dir.z].every(Number.isFinite) || dir.lengthSq() < 1e-8) return;
    let cam = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const oldPosition = camera.position.clone(), oldQuaternion = camera.quaternion.clone();
    if (projection !== undefined) {
      if (projection) {
        const halfHeight = dist * Math.tan(perspective.current.fov * Math.PI / 360);
        const halfWidth = halfHeight * size.width / Math.max(1, size.height);
        const ortho = orthographic.current ?? new THREE.OrthographicCamera();
        ortho.left = -halfWidth; ortho.right = halfWidth; ortho.top = halfHeight; ortho.bottom = -halfHeight; ortho.zoom = 1;
        orthographic.current = ortho;
        cam = ortho;
      } else cam = perspective.current;
      cam.position.copy(oldPosition); cam.quaternion.copy(oldQuaternion);
      if (cam !== camera) set({ camera: cam });
    }
    cam.near = Math.max(0.05, dist / 2000);
    cam.far = Math.max(cam.far, dist * 20 + 2000);
    cam.updateProjectionMatrix();
    if (controls) {
      if (!anim.current && !verticalHold.current) controlEnabled.current = controls.enabled;
      // Flush damping before starting a single-owner camera transition.
      const damping = controls.enableDamping;
      controls.enableDamping = false; controls.update(); controls.enableDamping = damping;
      controls.enabled = false;
      controls.maxDistance = Math.max(controls.maxDistance, dist * 6);
    }
    const q1 = viewQuaternion(dir);
    const t0 = controls?.target.clone() ?? target.clone();
    anim.current = { camera: cam, q0: oldQuaternion, q1, r0: oldPosition.distanceTo(t0), r1: dist, t0, t1: target.clone(), k: 0 };
    verticalHold.current = Math.abs(dir.clone().normalize().y) > 1 - 1e-8;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) anim.current.k = 1;
    invalidate();
  };
  const currentDir = () => {
    const t = controls?.target ?? new THREE.Vector3();
    const d = camera.position.clone().sub(t);
    return d.lengthSq() > 1e-9 ? d.normalize() : DIRS.iso.clone();
  };
  const fitBox = (box: Box, dir: ViewDir) => {
    if (box.isEmpty()) return false;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const vf = (perspective.current.fov * Math.PI) / 180;
    const hf = 2 * Math.atan(Math.tan(vf / 2) * (size.width / Math.max(1, size.height)));
    const r = Math.max(sphere.radius, 5);
    const dist = (r / Math.sin(Math.min(vf, hf) / 2)) * 1.1; // 10 % margin
    moveTo(sphere.center, dist, dir === "keep" ? currentDir() : DIRS[dir].clone(), dir === "keep" ? camera instanceof THREE.OrthographicCamera : dir !== "iso");
    return true;
  };

  useEffect(() => {
    const k = c.c; if (!k) return;
    if (k.kind === "fit") {
      const box = new THREE.Box3();
      const sel = selectedPoleIds.length ? selectedPoleIds : activePoleId ? [activePoleId] : [];
      if (k.scope === "all" || k.scope === "poles") poles.forEach((p) => poleBox(p, ref, box));
      if (k.scope === "selected") poles.filter((p) => sel.includes(p.id)).forEach((p) => poleBox(p, ref, box));
      if (k.scope === "all" || k.scope === "ground") box.union(groundBox(k.visibleOnly ?? true));
      fitBox(box, k.dir ?? "keep");
    } else if (k.kind === "focus") {
      const p = poles.find((x) => x.id === k.poleId); if (!p) return;
      const h = aboveGroundHeight(p), y0 = liveBaseY(p);
      const t = new THREE.Vector3(p.layoutX_ft, k.at === "base" ? y0 : y0 + h / 2, p.layoutZ_ft ?? 0);
      moveTo(t, Math.max(25, h * 1.8), currentDir(), camera instanceof THREE.OrthographicCamera);
    } else if (k.kind === "focusAt") {
      moveTo(new THREE.Vector3(k.x, k.y, k.z), Math.max(25, k.height * 1.8), currentDir(), camera instanceof THREE.OrthographicCamera);
    } else if (k.kind === "focusObject") {
      const box = new THREE.Box3(new THREE.Vector3(...k.min), new THREE.Vector3(...k.max));
      const focus = focusObjectBounds(box, perspective.current.fov, size.width / Math.max(1, size.height));
      if (focus) moveTo(focus.target, focus.distance, currentDir(), camera instanceof THREE.OrthographicCamera);
    } else if (k.kind === "orient") {
      const t = controls?.target ?? new THREE.Vector3();
      moveTo(t.clone(), camera.position.distanceTo(t), new THREE.Vector3(...k.direction).normalize(), k.orthographic);
    } else if (k.kind === "bearing") {
      if (!Number.isFinite(k.degrees)) return;
      const t = controls?.target ?? new THREE.Vector3();
      const offset = camera.position.clone().sub(t);
      const dist = offset.length();
      moveTo(t.clone(), dist, bearingOutward(offset, k.degrees));
    } else if (k.kind === "orbitStep") {
      const t = controls?.target ?? new THREE.Vector3();
      moveTo(t.clone(), camera.position.distanceTo(t), currentDir().applyAxisAngle(new THREE.Vector3(0, 1, 0), k.radians));
    } else if (k.kind === "zoom") {
      const t = controls?.target ?? new THREE.Vector3();
      if (camera instanceof THREE.OrthographicCamera) {
        camera.zoom = THREE.MathUtils.clamp(camera.zoom / k.factor, 0.001, 1000); camera.updateProjectionMatrix(); invalidate(); return;
      }
      const d = camera.position.distanceTo(t) * k.factor;
      moveTo(t.clone(), THREE.MathUtils.clamp(d, controls?.minDistance ?? 1, controls?.maxDistance ?? Infinity), currentDir());
    } else if (k.kind === "view") {
      const t = controls?.target ?? new THREE.Vector3();
      moveTo(t.clone(), camera.position.distanceTo(t), DIRS[k.dir === "keep" ? "iso" : k.dir].clone(), k.dir !== "iso" && k.dir !== "keep");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.seq]);

  // Auto-fit once when a dataset is added/replaced (was FitToCloud).
  const lastKey = pc.datasets.map((d) => d.id).join("|") + (pc.settings.geo?.code ?? "");
  const fitted = useRef("");
  useEffect(() => {
    if (!pc.datasets.length || !o || fitted.current === lastKey) return;
    if (fitted.current === "" || pc.datasets.length) { fitted.current = lastKey; cameraCommand({ kind: "fit", scope: "all", dir: "iso" }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey, !!o]);

  // Initial target: the active pole, once (never forced again).
  const init = useRef(false);
  useEffect(() => {
    if (init.current || !controls) return;
    init.current = true;
    const box = new THREE.Box3();
    poles.forEach(p => poleBox(p, ref, box));
    fitBox(box, "iso");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controls]);

  useFrame((_, raw) => {
    const a = anim.current; if (!a) return;
    a.k = Math.min(1, a.k + Math.min(raw, 0.05) / 0.25);
    const e = 1 - Math.pow(1 - a.k, 3);
    const view = interpolateView(a.q0, a.q1, a.r0, a.r1, e);
    const target = a.t0.clone().lerp(a.t1, e);
    a.camera.position.copy(target).add(view.offset);
    a.camera.quaternion.copy(view.quaternion);
    if (controls) { controls.enabled = false; controls.target.copy(target); }
    if (a.k >= 1) {
      anim.current = null;
      if (controls && !verticalHold.current) controls.enabled = controlEnabled.current;
    }
    else invalidate();
  }, -0.5); // After OrbitControls (-1), before every orientation display (0).
  return null;
}

// ── DOM toolbar + pole navigator ────────────────────────────────────────────
export function CameraToolbar({ poles, activePoleId, selectedPoleIds, onSelectPole, docked = false }: {
  poles: PoleState[]; activePoleId: string; selectedPoleIds: string[]; onSelectPole: (id: string) => void; docked?: boolean;
}) {
  const pc = usePointCloud();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState<"mid" | "base">("mid");
  const [visibleOnly, setVisibleOnly] = useState(true);
  const o = effectiveOrigin(pc);
  const ref = o ? o.z * unitToFt(pc.settings) : null;
  const idx = Math.max(0, poles.findIndex((p) => p.id === activePoleId));
  const go = (i: number) => { const p = poles[(i + poles.length) % poles.length]; if (!p) return; onSelectPole(p.id); cameraCommand({ kind: "focus", poleId: p.id, at }); };
  const hasSel = selectedPoleIds.length > 0;
  const list = useMemo(() => poles.filter((p) => !q || p.label.toLowerCase().includes(q.toLowerCase()) || p.id.includes(q)), [poles, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const map: Record<string, () => void> = {
        ...(docked ? {} : { f: () => cameraCommand({ kind: "fit", scope: "all", visibleOnly }) }),
        p: () => cameraCommand({ kind: "fit", scope: "poles" }),
        ".": () => go(idx),
        Home: () => cameraCommand({ kind: "fit", scope: "all", dir: "iso", visibleOnly }),
        "7": () => cameraCommand({ kind: "view", dir: "top" }),
        "1": () => cameraCommand({ kind: "view", dir: "front" }),
        "3": () => cameraCommand({ kind: "view", dir: "side" }),
        "5": () => cameraCommand({ kind: "view", dir: "iso" }),
        "=": () => cameraCommand({ kind: "zoom", factor: 0.7 }), "+": () => cameraCommand({ kind: "zoom", factor: 0.7 }),
        "-": () => cameraCommand({ kind: "zoom", factor: 1.4 }),
        "[": () => go(idx - 1), "]": () => go(idx + 1),
      };
      const fn = map[e.key]; if (fn) { e.preventDefault(); fn(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, at, visibleOnly, poles, docked]);

  const B = ({ t, k, on, children, active, disabled }: { t: string; k?: string; on: () => void; children: React.ReactNode; active?: boolean; disabled?: boolean }) => (
    <Button variant="ghost" size="icon" title={k ? `${t} (${k})` : t} aria-label={t} onClick={on} disabled={disabled}
      className={cn("h-8 w-8", active && "bg-primary/15 text-primary")}>{children}</Button>
  );
  return (
    <div className={cn(docked ? "flex flex-col items-start gap-2" : "absolute right-2 top-1/2 -translate-y-1/2 z-30 flex flex-row-reverse items-center gap-1 pointer-events-none")}>
      <div className={cn("pointer-events-auto flex items-center gap-0.5 border border-border bg-surface/95 px-0.5 py-1 text-xs", docked ? "flex-wrap" : "flex-col rounded-lg shadow-elevation-2")}>
        <B t="Fit to Screen" k={docked ? undefined : "F"} on={() => cameraCommand({ kind: "fit", scope: "all", visibleOnly })}><Maximize className="w-4 h-4" /></B>
        <B t="Fit All Poles" k="P" on={() => cameraCommand({ kind: "fit", scope: "poles" })} disabled={!poles.length}><UtilityPole className="w-4 h-4" /></B>
        <B t="Fit Ground Elevation" on={() => cameraCommand({ kind: "fit", scope: "ground", visibleOnly })} disabled={!pc.datasets.length}><Mountain className="w-4 h-4" /></B>
        <B t={hasSel ? "Fit Selected Poles" : "Focus Selected Pole"} k="." on={() => hasSel && selectedPoleIds.length > 1 ? cameraCommand({ kind: "fit", scope: "selected" }) : go(idx)} disabled={!poles.length}><Crosshair className="w-4 h-4" /></B>
        <B t="Fit Full Pole (base to top)" on={() => { const p = poles[idx]; if (p) cameraCommand({ kind: "focus", poleId: p.id, at: "mid" }); }} disabled={!poles.length}><Ruler className="w-4 h-4" /></B>
        <span className="h-px w-5 bg-border my-0.5" />
        <B t="Previous Pole" k="[" on={() => go(idx - 1)} disabled={poles.length < 2}><ChevronLeft className="w-4 h-4" /></B>
        <B t="Pole list" on={() => setOpen((v) => !v)} active={open}><List className="w-4 h-4" /></B>
        <B t="Next Pole" k="]" on={() => go(idx + 1)} disabled={poles.length < 2}><ChevronRight className="w-4 h-4" /></B>
        <span className="h-px w-5 bg-border my-0.5" />
        <B t="Zoom In" k="+" on={() => cameraCommand({ kind: "zoom", factor: 0.7 })}><ZoomIn className="w-4 h-4" /></B>
        <B t="Zoom Out" k="−" on={() => cameraCommand({ kind: "zoom", factor: 1.4 })}><ZoomOut className="w-4 h-4" /></B>
        <B t="Reset View" k="Home" on={() => cameraCommand({ kind: "fit", scope: "all", dir: "iso", visibleOnly })}><RotateCcw className="w-4 h-4" /></B>
        <span className="h-px w-5 bg-border my-0.5" />
        <B t="Top View" k="7" on={() => cameraCommand({ kind: "view", dir: "top" })}><ArrowDownToLine className="w-4 h-4" /></B>
        <B t="Front View" k="1" on={() => cameraCommand({ kind: "view", dir: "front" })}><PanelTop className="w-4 h-4" /></B>
        <B t="Side View" k="3" on={() => cameraCommand({ kind: "view", dir: "side" })}><PanelLeft className="w-4 h-4" /></B>
        <B t="3D Orbit Mode" k="5" on={() => cameraCommand({ kind: "view", dir: "iso" })}><Rotate3d className="w-4 h-4" /></B>
      </div>
      {open && (
        <div className={cn("pointer-events-auto max-h-80 overflow-y-auto rounded-lg border border-border bg-surface/95 p-2 text-[11px] space-y-1.5", docked ? "w-full" : "w-80 shadow-elevation-2")}>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search poles…" className="h-6 w-full rounded border border-border bg-background px-1.5" />
          <div className="flex gap-2 text-muted-foreground">
            <label className="flex items-center gap-1"><input type="radio" checked={at === "mid"} onChange={() => setAt("mid")} />Focus pole</label>
            <label className="flex items-center gap-1"><input type="radio" checked={at === "base"} onChange={() => setAt("base")} />Focus base</label>
            <label className="flex items-center gap-1 ml-auto"><input type="checkbox" checked={visibleOnly} onChange={(e) => setVisibleOnly(e.target.checked)} />Fit visible clouds only</label>
          </div>
          {!poles.length && <div className="text-muted-foreground">No poles in this design.</div>}
          <ul>
            {list.map((p) => (
              <li key={p.id}>
                <button onClick={() => { onSelectPole(p.id); cameraCommand({ kind: "focus", poleId: p.id, at }); }}
                  className={cn("w-full text-left rounded px-1.5 py-1 hover:bg-accent font-mono", p.id === activePoleId && "bg-primary/10 text-primary")}>
                  <span className="font-sans font-medium">{p.label}</span>{" "}
                  X {p.layoutX_ft.toFixed(1)} · Y {(p.layoutZ_ft ?? 0).toFixed(1)} · Z {p.groundElevation_ft != null ? p.groundElevation_ft.toFixed(2) : liveBaseY(p).toFixed(2)} ft
                  {p.gpsLat != null && p.gpsLng != null && <div className="text-muted-foreground">{p.gpsLat.toFixed(6)}, {p.gpsLng.toFixed(6)}</div>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
