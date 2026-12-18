import { useEffect, useMemo } from "react";
import { getPoleWoodFinish, createInspectionTexture } from "./PoleWoodMaterial";

export function WoodPoleMaterial({ color, end = false }: { color?: string; end?: boolean }) {
  const shared = useMemo(getPoleWoodFinish, []);
  const material = useMemo(() => {
    const base = end ? shared.end : shared.side;
    if (!color) return base;
    const tinted = base.clone(); tinted.color.set(color);
    return tinted;
  }, [shared, color, end]);
  useEffect(() => () => { if (material !== shared.side && material !== shared.end) material.dispose(); }, [material, shared]);
  return <primitive object={material} attach="material" dispose={null} />;
}

/** Display-only class/height plaque, not an inspection record or attachment. */
export function WoodPolePlaque({ poleClass, heightFt, y, radius }: { poleClass: string; heightFt: number; y: number; radius: number }) {
  const texture = useMemo(() => createInspectionTexture(poleClass, heightFt), [poleClass, heightFt]);
  useEffect(() => () => texture.dispose(), [texture]);
  return <mesh position={[0, y, radius + 0.008]} castShadow>
    <planeGeometry args={[0.22, 0.11]} />
    <meshStandardMaterial map={texture} roughness={0.55} metalness={0.65} polygonOffset polygonOffsetFactor={-1} />
  </mesh>;
}