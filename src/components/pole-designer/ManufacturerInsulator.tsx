import { useEffect, useMemo, useState } from "react";
import { Vector2 } from "three";
import { buildInsulatorProfile, type InsulatorProfileKind } from "@/lib/insulator-profile";

/** Original schematic mesh: documented length/diameter, approximate contour.
 * Origin is the mounting bolt; the conductor endpoint is exactly lengthFt away.
 * This component never owns picking, parenting or pivot transforms.
 */
export function ManufacturerInsulator({ props, highlight }: {
  props: Record<string, string | number>; highlight?: string;
}) {
  const kind = String(props.profileKind) as InsulatorProfileKind;
  const height = Number(props.height_in);
  const diameter = Number(props.diameter_in);
  const valid = Number.isFinite(height) && height > 0 && Number.isFinite(diameter) && diameter > 0;
  const profile = useMemo(() => valid
    ? buildInsulatorProfile(kind, height, diameter, Number(props.sheds) || 6, Number(props.rodDiameter_in))
    : null, [kind, height, diameter, props.sheds, props.rodDiameter_in, valid]);
  const points = useMemo(() => profile?.points.map(p => new Vector2(p.x, p.y)) ?? [], [profile]);
  const [finish, setFinish] = useState<{ body?: string; metal?: string }>({});
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    setFinish({
      body: css.getPropertyValue(kind === "polymer-post" ? "--insulator-silicone" : "--insulator-porcelain").trim(),
      metal: css.getPropertyValue("--insulator-galvanized").trim(),
    });
  }, [kind]);
  if (!profile) return null; // Never render an invented manufacturer diameter.
  const hanging = String(props.hanging) === "true";
  const horizontal = String(props.orientation) === "horizontal";
  const flipped = props.flipped === 1 || props.flipped === "1" || props.flipped === "true";
  const rz = horizontal ? (flipped ? Math.PI / 2 : -Math.PI / 2) : hanging ? Math.PI : 0;
  const { lengthFt: length, radiusFt: radius } = profile;
  const polymer = kind === "polymer-post";
  return (
    <group rotation={[0, 0, rz]}>
      <mesh castShadow receiveShadow>
        <latheGeometry args={[points, 48]} />
        <meshPhysicalMaterial color={highlight ?? finish.body} roughness={polymer ? 0.65 : 0.2}
          metalness={0} clearcoat={polymer ? 0.05 : 0.65} clearcoatRoughness={0.12} />
      </mesh>
      {(kind === "porcelain-spool" ? [] : [0.05, 0.95]).map((t) => (
        <mesh key={t} position={[0, length * t, 0]} castShadow>
          <cylinderGeometry args={[radius * 0.3, radius * 0.3, length * 0.1, 24]} />
          <meshStandardMaterial color={finish.metal} roughness={0.45} metalness={0.75} />
        </mesh>
      ))}
      {polymer && (
        <mesh position={[0, length * 0.98, 0]} castShadow>
          <boxGeometry args={[radius * 0.9, length * 0.04, radius * 0.5]} />
          <meshStandardMaterial color={finish.metal} roughness={0.45} metalness={0.75} />
        </mesh>
      )}
    </group>
  );
}