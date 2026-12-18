import * as THREE from "three";
import { VIEW_CUBE_ZONES, type ViewCubeZoneDef } from "@/nav/view-cube-zones";

export const VIEWCUBE_SIZE_PX = 140;
export const VIEWCUBE_MARGIN_PX = 16;

const CUBE_HALF = 0.82;
const FACE_INNER = 0.54;
const CAMERA_DIST = 6;
const ORTHO_HALF = 2.05;

const COLOR_BASE = new THREE.Color("#E4E7EA");
const COLOR_HOVER = new THREE.Color("#9FD3FF");
const COLOR_BORDER = 0x3a3f45;
const COLOR_SUB_BORDER = 0x9aa2ab;
const LOCAL_BACK = new THREE.Vector3(0, 0, 1);

interface FaceFrame {
  axis: "x" | "y" | "z";
  sign: -1 | 1;
  u: THREE.Vector3;
  v: THREE.Vector3;
  n: THREE.Vector3;
  label: string;
}

const FACE_FRAMES: FaceFrame[] = [
  { axis: "z", sign: 1, u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(0, 0, 1), label: "TOP" },
  { axis: "z", sign: -1, u: new THREE.Vector3(-1, 0, 0), v: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(0, 0, -1), label: "BOTTOM" },
  { axis: "y", sign: -1, u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1), n: new THREE.Vector3(0, -1, 0), label: "FRONT" },
  { axis: "y", sign: 1, u: new THREE.Vector3(-1, 0, 0), v: new THREE.Vector3(0, 0, 1), n: new THREE.Vector3(0, 1, 0), label: "BACK" },
  { axis: "x", sign: 1, u: new THREE.Vector3(0, 1, 0), v: new THREE.Vector3(0, 0, 1), n: new THREE.Vector3(1, 0, 0), label: "RIGHT" },
  { axis: "x", sign: -1, u: new THREE.Vector3(0, -1, 0), v: new THREE.Vector3(0, 0, 1), n: new THREE.Vector3(-1, 0, 0), label: "LEFT" },
];

function sliceBounds(s: -1 | 0 | 1): [number, number] {
  if (s === -1) return [-CUBE_HALF, -FACE_INNER];
  if (s === 1) return [FACE_INNER, CUBE_HALF];
  return [-FACE_INNER, FACE_INNER];
}

function createFaceLabelTexture(text: string): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Pure white base so material.color (#E4E7EA or #9FD3FF) tints cleanly
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, size, size);

  // Subtle inner CAD bezel line
  ctx.strokeStyle = "rgba(58, 63, 69, 0.22)";
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  ctx.fillStyle = "#1E2329";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontSize = text.length >= 6 ? 44 : 52;
  ctx.font = `700 ${fontSize}px "Inter", "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(text, size / 2, size / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createCompassRingTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);

  // Soft shadow disc in center underneath the cube
  const shadowGrad = ctx.createRadialGradient(cx, cy, 30, cx, cy, 175);
  shadowGrad.addColorStop(0, "rgba(18, 24, 30, 0.28)");
  shadowGrad.addColorStop(0.65, "rgba(18, 24, 30, 0.12)");
  shadowGrad.addColorStop(1, "rgba(18, 24, 30, 0)");
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 175, 0, Math.PI * 2);
  ctx.fill();

  // Flat compass ring annulus
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.arc(cx, cy, 176, 0, Math.PI * 2, true);
  ctx.fillStyle = "rgba(228, 231, 234, 0.9)";
  ctx.fill();

  ctx.strokeStyle = "#3A3F45";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 176, 0, Math.PI * 2);
  ctx.stroke();

  // Degree ticks every 15°, taller every 45°
  for (let deg = 0; deg < 360; deg += 15) {
    if (deg % 90 === 0) continue;
    const rad = (deg * Math.PI) / 180;
    const inner = deg % 45 === 0 ? 186 : 196;
    const outer = 224;
    ctx.strokeStyle = deg % 45 === 0 ? "#3A3F45" : "rgba(58, 63, 69, 0.45)";
    ctx.lineWidth = deg % 45 === 0 ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.sin(rad) * inner, cy - Math.cos(rad) * inner);
    ctx.lineTo(cx + Math.sin(rad) * outer, cy - Math.cos(rad) * outer);
    ctx.stroke();
  }

  // True North (+Y) pointer triangle at 12 o'clock (canvas -Y corresponds to world +Y on XY plane)
  ctx.fillStyle = "#C63A2C";
  ctx.beginPath();
  ctx.moveTo(cx, cy - 246);
  ctx.lineTo(cx - 12, cy - 226);
  ctx.lineTo(cx + 12, cy - 226);
  ctx.closePath();
  ctx.fill();

  // Cardinal labels: Canvas (0,-1) maps to UV v=1 which maps to world +Y (North)
  const cardinals: Array<{ text: string; x: number; y: number; color: string }> = [
    { text: "N", x: cx, y: cy - 203, color: "#B82E22" },
    { text: "E", x: cx + 204, y: cy + 2, color: "#1E2329" },
    { text: "S", x: cx, y: cy + 207, color: "#1E2329" },
    { text: "W", x: cx - 204, y: cy + 2, color: "#1E2329" },
  ];
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = '800 34px "Inter", "Segoe UI", system-ui, sans-serif';
  for (const c of cardinals) {
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, c.x, c.y);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Build a BufferGeometry containing the exposed outer quad(s) for one of the 26 zones. */
function buildZoneGeometry(zone: ViewCubeZoneDef): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  const [x0, x1] = sliceBounds(zone.sx);
  const [y0, y1] = sliceBounds(zone.sy);
  const [z0, z1] = sliceBounds(zone.sz);
  const bounds: Record<"x" | "y" | "z", [number, number]> = { x: [x0, x1], y: [y0, y1], z: [z0, z1] };

  for (const face of FACE_FRAMES) {
    const zoneSign = face.axis === "x" ? zone.sx : face.axis === "y" ? zone.sy : zone.sz;
    if (zoneSign !== face.sign) continue;

    const uMin = Math.min(
      bounds.x[0] * face.u.x + bounds.y[0] * face.u.y + bounds.z[0] * face.u.z,
      bounds.x[1] * face.u.x + bounds.y[1] * face.u.y + bounds.z[1] * face.u.z,
    );
    const uMax = Math.max(
      bounds.x[0] * face.u.x + bounds.y[0] * face.u.y + bounds.z[0] * face.u.z,
      bounds.x[1] * face.u.x + bounds.y[1] * face.u.y + bounds.z[1] * face.u.z,
    );
    const vMin = Math.min(
      bounds.x[0] * face.v.x + bounds.y[0] * face.v.y + bounds.z[0] * face.v.z,
      bounds.x[1] * face.v.x + bounds.y[1] * face.v.y + bounds.z[1] * face.v.z,
    );
    const vMax = Math.max(
      bounds.x[0] * face.v.x + bounds.y[0] * face.v.y + bounds.z[0] * face.v.z,
      bounds.x[1] * face.v.x + bounds.y[1] * face.v.y + bounds.z[1] * face.v.z,
    );

    const corners: Array<[number, number, number, number]> = [
      [uMin, vMin, 0, 0],
      [uMax, vMin, 1, 0],
      [uMax, vMax, 1, 1],
      [uMin, vMax, 0, 1],
    ];

    for (const [uc, vc, uTex, vTex] of corners) {
      const px = face.n.x * CUBE_HALF + face.u.x * uc + face.v.x * vc;
      const py = face.n.y * CUBE_HALF + face.u.y * uc + face.v.y * vc;
      const pz = face.n.z * CUBE_HALF + face.u.z * uc + face.v.z * vc;
      positions.push(px, py, pz);
      normals.push(face.n.x, face.n.y, face.n.z);
      uvs.push(uTex, vTex);
    }

    indices.push(vertOffset, vertOffset + 1, vertOffset + 2, vertOffset, vertOffset + 2, vertOffset + 3);
    vertOffset += 4;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

/** Build crisp outer cube borders and subtle zone-division lines. */
function buildCubeWireframes(): THREE.Group {
  const group = new THREE.Group();
  const h = CUBE_HALF + 0.002;
  const c = FACE_INNER;

  // 12 dark outer cube edges (#3A3F45)
  const boxGeom = new THREE.BoxGeometry(h * 2, h * 2, h * 2);
  const outerEdges = new THREE.EdgesGeometry(boxGeom);
  boxGeom.dispose();
  const outerMat = new THREE.LineBasicMaterial({ color: COLOR_BORDER });
  group.add(new THREE.LineSegments(outerEdges, outerMat));

  // Subtle zone-boundary lines on all 6 faces
  const subPts: number[] = [];
  for (const face of FACE_FRAMES) {
    const offset = CUBE_HALF + 0.0015;
    for (const s of [-c, c]) {
      // Horizontal line at v = s
      const p0 = face.n.clone().multiplyScalar(offset).addScaledVector(face.u, -CUBE_HALF).addScaledVector(face.v, s);
      const p1 = face.n.clone().multiplyScalar(offset).addScaledVector(face.u, CUBE_HALF).addScaledVector(face.v, s);
      subPts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      // Vertical line at u = s
      const p2 = face.n.clone().multiplyScalar(offset).addScaledVector(face.u, s).addScaledVector(face.v, -CUBE_HALF);
      const p3 = face.n.clone().multiplyScalar(offset).addScaledVector(face.u, s).addScaledVector(face.v, CUBE_HALF);
      subPts.push(p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
    }
  }
  const subGeom = new THREE.BufferGeometry();
  subGeom.setAttribute("position", new THREE.Float32BufferAttribute(subPts, 3));
  const subMat = new THREE.LineBasicMaterial({ color: COLOR_SUB_BORDER, transparent: true, opacity: 0.45 });
  group.add(new THREE.LineSegments(subGeom, subMat));
  return group;
}

export class ViewCube {
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;
  readonly zoneMeshes: THREE.Mesh[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly _back = new THREE.Vector3();
  private readonly textures: THREE.Texture[] = [];
  private hoveredMesh: THREE.Mesh | null = null;

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-ORTHO_HALF, ORTHO_HALF, ORTHO_HALF, -ORTHO_HALF, 0.1, 20);
    this.camera.up.set(0, 0, 1);

    // Clean studio lighting matching Civil 3D / Forge ViewCube shading
    const ambient = new THREE.AmbientLight(0xffffff, 0.78);
    this.scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.48);
    keyLight.position.set(4, 3, 7);
    this.scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xdce6f2, 0.28);
    fillLight.position.set(-5, -4, -3);
    this.scene.add(fillLight);

    // Static 26-zone cube mesh in world ENU space
    for (const zone of VIEW_CUBE_ZONES) {
      const geom = buildZoneGeometry(zone);
      const tex = zone.kind === "face" ? createFaceLabelTexture(zone.label) : null;
      if (tex) this.textures.push(tex);

      const mat = new THREE.MeshLambertMaterial({
        color: COLOR_BASE.clone(),
        map: tex,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = zone.id;
      mesh.userData["zone"] = zone;
      this.scene.add(mesh);
      this.zoneMeshes.push(mesh);
    }

    this.scene.add(buildCubeWireframes());

    // Flat True-North compass ring + soft drop shadow under the static cube
    const ringTex = createCompassRingTexture();
    if (ringTex) {
      this.textures.push(ringTex);
      const ringGeom = new THREE.PlaneGeometry(3.45, 3.45);
      const ringMat = new THREE.MeshBasicMaterial({
        map: ringTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.position.set(0, 0, -CUBE_HALF - 0.16);
      this.scene.add(ringMesh);
    }
  }

  /** Sync cubeCamera directly from NavState.q with zero inverse tricks or fake rotation. */
  syncCamera(navQ: THREE.Quaternion): void {
    this.camera.quaternion.copy(navQ);
    this._back.copy(LOCAL_BACK).applyQuaternion(navQ);
    this.camera.position.copy(this._back).multiplyScalar(CAMERA_DIST);
    this.camera.updateMatrixWorld(true);
  }

  /** Compute the ViewCube viewport rect in CSS pixels (origin top-left of canvas). */
  getCssRect(canvasWidthCss: number): { left: number; top: number; size: number } {
    return {
      left: Math.max(0, canvasWidthCss - VIEWCUBE_SIZE_PX - VIEWCUBE_MARGIN_PX),
      top: VIEWCUBE_MARGIN_PX,
      size: VIEWCUBE_SIZE_PX,
    };
  }

  /** Returns true if canvas-local CSS point (x, y) lies inside the 140x140 ViewCube region. */
  containsPoint(localX: number, localY: number, canvasWidthCss: number): boolean {
    const r = this.getCssRect(canvasWidthCss);
    return localX >= r.left && localX <= r.left + r.size && localY >= r.top && localY <= r.top + r.size;
  }

  /** Raycast a canvas-local CSS pointer position against the 26 zones. */
  pickZone(localX: number, localY: number, canvasWidthCss: number): ViewCubeZoneDef | null {
    const r = this.getCssRect(canvasWidthCss);
    if (localX < r.left || localX > r.left + r.size || localY < r.top || localY > r.top + r.size) {
      return null;
    }
    this.ndc.x = ((localX - r.left) / r.size) * 2 - 1;
    this.ndc.y = -(((localY - r.top) / r.size) * 2 - 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.zoneMeshes, false);
    const first = hits[0];
    return first ? (first.object.userData["zone"] as ViewCubeZoneDef) : null;
  }

  /** Highlight only the hovered zone in #9FD3FF; returns the hovered zone or null. */
  updateHover(localX: number, localY: number, canvasWidthCss: number): ViewCubeZoneDef | null {
    const zone = this.pickZone(localX, localY, canvasWidthCss);
    const nextMesh = zone ? this.zoneMeshes.find((m) => m.name === zone.id) ?? null : null;

    if (this.hoveredMesh && this.hoveredMesh !== nextMesh) {
      (this.hoveredMesh.material as THREE.MeshLambertMaterial).color.copy(COLOR_BASE);
    }
    if (nextMesh) {
      (nextMesh.material as THREE.MeshLambertMaterial).color.copy(COLOR_HOVER);
    }
    this.hoveredMesh = nextMesh;
    return zone;
  }

  clearHover(): void {
    if (this.hoveredMesh) {
      (this.hoveredMesh.material as THREE.MeshLambertMaterial).color.copy(COLOR_BASE);
      this.hoveredMesh = null;
    }
  }

  /** Render the ViewCube in the same WebGLRenderer as a second pass with scissor + viewport. */
  render(renderer: THREE.WebGLRenderer, canvasWidthCss: number, canvasHeightCss: number): void {
    const r = this.getCssRect(canvasWidthCss);
    // WebGL viewport/scissor origin is bottom-left in CSS pixels (Three.js multiplies by pixelRatio)
    const yBottom = canvasHeightCss - r.top - r.size;
    renderer.setViewport(r.left, yBottom, r.size, r.size);
    renderer.setScissor(r.left, yBottom, r.size, r.size);
    renderer.setScissorTest(true);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const tex of this.textures) tex.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
  }
}