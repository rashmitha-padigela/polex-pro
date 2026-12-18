import * as THREE from "three";
import {
  computeSyncErrorDeg,
  formatDeg,
  orientationFromQuaternion,
} from "@/nav/math";
import { applyNavStateToCamera, NavState } from "@/nav/nav-state";
import { CameraRig, HOME_DIRECTION } from "@/nav/camera-rig";
import { ViewCube } from "@/nav/view-cube";
import type { ViewCubeZoneDef } from "@/nav/view-cube-zones";
import {
  buildNetworkTopology,
  type BuiltNetworkTopology,
  type NetworkPickTarget,
  type NetworkSceneInput,
} from "@/nav/network-scene-builder";
import { computeSpriteWorldScale, visibleWorldSpan, type SceneLabelKind } from "@/lib/label-scale";

const DRAG_THRESHOLD_PX = 4;
const DEBUG_UPDATE_INTERVAL_MS = 33; // ~30 Hz

export interface DebugSnapshot {
  heading: string;
  pitch: string;
  roll: string;
  qx: string;
  qy: string;
  qz: string;
  qw: string;
  target: string;
  distance: string;
  fps: string;
  drawCalls: string;
  syncError: string;
  hoveredZone: string;
}

export interface ViewerEngineCallbacks {
  onDebugSample?: (sample: DebugSnapshot) => void;
  onReady?: () => void;
  onPick?: (target: NetworkPickTarget | null, opts: { additive: boolean }) => void;
  onHover?: (target: NetworkPickTarget | null) => void;
}

function createGridTexture(dark: boolean): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = dark ? "#141c22" : "#E8EEF0";
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = dark ? "rgba(148, 178, 196, 0.12)" : "rgba(86, 108, 118, 0.16)";
  ctx.lineWidth = 1;
  const step = size / 5;
  for (let i = 1; i < 5; i++) {
    const p = Math.round(i * step) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  ctx.strokeStyle = dark ? "rgba(148, 178, 196, 0.28)" : "rgba(52, 74, 84, 0.34)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function pickKey(t: NetworkPickTarget | null): string {
  if (!t) return "";
  if (t.kind === "pole") return `pole:${t.poleId}`;
  if (t.kind === "attachment") return `att:${t.poleId}:${t.attachmentId}`;
  return `span:${t.spanId}`;
}

/**
 * Imperative Three.js utility-network viewer core.
 * Runs ONE requestAnimationFrame loop driving NavState -> Camera + ViewCube (two-pass single WebGLRenderer).
 * Zero React state in the render loop.
 */
export class UtilityViewerEngine {
  readonly navState: NavState;
  readonly rig: CameraRig;
  readonly camera: THREE.PerspectiveCamera;
  readonly viewCube: ViewCube;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;

  private readonly container: HTMLElement;
  private readonly callbacks: ViewerEngineCallbacks;
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  private groundMesh: THREE.Mesh;
  private groundTex: THREE.CanvasTexture | null = null;
  private originGroup: THREE.Group;
  private topology: BuiltNetworkTopology;
  private darkMode = false;

  private widthCss = 1;
  private heightCss = 1;
  private rafId = 0;
  private disposed = false;
  private readyFired = false;

  // FPS + debug cadence trackers (no React state)
  private fpsFrames = 0;
  private fpsLastMs = performance.now();
  private fpsValue = 60;
  private lastDebugMs = 0;
  private lastHoveredLabel = "—";
  private lastHoveredPickKey = "";

  // Pointer / touch tracking
  private activePointers = new Map<number, { x: number; y: number }>();
  private pointerMode: "none" | "orbit-pending" | "orbit" | "pan" | "cube-pending" | "cube-orbit" = "none";
  private dragOriginX = 0;
  private dragOriginY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pendingCubeZone: ViewCubeZoneDef | null = null;
  private lastPinchDist = 0;
  private lastPinchMidX = 0;
  private lastPinchMidY = 0;

  constructor(
    container: HTMLElement,
    callbacks: ViewerEngineCallbacks = {},
    initialData: NetworkSceneInput = { poles: [], spans: [] },
  ) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#DCE4E8");
    this.scene.fog = new THREE.Fog("#DCE4E8", 280, 1200);

    const hemi = new THREE.HemisphereLight(0xf6fbff, 0x9aa8af, 0.95);
    hemi.position.set(0, 0, 100);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff9f0, 1.15);
    sun.position.set(65, -45, 95);
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xcbe2f0, 0.35);
    fill.position.set(-55, 60, 40);
    this.scene.add(fill);

    this.groundTex = createGridTexture(false);
    this.groundMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(800, 800),
      new THREE.MeshLambertMaterial({ color: 0xffffff, map: this.groundTex }),
    );
    this.scene.add(this.groundMesh);

    this.originGroup = new THREE.Group();
    const axisLen = 8;
    const addAxis = (to: THREE.Vector3, color: number) => {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0.04), to]);
      this.originGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })));
    };
    addAxis(new THREE.Vector3(axisLen, 0, 0.04), 0xd14338); // +X East
    addAxis(new THREE.Vector3(0, axisLen, 0.04), 0x26925e); // +Y True North
    addAxis(new THREE.Vector3(0, 0, axisLen), 0x2d74c4); // +Z Up
    this.scene.add(this.originGroup);

    this.topology = buildNetworkTopology(initialData);
    this.scene.add(this.topology.group);
    this.syncGroundToTopology();

    this.navState = new NavState(HOME_DIRECTION, this.topology.center, this.topology.fitDistance);
    this.rig = new CameraRig(this.navState);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.25, 4000);
    this.camera.up.set(0, 0, 1);

    this.viewCube = new ViewCube();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.touchAction = "none";
    this.container.appendChild(this.renderer.domElement);

    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.bindEvents();
    this.startLoop();
  }

  private syncGroundToTopology(): void {
    const extent = Math.max(400, this.topology.spanExtentM);
    const scale = extent / 800;
    this.groundMesh.scale.set(scale, scale, 1);
    this.groundMesh.position.set(this.topology.center.x, this.topology.center.y, this.topology.minGroundZ - 0.02);
    if (this.groundTex) {
      const tiles = Math.max(4, Math.round(extent / 50));
      this.groundTex.repeat.set(tiles, tiles);
    }
    this.originGroup.position.set(0, 0, this.topology.minGroundZ);
  }

  setNetworkData(data: NetworkSceneInput, opts: { refit?: boolean } = {}): void {
    if (this.disposed) return;
    this.scene.remove(this.topology.group);
    this.topology.dispose();
    this.topology = buildNetworkTopology(data);
    this.scene.add(this.topology.group);
    this.syncGroundToTopology();
    if (opts.refit) {
      this.rig.fitTo(this.topology.center, this.topology.fitDistance);
    }
  }

  setTheme(opts: { bgColor?: string; dark?: boolean }): void {
    if (this.disposed) return;
    const dark = opts.dark ?? this.darkMode;
    const bgHex = opts.bgColor ?? (dark ? "#0f1720" : "#DCE4E8");
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.Fog(bgHex, 280, 1400);
    if (dark !== this.darkMode) {
      this.darkMode = dark;
      this.groundTex?.dispose();
      this.groundTex = createGridTexture(dark);
      const mat = this.groundMesh.material as THREE.MeshLambertMaterial;
      mat.map = this.groundTex;
      mat.needsUpdate = true;
      this.syncGroundToTopology();
    }
  }

  fitNetwork(): void {
    this.rig.fitTo(this.topology.center, this.topology.fitDistance);
  }

  focusPole(poleId: string): boolean {
    const focus = this.topology.poleFocusMap.get(poleId);
    if (!focus) return false;
    this.rig.fitTo(focus.target, focus.distance);
    return true;
  }

  goHome(): void {
    this.rig.animateHome();
  }

  rotateZ(angleRad: number): void {
    this.rig.rotateAroundZ(angleRad);
  }

  private raycastNetwork(xCss: number, yCss: number): NetworkPickTarget | null {
    if (this.topology.pickables.length === 0) return null;
    this.pointerNdc.set((xCss / this.widthCss) * 2 - 1, -(yCss / this.heightCss) * 2 + 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.topology.pickables, false);
    if (hits.length === 0) return null;

    // Prefer direct attachment/span hit when very close to a pole trunk hit
    let best: NetworkPickTarget | null = null;
    let bestDist = Infinity;
    for (const h of hits) {
      const pick = h.object.userData.pick as NetworkPickTarget | undefined;
      if (!pick) continue;
      if (!best) {
        best = pick;
        bestDist = h.distance;
        if (pick.kind !== "pole") return best;
      } else if (pick.kind !== "pole" && h.distance <= bestDist + 1.2) {
        return pick;
      }
    }
    return best;
  }

  private handleResize(): void {
    const rect = this.container.getBoundingClientRect();
    this.widthCss = Math.max(1, Math.floor(rect.width));
    this.heightCss = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.widthCss, this.heightCss, false);
    this.camera.aspect = this.widthCss / this.heightCss;
    this.camera.updateProjectionMatrix();
  }

  private getLocalCoords(ev: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  private readonly onContextMenu = (ev: MouseEvent) => {
    ev.preventDefault();
  };

  private readonly onPointerDown = (ev: PointerEvent) => {
    const dom = this.renderer.domElement;
    dom.setPointerCapture(ev.pointerId);
    const { x, y } = this.getLocalCoords(ev);
    this.activePointers.set(ev.pointerId, { x, y });

    if (this.activePointers.size === 2) {
      // Enter two-finger pinch/pan gesture
      this.rig.cancelAnimation();
      this.pointerMode = "none";
      this.updatePinchBaseline();
      return;
    }

    this.dragOriginX = x;
    this.dragOriginY = y;
    this.lastPointerX = x;
    this.lastPointerY = y;

    // Check if pointer down is inside the ViewCube (left button or primary touch)
    if (ev.button === 0 && this.viewCube.containsPoint(x, y, this.widthCss)) {
      const zone = this.viewCube.pickZone(x, y, this.widthCss);
      if (zone) {
        this.pendingCubeZone = zone;
        this.pointerMode = "cube-pending";
        return;
      }
    }

    if (ev.button === 1 || ev.button === 2) {
      this.pointerMode = "pan";
      this.rig.cancelAnimation();
      dom.style.cursor = "move";
    } else if (ev.button === 0) {
      this.pointerMode = "orbit-pending";
    }
  };

  private readonly onPointerMove = (ev: PointerEvent) => {
    const { x, y } = this.getLocalCoords(ev);
    const dom = this.renderer.domElement;

    if (this.activePointers.has(ev.pointerId)) {
      this.activePointers.set(ev.pointerId, { x, y });
    }

    // Two-finger pinch zoom + pan
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      if (this.lastPinchDist > 1 && dist > 1) {
        this.rig.zoomByScale(dist / this.lastPinchDist);
      }
      this.rig.pan(midX - this.lastPinchMidX, midY - this.lastPinchMidY, this.heightCss, this.camera.fov);
      this.lastPinchDist = dist;
      this.lastPinchMidX = midX;
      this.lastPinchMidY = midY;
      return;
    }

    const dx = x - this.lastPointerX;
    const dy = y - this.lastPointerY;
    this.lastPointerX = x;
    this.lastPointerY = y;

    if (this.pointerMode === "cube-pending") {
      const moved = Math.hypot(x - this.dragOriginX, y - this.dragOriginY);
      if (moved > DRAG_THRESHOLD_PX) {
        this.pointerMode = "cube-orbit";
        this.pendingCubeZone = null;
        this.viewCube.clearHover();
        dom.style.cursor = "grabbing";
        this.rig.orbit(dx, dy);
      }
      return;
    }

    if (this.pointerMode === "orbit-pending") {
      const moved = Math.hypot(x - this.dragOriginX, y - this.dragOriginY);
      if (moved > DRAG_THRESHOLD_PX) {
        this.pointerMode = "orbit";
        this.rig.cancelAnimation();
        dom.style.cursor = "grabbing";
        this.rig.orbit(dx, dy);
      }
      return;
    }

    if (this.pointerMode === "cube-orbit" || this.pointerMode === "orbit") {
      this.rig.orbit(dx, dy);
      return;
    }

    if (this.pointerMode === "pan") {
      this.rig.pan(dx, dy, this.heightCss, this.camera.fov);
      return;
    }

    // Idle hover: test ViewCube 26 zones
    const hovered = this.viewCube.updateHover(x, y, this.widthCss);
    this.lastHoveredLabel = hovered ? hovered.label : "—";
    if (hovered) {
      dom.style.cursor = "pointer";
      if (this.lastHoveredPickKey !== "") {
        this.lastHoveredPickKey = "";
        this.callbacks.onHover?.(null);
      }
      return;
    }

    const hoveredNet = this.raycastNetwork(x, y);
    const nextKey = pickKey(hoveredNet);
    if (nextKey !== this.lastHoveredPickKey) {
      this.lastHoveredPickKey = nextKey;
      this.callbacks.onHover?.(hoveredNet);
    }
    dom.style.cursor = hoveredNet ? "pointer" : "default";
  };

  private readonly onPointerUp = (ev: PointerEvent) => {
    const dom = this.renderer.domElement;
    if (dom.hasPointerCapture(ev.pointerId)) {
      dom.releasePointerCapture(ev.pointerId);
    }
    this.activePointers.delete(ev.pointerId);

    const { x, y } = this.getLocalCoords(ev);

    if (this.pointerMode === "cube-pending" && this.pendingCubeZone) {
      // Click on ViewCube zone -> 300 ms easeInOutCubic slerp
      this.rig.animateToDirection(this.pendingCubeZone.direction);
    } else if (this.pointerMode === "orbit-pending") {
      // Clean click in 3D network viewport -> pick node / device / span
      const picked = this.raycastNetwork(x, y);
      const additive = ev.ctrlKey || ev.metaKey || ev.shiftKey;
      this.callbacks.onPick?.(picked, { additive });
    }

    this.pendingCubeZone = null;
    this.pointerMode = "none";

    const hovered = this.viewCube.updateHover(x, y, this.widthCss);
    this.lastHoveredLabel = hovered ? hovered.label : "—";
    if (hovered) {
      dom.style.cursor = "pointer";
    } else {
      const hoveredNet = this.raycastNetwork(x, y);
      dom.style.cursor = hoveredNet ? "pointer" : "default";
    }
  };

  private readonly onPointerLeave = () => {
    if (this.pointerMode === "none") {
      this.viewCube.clearHover();
      this.lastHoveredLabel = "—";
      if (this.lastHoveredPickKey !== "") {
        this.lastHoveredPickKey = "";
        this.callbacks.onHover?.(null);
      }
      this.renderer.domElement.style.cursor = "default";
    }
  };

  private readonly onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    this.rig.zoomByWheel(ev.deltaY);
  };

  private updatePinchBaseline(): void {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return;
    const p0 = pts[0]!;
    const p1 = pts[1]!;
    this.lastPinchDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    this.lastPinchMidX = (p0.x + p1.x) / 2;
    this.lastPinchMidY = (p0.y + p1.y) / 2;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("contextmenu", this.onContextMenu);
    dom.addEventListener("pointerdown", this.onPointerDown);
    dom.addEventListener("pointermove", this.onPointerMove);
    dom.addEventListener("pointerup", this.onPointerUp);
    dom.addEventListener("pointercancel", this.onPointerUp);
    dom.addEventListener("pointerleave", this.onPointerLeave);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
  }

  private unbindEvents(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener("contextmenu", this.onContextMenu);
    dom.removeEventListener("pointerdown", this.onPointerDown);
    dom.removeEventListener("pointermove", this.onPointerMove);
    dom.removeEventListener("pointerup", this.onPointerUp);
    dom.removeEventListener("pointercancel", this.onPointerUp);
    dom.removeEventListener("pointerleave", this.onPointerLeave);
    dom.removeEventListener("wheel", this.onWheel);
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      // 1. Advance 300ms slerp animation directly into NavState.q
      this.rig.update(now);

      // 2. Recompute main camera & ViewCube camera strictly from NavState (single source of truth)
      applyNavStateToCamera(this.navState, this.camera);
      this.viewCube.syncCamera(this.navState.q);

      // 2b. Dynamically scale floating label sprites within strict min/max screen bounds
      if (this.topology) {
        const wp = new THREE.Vector3();
        this.topology.group.traverse((obj) => {
          if (!(obj instanceof THREE.Sprite)) return;
          const meta = obj.userData["dynamicLabel"] as { kind: SceneLabelKind; aspect: number; objectSizeM: number } | undefined;
          if (!meta) return;
          obj.getWorldPosition(wp);
          const spanM = visibleWorldSpan(this.camera, wp);
          const sz = computeSpriteWorldScale({
            visibleSpanM: spanM,
            viewportHeightPx: this.heightCss,
            kind: meta.kind,
            aspect: meta.aspect,
            objectSizeM: meta.objectSizeM,
          });
          obj.scale.set(sz.width, sz.height, 1);
        });
      }

      // 3. Pass 1: Main viewport
      this.renderer.info.reset();
      this.renderer.setViewport(0, 0, this.widthCss, this.heightCss);
      this.renderer.setScissor(0, 0, this.widthCss, this.heightCss);
      this.renderer.setScissorTest(true);
      this.renderer.clear(true, true, true);
      this.renderer.render(this.scene, this.camera);
      const mainCalls = this.renderer.info.render.calls;

      // 4. Pass 2: ViewCube top-right 140x140 (same WebGLRenderer)
      this.viewCube.render(this.renderer, this.widthCss, this.heightCss);
      const totalDrawCalls = mainCalls + this.renderer.info.render.calls;

      if (!this.readyFired) {
        this.readyFired = true;
        this.callbacks.onReady?.();
      }

      // 5. FPS tracking + ~30 Hz direct DOM telemetry push (zero React state)
      this.fpsFrames++;
      const elapsed = now - this.fpsLastMs;
      if (elapsed >= 250) {
        this.fpsValue = (this.fpsFrames * 1000) / elapsed;
        this.fpsFrames = 0;
        this.fpsLastMs = now;
      }

      if (this.callbacks.onDebugSample && now - this.lastDebugMs >= DEBUG_UPDATE_INTERVAL_MS) {
        this.lastDebugMs = now;
        const { heading, pitch, roll } = orientationFromQuaternion(this.navState.q);
        const syncError = computeSyncErrorDeg(
          this.navState.q,
          this.camera.quaternion,
          this.viewCube.camera.quaternion,
        );
        const { q, target, distance } = this.navState;
        this.callbacks.onDebugSample({
          heading: `${formatDeg(heading, true)}°`,
          pitch: `${formatDeg(pitch)}°`,
          roll: `${formatDeg(roll)}°`,
          qx: q.x.toFixed(5),
          qy: q.y.toFixed(5),
          qz: q.z.toFixed(5),
          qw: q.w.toFixed(5),
          target: `${target.x.toFixed(2)}, ${target.y.toFixed(2)}, ${target.z.toFixed(2)} m`,
          distance: `${distance.toFixed(2)} m`,
          fps: this.fpsValue.toFixed(0),
          drawCalls: String(totalDrawCalls),
          syncError: `${formatDeg(syncError)}°`,
          hoveredZone: this.lastHoveredLabel,
        });
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.unbindEvents();
    this.viewCube.dispose();
    this.topology.dispose();
    this.groundTex?.dispose();
    this.groundMesh.geometry.dispose();
    (this.groundMesh.material as THREE.Material).dispose();
    this.originGroup.traverse((obj) => {
      if (obj instanceof THREE.Line) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}