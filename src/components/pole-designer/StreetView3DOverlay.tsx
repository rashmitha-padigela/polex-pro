// Real 3D (WebGL / three.js) rendering of the KMZ network geometry over a
// Street View panorama. Google cannot host meshes inside Street View, so a
// transparent WebGL canvas sits on top with a perspective camera synced to the
// panorama heading/pitch/zoom. Every mesh is built from buildNetworkGeo() —
// the same vertices the KMZ writer exports — and only used when Google terrain
// offsets are available (otherwise the flat SVG overlay is used).
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { PoleState, Span } from "./types";
import { buildNetworkGeo, metresPerDegree, FT_TO_M, type GeoPoint } from "@/lib/exporters/network-geo";

const CONDUCTOR_COLOR: Record<string, string> = {
  primary: "#ff2a2a", secondary: "#0080ff", neutral: "#f5f5f5", communication: "#00e5ff", transmission: "#7f0000",
};
const POLE_COLOR: Record<string, string> = { wood: "#8b5a2b", steel: "#9ca3af", concrete: "#d4d4d4" };
const armColor = (m: string) => (/steel|metal|galv|alum/i.test(m) ? "#a1a1aa" : /fiber|fibre|glass|composite/i.test(m) ? "#d6c27a" : "#7a4a24");
const isMetal = (m: string) => /steel|metal|galv|alum/i.test(m);
const EQUIP_COLOR: Partial<Record<string, string>> = { transformer: "#6b7280", streetlight: "#facc15", fuse: "#fb923c", arrester: "#a78bfa", regulator: "#60a5fa", riser: "#9ca3af" };
const CAM_H = 2.5, MAX_D = 400;

interface Meta { lat: number; lng: number }

export function StreetView3DOverlay({ poles, spans, activePoleId, meta, pov, size, groundOffsets, onSelectPole }: {
  poles: PoleState[]; spans: Span[]; activePoleId: string; meta: Meta;
  pov: { heading: number; pitch: number; zoom: number }; size: { w: number; h: number };
  groundOffsets: Map<string, number>;
  onSelectPole?: (id: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const st = useRef<{ r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; group: THREE.Group } | null>(null);
  const features = useMemo(
    () => buildNetworkGeo(poles, spans, { groundFt: (p) => (groundOffsets.get(p.id) ?? 0) / FT_TO_M }),
    [poles, spans, groundOffsets],
  );

  // Renderer setup once.
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x554433, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(60, 120, 40); scene.add(sun);
    const cam = new THREE.PerspectiveCamera(60, 1, 0.3, 2000);
    cam.position.set(0, CAM_H, 0); cam.rotation.order = "YXZ";
    const group = new THREE.Group(); scene.add(group);
    st.current = { r, scene, cam, group };
    return () => { disposeGroup(group); r.dispose(); st.current = null; };
  }, []);

  // Rebuild meshes when geometry changes. World: x = east, y = up, z = −north.
  useEffect(() => {
    const s = st.current; if (!s) return;
    disposeGroup(s.group);
    const { perLat, perLng } = metresPerDegree(meta.lat);
    const v = (g: GeoPoint) => new THREE.Vector3((g.lng - meta.lng) * perLng, g.alt_m, -(g.lat - meta.lat) * perLat);
    const mat = (c: string, metal = false, emissive = false) => new THREE.MeshStandardMaterial({
      color: c, roughness: metal ? 0.35 : 0.85, metalness: metal ? 0.8 : 0.05, emissive: emissive ? new THREE.Color("#fbbf24") : undefined, emissiveIntensity: emissive ? 0.35 : 0,
    });
    const between = (a: THREE.Vector3, b: THREE.Vector3, geo: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.Mesh(geo, m); const d = b.clone().sub(a);
      mesh.position.copy(a).addScaledVector(d, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      return mesh;
    };
    const near = new Set<string>();
    for (const f of features) if (f.kind === "pole" && Math.hypot(v(f.base).x, v(f.base).z) <= MAX_D) near.add(f.poleId);

    for (const f of features) {
      if (f.kind === "conductor") {
        const pts = f.points.map(v); if (!pts.some((p) => Math.hypot(p.x, p.z) <= MAX_D)) continue;
        const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
        const m = new THREE.MeshStandardMaterial({ color: CONDUCTOR_COLOR[f.conductorType] ?? "#e5e7eb", roughness: 0.4, metalness: 0.6 });
        s.group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(24, pts.length * 2), 0.025, 6, false), m));
        continue;
      }
      if (!near.has(f.poleId)) continue;
      const act = f.poleId === activePoleId;
      if (f.kind === "pole") {
        const a = v(f.base), b = v(f.top), L = a.distanceTo(b);
        const mesh = between(a, b, new THREE.CylinderGeometry(0.11, 0.16, L, 20), mat(POLE_COLOR[f.material] ?? POLE_COLOR.wood, f.material === "steel", act));
        mesh.userData.poleId = f.poleId; s.group.add(mesh);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.12, 20), mat(POLE_COLOR[f.material] ?? POLE_COLOR.wood));
        cap.position.copy(b).add(new THREE.Vector3(0, 0.06, 0)); s.group.add(cap);
      } else if (f.kind === "crossarm") {
        const a = v(f.endA), b = v(f.endB), L = a.distanceTo(b);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(L, 0.11, 0.09), mat(armColor(f.material), isMetal(f.material)));
        mesh.position.copy(a).lerp(b, 0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize());
        s.group.add(mesh);
      } else if (f.kind === "insulator") {
        const m = v(f.mount), t = v(f.tie), te = v(f.terminal);
        const porcelain = new THREE.MeshStandardMaterial({ color: "#ece8dc", roughness: 0.25, metalness: 0 });
        const L = m.distanceTo(t);
        if (L > 0.01) {
          s.group.add(between(m, t, new THREE.CylinderGeometry(0.035, 0.035, L, 12), porcelain));
          const sheds = Math.max(2, Math.min(8, Math.round(L / 0.06)));
          for (let i = 1; i <= sheds; i++) {
            const disc = between(m, t, new THREE.CylinderGeometry(0.075, 0.075, 0.015, 16), porcelain);
            disc.position.copy(m).lerp(t, i / (sheds + 1)); s.group.add(disc);
          }
        }
        if (t.distanceTo(te) > 0.01) s.group.add(between(t, te, new THREE.CylinderGeometry(0.01, 0.01, t.distanceTo(te), 6), mat("#9ca3af", true)));
      } else if (f.kind === "equipment") {
        const col = EQUIP_COLOR[f.equip]; if (!col) continue;
        const p = v(f.at);
        const mesh = f.equip === "transformer"
          ? new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.85, 20), mat(col, true))
          : new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.25, 0.18), mat(col, true));
        mesh.position.copy(p); s.group.add(mesh);
      }
    }
  }, [features, meta.lat, meta.lng, activePoleId]);

  // Sync camera + draw.
  useEffect(() => {
    const s = st.current; if (!s || size.w < 10 || size.h < 10) return;
    const rad = Math.PI / 180, aspect = size.w / size.h;
    const fovH = 180 / Math.pow(2, pov.zoom ?? 1);
    s.cam.aspect = aspect;
    s.cam.fov = (2 * Math.atan(Math.tan((fovH * rad) / 2) / aspect)) / rad;
    s.cam.rotation.set(pov.pitch * rad, -pov.heading * rad, 0);
    s.cam.updateProjectionMatrix();
    s.r.setSize(size.w, size.h, false);
    s.r.render(s.scene, s.cam);
  }, [pov, size, features, activePoleId, meta.lat, meta.lng]);

  const selRef = useRef(onSelectPole); selRef.current = onSelectPole;
  // Canvas stays click-through so panorama navigation works; pick on the parent.
  useEffect(() => {
    const host = canvasRef.current?.parentElement; if (!host) return;
    const h = (e: MouseEvent) => pick(e);
    host.addEventListener("click", h, true); return () => host.removeEventListener("click", h, true);
  }, []);
  const pick = (e: MouseEvent) => {
    const s = st.current; const c = canvasRef.current; if (!s || !c) return;
    const r = c.getBoundingClientRect();
    const ray = new THREE.Raycaster();     ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), s.cam);
    const hit = ray.intersectObjects(s.group.children).find((h) => h.object.userData.poleId);
    if (hit) selRef.current?.(hit.object.userData.poleId as string);
  };

  return (
    <canvas ref={canvasRef} className="absolute inset-0 pointer-events-none"
      style={{ width: size.w, height: size.h }} data-testid="sv-3d-overlay" />
  );
}

function disposeGroup(g: THREE.Group) {
  for (const o of [...g.children]) {
    g.remove(o);
    const m = o as THREE.Mesh; m.geometry?.dispose();
    const mm = m.material; if (Array.isArray(mm)) mm.forEach((x) => x.dispose()); else mm?.dispose();
  }
}
