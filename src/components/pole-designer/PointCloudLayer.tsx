// Draws loaded point clouds, the ground surface and clearance markers in the
// designer's 3D scene, in the same local frame as the poles (feet, y up).

import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { DERIVED_BASE, LUT_SIZE, defaultColor, keyLabel } from "@/lib/pointcloud/classes";
import { getPointCloudState, cloudToDesign, designToCloud, unitToM, effectiveOrigin, setHover, setPicked, unitToFt, usePointCloud, type Dataset, type Ramp } from "@/lib/pointcloud/store";
import type { SpanClearance } from "@/lib/pointcloud/clearance";
import { selectDetectedPole, usePoleViz, getPoleVizState } from "@/lib/pointcloud/pole-viz";
import { POLE_MENU_SETTINGS } from "@/lib/pointcloud/pole-menu";

function ramp(r: Ramp, t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  if (r === "grey") return [0.25 + 0.65 * t, 0.25 + 0.65 * t, 0.25 + 0.65 * t];
  if (r === "viridis") return [0.27 + 0.7 * t * t, 0.0 + 0.9 * t, 0.33 + 0.3 * Math.sin(Math.PI * t)];
  // terrain: green → tan → white
  return t < 0.5 ? [0.2 + 0.9 * t, 0.5 + 0.3 * t, 0.2 + 0.2 * t] : [0.65 + 0.6 * (t - 0.5), 0.65 + 0.6 * (t - 0.5), 0.3 + 1.2 * (t - 0.5)];
}
const MAX_DRAW = 1_500_000;

// One 512×1 lookup texture holds colour + visibility for every class key, so
// toggling a class or changing its colour never rebuilds the point buffers.
const lutData = new Uint8Array(LUT_SIZE * 4);
const lutTex = new THREE.DataTexture(lutData, LUT_SIZE, 1, THREE.RGBAFormat);
lutTex.needsUpdate = true;
function useClassLut() {
  const s = usePointCloud();
  const { classHidden, classStyle } = s.settings;
  useEffect(() => {
    const hidden = new Set(classHidden); const c = new THREE.Color();
    for (let k = 0; k < LUT_SIZE; k++) {
      c.set(classStyle[k]?.color ?? defaultColor(k));
      lutData[k * 4] = Math.round(c.r * 255); lutData[k * 4 + 1] = Math.round(c.g * 255); lutData[k * 4 + 2] = Math.round(c.b * 255);
      lutData[k * 4 + 3] = hidden.has(k) ? 0 : 255;
    }
    lutTex.needsUpdate = true;
  }, [classHidden, classStyle]);
}

// Drawn point buffers + camera, so the right-click menu can pick the real
// LiDAR point under the cursor in screen space (robust for 1-px points).
const drawn = new Map<string, { g: THREE.BufferGeometry; idx: Uint32Array; d: Dataset }>();
let pickCam: THREE.Camera | null = null;
export function pickPointAtScreen(clientX: number, clientY: number, rect: DOMRect, maxPx = 10) {
  if (!pickCam) return null;
  const st = getPointCloudState(); const pv = getPoleVizState();
  const hidden = new Set(st.settings.classHidden);
  const m = new THREE.Matrix4().multiplyMatrices(pickCam.projectionMatrix, pickCam.matrixWorldInverse).elements;
  const mx = clientX - rect.left, my = clientY - rect.top;
  let best: { d: Dataset; i: number; score: number } | null = null;
  for (const { g, idx, d } of drawn.values()) {
    if (!d.visible) continue;
    const pos = g.getAttribute("position").array as Float32Array; const rnd = g.getAttribute("aRand").array as Float32Array;
    for (let k = 0; k < idx.length; k++) {
      const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w <= 0) continue;
      const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * rect.width;
      const sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * rect.height;
      const dp = Math.hypot(sx - mx, sy - my); if (dp > maxPx) continue;
      const i = idx[k]; const isPole = !!d.poleOf?.[i];
      if (isPole ? !pv.viz.showPoles : (pv.viz.isolate || rnd[k] > pv.viz.density || hidden.has(d.cls ? d.cls[i] : DERIVED_BASE + d.cat[i]))) continue;
      const score = dp + w * 0.02; // prefer nearest on screen, then nearest to camera
      if (!best || score < best.score) best = { d, i, score };
    }
  }
  if (!best) return null;
  const { d, i } = best;
  return { X: d.origin[0] + d.pos[i * 3], Y: d.origin[1] + d.pos[i * 3 + 1], Z: d.origin[2] + d.pos[i * 3 + 2], datasetId: d.id, dataset: d.name, index: i };
}

function DatasetPoints({ d }: { d: Dataset }) {
  const s = usePointCloud();
  const o = effectiveOrigin(s);
  const u = unitToFt(s.settings);
  const { colorBy, ramp: rp } = s.settings;
  const geom = useMemo(() => {
    if (!o) return null;
    const step = Math.max(1, Math.ceil(d.count / MAX_DRAW));
    const m = Math.ceil(d.count / step);
    const pos = new Float32Array(m * 3), col = new Float32Array(m * 3), key = new Float32Array(m), cf = new Float32Array(m), idx = new Uint32Array(m);
    const pid = new Float32Array(m), rnd = new Float32Array(m);
    const zr = Math.max(1e-6, d.bounds.maxZ - d.bounds.minZ);
    let k = 0;
    for (let i = 0; i < d.count; i += step, k++) {
      const X = d.origin[0] + d.pos[i * 3], Y = d.origin[1] + d.pos[i * 3 + 1], Z = d.origin[2] + d.pos[i * 3 + 2];
      const p = cloudToDesign(o, u, X, Y, Z);
      pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z;
      const rgb = ramp(rp, (Z - d.bounds.minZ) / zr);
      col[k * 3] = rgb[0]; col[k * 3 + 1] = rgb[1]; col[k * 3 + 2] = rgb[2];
      key[k] = d.cls ? d.cls[i] : DERIVED_BASE + d.cat[i]; cf[k] = d.conf ? d.conf[i] / 255 : 1; idx[k] = i;
      pid[k] = d.poleOf ? d.poleOf[i] : 0;
      rnd[k] = (((i * 2654435761) >>> 0) % 100003) / 100003; // fixed per point, so sampling is stable
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aKey", new THREE.BufferAttribute(key, 1));
    g.setAttribute("aConf", new THREE.BufferAttribute(cf, 1));
    g.setAttribute("aPole", new THREE.BufferAttribute(pid, 1));
    g.setAttribute("aRand", new THREE.BufferAttribute(rnd, 1));
    return { g, idx };
  }, [d, o?.x, o?.y, o?.z, o?.rot, o?.geo, u, rp]);
  const byClass = useRef({ value: colorBy === "class" });
  byClass.current.value = colorBy === "class";
  const sel = useRef({ value: -1 });
  sel.current.value = s.settings.classSelected ?? -1;
  const rev = useRef({ value: -1 });
  rev.current.value = s.settings.reviewHighlight && d.conf ? d.autoSummary?.reviewBelow ?? 0.6 : -1;
  useEffect(() => () => geom?.g.dispose(), [geom]);
  useEffect(() => { if (!geom) return; drawn.set(d.id, { g: geom.g, idx: geom.idx, d }); return () => { drawn.delete(d.id); }; }, [geom, d]);
  const pv = usePoleViz(); const v = pv.viz;
  const U = useRef({
    uPoleColor: { value: new THREE.Color(v.poleColor) }, uPoleShow: { value: v.showPoles }, uFocus: { value: v.focus }, uIsolate: { value: v.isolate },
    uOther: { value: v.otherOpacity }, uDensity: { value: v.density }, uSelPole: { value: -1 },
  }).current;
  U.uPoleColor.value.set(v.poleColor); U.uPoleShow.value = v.showPoles; U.uFocus.value = v.focus; U.uIsolate.value = v.isolate;
  U.uOther.value = v.otherOpacity; U.uDensity.value = v.density; U.uSelPole.value = pv.sel?.datasetId === d.id ? pv.sel.poleId : -1;
  const transparent = v.otherOpacity < 0.999 || v.focus;
  const onCompile = useMemo(() => (sh: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
    sh.uniforms.uLut = { value: lutTex }; sh.uniforms.uByClass = byClass.current; sh.uniforms.uSel = sel.current; sh.uniforms.uRev = rev.current;
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = "varying float vA;\n" + sh.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.a *= vA;");
    sh.vertexShader = "attribute float aKey;\nuniform sampler2D uLut;\nuniform bool uByClass;\nuniform float uSel;\nattribute float aConf;\nuniform float uRev;\n"
      + "attribute float aPole;\nattribute float aRand;\nuniform vec3 uPoleColor;\nuniform bool uPoleShow;\nuniform bool uFocus;\nuniform bool uIsolate;\nuniform float uOther;\nuniform float uDensity;\nuniform float uSelPole;\nvarying float vA;\n" + sh.vertexShader.replace(
      "#include <fog_vertex>",
      `#include <fog_vertex>
      vec4 cl = texture2D(uLut, vec2((aKey + 0.5) / ${LUT_SIZE}.0, 0.5));
      if (uByClass) vColor.rgb = cl.rgb;
      if (uSel >= 0.0 && abs(aKey - uSel) > 0.5) vColor.rgb *= 0.25;
      if (uRev >= 0.0) { if (aConf < uRev) vColor.rgb = vec3(1.0, 0.0, 1.0); else vColor.rgb *= 0.3; }
      vA = 1.0;
      bool hide = cl.a < 0.5;
      if (aPole > 0.5) {
        hide = !uPoleShow;
        vColor.rgb = abs(aPole - uSelPole) < 0.5 ? vec3(1.0) : uPoleColor;
        gl_PointSize *= abs(aPole - uSelPole) < 0.5 ? 2.0 : 1.5;
      } else {
        if (uIsolate || aRand > uDensity) hide = true;
        vA = uOther;
        if (uFocus) { vColor.rgb = mix(vColor.rgb, vec3(0.45), 0.65); vA *= 0.3; }
        if (uSelPole > 0.5) vColor.rgb *= 0.6;
      }
      if (hide) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }`,
    );
  }, []);
  if (!geom || !o) return null;
  return (
    <points
      geometry={geom.g}
      raycast={THREE.Points.prototype.raycast}
      onClick={(e) => {
        const k = e.index; if (k == null) return;
        const i = geom.idx[k];
        const key = d.cls ? d.cls[i] : DERIVED_BASE + d.cat[i];
        const pole = d.poleOf?.[i] ?? 0;
        if (pole) {
          if (!v.showPoles) return;
          e.stopPropagation(); selectDetectedPole({ datasetId: d.id, poleId: pole }); return;
        }
        if (v.isolate || (geom.g.getAttribute("aRand").getX(k) > v.density)) return; // not drawn → not pickable
        if (getPointCloudState().settings.classHidden.includes(key)) return; // hidden points are not pickable
        if (pv.sel) selectDetectedPole(null);
        e.stopPropagation();
        const label = getPointCloudState().settings.classStyle[key]?.label ?? keyLabel(key, d.pointFormat);
        setPicked({ x: d.origin[0] + d.pos[i * 3], y: d.origin[1] + d.pos[i * 3 + 1], z: d.origin[2] + d.pos[i * 3 + 2], dataset: d.name, category: d.cls ? `code ${key} — ${label}` : label });
      }}
    >
      <pointsMaterial key={transparent ? "t" : "o"} size={s.settings.pointSize} sizeAttenuation={false} vertexColors transparent={transparent} depthWrite={!transparent} onBeforeCompile={onCompile} />

    </points>
  );
}

function TerrainMesh() {
  const s = usePointCloud(); const isolate = usePoleViz().viz.isolate;
  const t = s.terrain; const o = effectiveOrigin(s); const u = unitToFt(s.settings);
  const geom = useMemo(() => {
    if (!t || !o) return null;
    if (t.tin) {
      const pos = new Float32Array(t.tin.xyz.length), col = new Float32Array(t.tin.xyz.length);
      const zr = Math.max(1e-6, t.zMax - t.zMin);
      for (let k = 0; k < t.tin.xyz.length; k += 3) {
        const p = cloudToDesign(o, u, t.tin.xyz[k], t.tin.xyz[k + 1], t.tin.xyz[k + 2]);
        pos.set([p.x, p.y + 0.02, p.z], k);
        col.set(ramp(s.settings.ramp, (t.tin.xyz[k + 2] - t.zMin) / zr), k);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(t.tin.triangles, 1)); g.computeVertexNormals();
      return g;
    }
    const step = Math.max(1, Math.ceil(Math.sqrt((t.nx * t.ny) / 250_000)));
    const nx = Math.ceil(t.nx / step), ny = Math.ceil(t.ny / step);
    const pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3);
    const valid = new Uint8Array(nx * ny);
    const zr = Math.max(1e-6, t.zMax - t.zMin);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const gi = Math.min(t.nx - 1, i * step), gj = Math.min(t.ny - 1, j * step);
      const z = t.z[gj * t.nx + gi]; const k = j * nx + i;
      const X = t.minX + (gi + 0.5) * t.cell, Y = t.minY + (gj + 0.5) * t.cell;
      const p = cloudToDesign(o, u, X, Y, Number.isNaN(z) ? t.zMin : z);
      pos.set([p.x, p.y + 0.02, p.z], k * 3);
      if (!Number.isNaN(z)) { valid[k] = 1; col.set(ramp(s.settings.ramp, (z - t.zMin) / zr), k * 3); }
    }
    const index: number[] = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      if (valid[a] && valid[b] && valid[c] && valid[d]) index.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setIndex(index); g.computeVertexNormals();
    return g;
  }, [t, o?.x, o?.y, o?.z, o?.rot, o?.geo, u, s.settings.ramp]);
  const contourGeometry = useMemo(() => {
    if (!t?.contours || !o) return null;
    const pos = new Float32Array(t.contours.length), col = new Float32Array(t.contours.length);
    for (let k = 0; k < t.contours.length; k += 3) {
      const p = cloudToDesign(o, u, t.contours[k], t.contours[k + 1], t.contours[k + 2]);
      pos.set([p.x, p.y + 0.06, p.z], k);
      col.set(ramp(s.settings.ramp, (t.contours[k + 2] - t.zMin) / Math.max(1e-6, t.zMax - t.zMin)), k);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3)); return g;
  }, [t, o?.x, o?.y, o?.z, o?.rot, o?.geo, u, s.settings.ramp]);
  useEffect(() => () => { geom?.dispose(); contourGeometry?.dispose(); }, [geom, contourGeometry]);
  if (!geom || !o || !s.settings.groundOn || isolate) return null;
  return (
    <group name="shared-terrain-surface">
    {s.settings.groundMeshVisible &&
    <mesh
      geometry={geom}
      onPointerMove={(e) => {
        const c = designToCloud(o, u, e.point.x, e.point.z);
        setHover({ x: c.X, y: c.Y, z: o.z + (e.point.y - 0.02) / u });
      }}
      onPointerOut={() => setHover(null)}
    >
      <meshStandardMaterial vertexColors transparent opacity={s.settings.groundOpacity} side={THREE.DoubleSide} roughness={0.95} depthWrite={s.settings.groundOpacity > 0.95} />
    </mesh>}
    {s.settings.tinEdgesVisible && <mesh geometry={geom} raycast={() => null}><meshBasicMaterial wireframe vertexColors transparent opacity={0.6} /></mesh>}
    {s.settings.contoursVisible && contourGeometry && <lineSegments geometry={contourGeometry} raycast={() => null}><lineBasicMaterial vertexColors /></lineSegments>}
    </group>
  );
}

const STATUS_COLOR = { pass: "#16a34a", warn: "#eab308", fail: "#dc2626", needs_review: "#64748b" } as const;

function ClearanceMarkers({ results }: { results: SpanClearance[] }) {
  const s = usePointCloud(); const o = effectiveOrigin(s); const u = unitToFt(s.settings);
  if (!o) return null;
  return (
    <>
      {results.map((r) => {
        if (!r.minAt) return null;
        const top = cloudToDesign(o, u, r.minAt.X, r.minAt.Y, r.minAt.cable_m / unitToM(s.settings));
        const bot = cloudToDesign(o, u, r.minAt.X, r.minAt.Y, r.minAt.ground_m / unitToM(s.settings));
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(top.x, top.y, top.z), new THREE.Vector3(bot.x, bot.y, bot.z)]);
        const color = STATUS_COLOR[r.status];
        return (
          <group key={r.spanId}>
            <lineSegments geometry={g}><lineBasicMaterial color={color} /></lineSegments>
            <mesh position={[top.x, top.y, top.z]}><sphereGeometry args={[0.5, 12, 12]} /><meshBasicMaterial color={color} /></mesh>
            <mesh position={[bot.x, bot.y, bot.z]}><sphereGeometry args={[0.35, 12, 12]} /><meshBasicMaterial color={color} /></mesh>
          </group>
        );
      })}
    </>
  );
}

// One line object for every detected pole's box plus one for the selected pole.
// Both are rebuilt (old geometry disposed) when detection or the frame changes,
// and are not mounted at all when the toggle is off — so no stale box can remain.
function boxLines(o: NonNullable<ReturnType<typeof effectiveOrigin>>, u: number, d: Dataset, only?: number) {
  const pts: number[] = []; const pad = 0.15 / unitToM(getPointCloudState().settings);
  for (const p of d.poles ?? []) {
    if (only != null && p.id !== only) continue;
    const c = [];
    for (const z of [p.baseZ, p.topZ]) for (const [x, y] of [[p.minX - pad, p.minY - pad], [p.maxX + pad, p.minY - pad], [p.maxX + pad, p.maxY + pad], [p.minX - pad, p.maxY + pad]]) {
      const q = cloudToDesign(o, u, d.origin[0] + x, d.origin[1] + y, d.origin[2] + z); c.push([q.x, q.y, q.z]);
    }
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) pts.push(...c[a], ...c[b]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); return g;
}
function PoleBoxes() {
  const s = usePointCloud(); const pv = usePoleViz(); const o = effectiveOrigin(s); const u = unitToFt(s.settings);
  const ds = s.datasets.filter((d) => d.visible && d.poles?.length);
  const all = useMemo(() => (o ? ds.map((d) => boxLines(o, u, d)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ds.map((d) => d.id + ":" + (d.poles?.length ?? 0) + ":" + (d.poles?.map((p) => p.id).join(",") ?? "")).join("|"), o?.x, o?.y, o?.z, o?.rot, o?.geo, u]);
  const selD = pv.sel ? ds.find((d) => d.id === pv.sel!.datasetId) : undefined;
  const sel = useMemo(() => (o && selD && pv.sel ? boxLines(o, u, selD, pv.sel.poleId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selD, pv.sel?.poleId, o?.x, o?.y, o?.z, o?.rot, o?.geo, u]);
  useEffect(() => () => all.forEach((g) => g.dispose()), [all]);
  useEffect(() => () => sel?.dispose(), [sel]);
  if (!pv.viz.showBoxes || !o) return null;
  return (
    <group name="pole-bounding-boxes">
      {all.map((g, i) => <lineSegments key={i} geometry={g} raycast={() => null}><lineBasicMaterial color={pv.viz.poleColor} transparent opacity={0.8} /></lineSegments>)}
      {sel && <lineSegments geometry={sel} raycast={() => null} renderOrder={3}><lineBasicMaterial color="#ffffff" depthTest={false} /></lineSegments>}
    </group>
  );
}

/** Zooms to a newly added dataset (or a new coordinate match) once. */
export function PointCloudLayer({ results }: { results: SpanClearance[] }) {
  const s = usePointCloud();
  useClassLut();
  const raycaster = useThree((t) => t.raycaster);
  const camera = useThree((t) => t.camera); pickCam = camera;
  // Point pick search radius (design feet, perpendicular to the camera ray).
  useEffect(() => { raycaster.params.Points = { threshold: POLE_MENU_SETTINGS.searchRadius_m / 0.3048 }; }, [raycaster]);
  if (!s.datasets.length) return null;
  return (
    <group>
      {s.datasets.filter((d) => d.visible).map((d) => <DatasetPoints key={d.id} d={d} />)}
      <TerrainMesh />
      <PoleBoxes />
      <ClearanceMarkers results={results} />
    </group>
  );
}
