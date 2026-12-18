import { useEffect, useMemo, type ReactNode } from "react";
import * as THREE from "three";
import type { Attachment, PoleState } from "./types";
import { aboveGroundHeight } from "./types";
import { poleSurfaceRadius } from "@/lib/pole-assembly/pole-frame";
import { resolveEquipmentFrame } from "@/lib/pole-assembly/mount-geometry";
import { equipmentEnvelope, equipmentTag, positiveValue, equipmentMountContacts, equipmentSupport } from "./equipment-geometry";

type Finish = "tank" | "steel" | "porcelain" | "polymer" | "bronze" | "copper" | "fiberglass" | "dark" | "glass";
let materials: Record<Finish, THREE.MeshStandardMaterial> | undefined;
function finishes() {
  if (materials) return materials;
  const css = getComputedStyle(document.documentElement);
  const names: Finish[] = ["tank", "steel", "porcelain", "polymer", "bronze", "copper", "fiberglass", "dark", "glass"];
  materials = Object.fromEntries(names.map(name => [name, new THREE.MeshStandardMaterial({
    color: css.getPropertyValue(`--equipment-${name}`).trim(),
    roughness: name === "porcelain" ? 0.22 : name === "polymer" ? 0.78 : 0.43,
    metalness: ["steel", "bronze", "copper", "tank"].includes(name) ? 0.7 : 0.05,
  })])) as Record<Finish, THREE.MeshStandardMaterial>;
  // Shared subtle galvanized/oil-painted surface; generated locally, no external fetch.
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const pixels = ctx.createImageData(128, 128);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const v = 150 + ((i * 17 + (i >>> 7) * 31) % 75);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v; pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const texture = new THREE.CanvasTexture(canvas); texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    materials.tank.bumpMap = texture; materials.tank.bumpScale = 0.002;
    materials.steel.bumpMap = texture; materials.steel.bumpScale = 0.001;
  }
  return materials;
}
function Surface({ finish = "steel" }: { finish?: Finish }) {
  const shared = useMemo(finishes, []);
  return <primitive object={shared[finish]} attach="material" dispose={null} />;
}
type XYZ = [number, number, number];
function Box({ at = [0, 0, 0], size, finish = "steel" }: { at?: XYZ; size: XYZ; finish?: Finish }) {
  return <mesh position={at} castShadow receiveShadow><boxGeometry args={size} /><Surface finish={finish} /></mesh>;
}
function Cylinder({ at = [0, 0, 0], radius, height, top = radius, finish = "steel", rotation }: { at?: XYZ; radius: number; height: number; top?: number; finish?: Finish; rotation?: XYZ }) {
  return <mesh position={at} rotation={rotation} castShadow receiveShadow><cylinderGeometry args={[top, radius, height, 20]} /><Surface finish={finish} /></mesh>;
}
function Ring({ at, radius, finish = "steel" }: { at: XYZ; radius: number; finish?: Finish }) {
  return <mesh position={at} castShadow><torusGeometry args={[radius, radius * 0.16, 6, 20]} /><Surface finish={finish} /></mesh>;
}
function Cable({ points, radius = 0.015, finish = "dark" }: { points: XYZ[]; radius?: number; finish?: Finish }) {
  const key = JSON.stringify(points);
  const geometry = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 18, radius, 6, false), [key, radius]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} castShadow><Surface finish={finish} /></mesh>;
}
function Bushing({ at = [0, 0, 0], count = 6, radius = 0.3, height = 0.75, finish = "porcelain" }: { at?: XYZ; count?: number; radius?: number; height?: number; finish?: Finish }) {
  return <group position={at}>
    <Cylinder radius={radius * 0.43} height={height} finish={finish} />
    {Array.from({ length: count }, (_, i) => <Cylinder key={i} at={[0, -height * 0.42 + height * 0.84 * i / Math.max(1, count - 1), 0]} radius={radius * (1 - 0.15 * i / count)} top={radius * 0.5} height={height / (count * 3)} finish={finish} />)}
    <Cylinder at={[0, height * 0.55, 0]} radius={radius * 0.18} height={height * 0.2} finish="steel" />
    <Cylinder at={[0, -height * 0.55, 0]} radius={radius * 0.5} height={height * 0.15} />
  </group>;
}
function FuseBody({ a }: { a: Attachment }) {
  const tube = positiveValue(a.props.rating_A, 100) >= 200 ? 0.095 : 0.075;
  return <group>
    <Bushing at={[-0.16, 0.49, 0]} radius={0.32} height={0.74} count={6} />
    <Cylinder at={[0.25, 0.5, 0.12]} radius={tube} height={0.76} finish="fiberglass" />
    <Box at={[0, 0.9, 0.05]} size={[0.65, 0.045, 0.12]} finish="bronze" />
    <Box at={[0, 0.11, 0.05]} size={[0.65, 0.08, 0.16]} finish="bronze" />
    <Ring at={[0.3, 0.8, 0.18]} radius={0.09} finish="bronze" />
    <Cylinder at={[0.25, 0.11, 0.12]} radius={0.12} height={0.09} finish="bronze" />
    <Box at={[-0.15, 0.45, -0.35]} size={[0.2, 0.08, 0.3]} />
    {[0.11, 0.9].map(y => <Cylinder key={y} at={[-0.38, y, 0.04]} radius={0.04} height={0.14} finish="steel" />)}
  </group>;
}
function ArresterBody({ a }: { a: Attachment }) {
  return <group>
    <Bushing at={[0, 0.51, 0]} radius={0.44} height={0.75} count={positiveValue(a.props.voltage_kV, 10) >= 18 ? 9 : 7} finish="polymer" />
    <Box at={[0, 0.08, -0.22]} size={[0.6, 0.1, 0.5]} />
    <Cylinder at={[0, 0.03, 0]} radius={0.12} height={0.06} finish="dark" />
    <Cable points={[[0, 0.05, 0.1], [0.13, 0, 0.25], [0.25, 0, 0.35]]} finish="copper" />
    <Box at={[0, 0.98, 0]} size={[0.2, 0.04, 0.08]} />
  </group>;
}
function RegulatorBody() {
  return <group>
    <Cylinder at={[0, 0.42, 0]} radius={0.32} height={0.73} finish="tank" />
    <Cylinder at={[0, 0.79, 0]} radius={0.36} height={0.035} />
    <Box at={[0, 0.025, 0]} size={[0.9, 0.05, 0.8]} />
    {Array.from({ length: 8 }, (_, i) => <Box key={i} at={[-0.46, 0.43, (i - 3.5) * 0.065]} size={[0.21, 0.53, 0.025]} finish="tank" />)}
    {[-0.19, 0, 0.19].map(x => <Bushing key={x} at={[x, 0.88, 0]} height={0.17} radius={0.06} count={4} />)}
    <Cylinder at={[0.13, 0.82, 0.23]} radius={0.09} height={0.025} rotation={[Math.PI / 2, 0, 0]} finish="glass" />
    <Box at={[0.13, 0.84, 0.247]} size={[0.009, 0.07, 0.008]} finish="dark" />
    <Box at={[0, 0.35, 0.36]} size={[0.25, 0.33, 0.12]} finish="tank" />
    <Box at={[0, 0.39, 0.426]} size={[0.16, 0.16, 0.009]} finish="dark" />
    <Box at={[0, 0.44, 0.433]} size={[0.11, 0.04, 0.008]} finish="glass" />
    {[-0.05, 0, 0.05].map(x => <Box key={x} at={[x, 0.36, 0.435]} size={[0.022, 0.018, 0.008]} />)}
    <Cable points={[[0.02, 0.79, 0.24], [0.14, 0.62, 0.34], [0.13, 0.35, 0.36]]} radius={0.008} />
    {[-0.23, 0.23].map(x => <Ring key={x} at={[x, 0.73, 0.24]} radius={0.04} />)}
  </group>;
}
function TagPlate({ text, width, height, orange = false, vertical = false }: { text: string; width: number; height: number; orange?: boolean; vertical?: boolean }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas"); canvas.width = 512; canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const css = getComputedStyle(document.documentElement);
      ctx.fillStyle = css.getPropertyValue(orange ? "--equipment-tag-orange" : "--equipment-tag-yellow").trim(); ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = css.getPropertyValue("--equipment-dark").trim(); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const rows = vertical ? Array.from(text.slice(0, 12)) : text.split("\n").slice(0, 4);
      const rowH = 410 / Math.max(1, rows.length);
      rows.forEach((row, i) => { ctx.font = `bold ${Math.min(rowH * 0.75, 65)}px monospace`; ctx.fillText(row, 256, 35 + rowH * (i + 0.5), 460); });
      // Decorative inventory stripes only, never an invented/scannable identifier.
      for (let i = 0; i < 36; i++) ctx.fillRect(50 + i * 11, 460, 2 + i % 3, 28);
      for (const x of [15, 497]) for (const y of [15, 497]) { ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
    }
    const result = new THREE.CanvasTexture(canvas); result.colorSpace = THREE.SRGBColorSpace; return result;
  }, [text, orange, vertical]);
  useEffect(() => () => texture.dispose(), [texture]);
  return <mesh castShadow><boxGeometry args={[width, height, 0.012]} /><meshStandardMaterial map={texture} metalness={0.4} roughness={0.45} /></mesh>;
}
function TagBody({ a }: { a: Attachment }) {
  const vertical = a.props.tagStyle === "vertical";
  return <group position={[0, 0.5, 0]}>
    <TagPlate text={equipmentTag(a)} width={vertical ? 0.28 : 1} height={1} vertical={vertical} orange={a.props.tagStyle === "fiber"} />
  </group>;
}
/** Keeps the previous bottom mount point, measured envelope and side/yaw convention. */
export function EquipmentModel({ a, pole }: { a: Attachment; pole: PoleState }) {
  const size = equipmentEnvelope(a), above = aboveGroundHeight(pole);
  const frame = resolveEquipmentFrame(a, above, pole.type, pole);
  const y = frame.mountPoint.y;
  const standoff = a.kind === "poletag"
    ? 0.006 * size[2] + 0.002
    : size[2] / 2 + 0.05;
  const offset = frame.poleRadius + standoff;
  let body: ReactNode;
  if (a.props.shape === 'Box') body = <Box at={[0, 0.5, 0]} size={[1, 1, 1]} finish="tank" />;
  else if (a.props.shape === 'Cylinder') body = <Cylinder at={[0, 0.5, 0]} radius={0.5} height={1} finish="tank" />;
  else if (a.props.shape === 'Antenna') body = <Box at={[0, 0.5, 0]} size={[1, 1, 0.25]} finish="polymer" />;
  else if (a.kind === "fuse") body = <FuseBody a={a} />;
  else if (a.kind === "arrester") body = <ArresterBody a={a} />;
  else if (a.kind === "regulator") body = <RegulatorBody />;
  else if (a.kind === "poletag") body = <TagBody a={a} />;
  else body = <group><Cylinder at={[0, 0.5, 0]} radius={0.34} height={0.86} finish={String(a.props.size).includes("PVC") ? "dark" : "steel"} /><Cable points={[[0, 0.9, 0], [0, 0.96, 0.1], [0, 0.96, 0.4]]} radius={0.28} />{[0.2, 0.5, 0.8].map(h => <Box key={h} at={[0, h, -0.25]} size={[0.8, 0.012, 0.5]} />)}<Cable points={[[0, 0.08, 0], [0, 0.025, 0.15], [0, 0.025, 0.42]]} radius={0.28} /></group>;
  return <group position={[frame.mountPoint.x, frame.mountPoint.y, frame.mountPoint.z]} quaternion={frame.quaternion}>
    {equipmentMountContacts(a, size).map((contact, i) => {
      const support = equipmentSupport(poleSurfaceRadius(pole, y + contact.y), offset, contact.rearZ, contact.x);
      return <Box key={i} at={[contact.x, contact.y, standoff + support.centerZ]} size={[Math.min(0.18, size[0] * 0.3), Math.min(0.2, size[1] * 0.12), support.length]} />;
    })}
    <group position={[0, 0, standoff]} scale={size}>{body}</group>
    <mesh position={[0, size[1] / 2, standoff]}><boxGeometry args={[Math.max(size[0], 0.25), Math.max(size[1], 0.5), Math.max(size[2], 0.25)]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} /></mesh>
  </group>;
}
/** Detail-only additions retain the original transformer can and bushing positions. */
export function TransformerDetails({ radius: r, height: h, kva }: { radius: number; height: number; kva: number }) {
  return <group>
    {Array.from({ length: 8 }, (_, i) => <Box key={i} at={[(i - 3.5) * r / 5, 0, -r]} size={[r / 12, h * 0.64, r * 0.38]} finish="tank" />)}
    <Cylinder at={[r * 0.55, -h * 0.42, r * 0.7]} radius={0.035} height={0.06} finish="bronze" />
    <Box at={[-r * 0.65, -h * 0.3, r * 0.72]} size={[0.09, 0.06, 0.035]} finish="copper" />
    <group position={[0, 0, r + 0.009]}><TagPlate text={`${kva} kVA`} width={r * 0.9} height={h * 0.18} /></group>
  </group>;
}
export function StreetLightDetails({ length }: { length: number }) {
  return <group>
    <Cable points={[[0, 0, 0], [0, 0.03, length * 0.35], [0, 0.18, length * 0.75], [0, 0.08, length]]} radius={0.05} finish="steel" />
    <Box at={[0, -0.05, length]} size={[0.38, 0.13, 0.65]} finish="tank" />
    <Box at={[0, -0.12, length]} size={[0.3, 0.012, 0.51]} finish="glass" />
    <Cylinder at={[0, 0.05, length - 0.16]} radius={0.045} height={0.07} finish="dark" />
  </group>;
}