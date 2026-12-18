import type { Attachment, PoleState, Span } from "@/components/pole-designer/types";

export function armForRef(pole: PoleState, ref: string): Attachment | undefined {
  const [kind, id] = ref.split(":");
  const a = pole.attachments.find(a => a.id === id);
  return kind === "arm" ? a : a?.kind === "insulator"
    ? pole.attachments.find(arm => arm.kind === "crossarm" && arm.id === String(a.props.crossarmId)) : undefined;
}

export interface ArmAlignment { yaw: number | null; mode: "Tangent" | "Bisector" | "Terminal" | "Review"; reason?: string }
const degrees = (r: number) => r * 180 / Math.PI;
const wrap = (d: number) => ((d % 360) + 360) % 360;

/** Unique neighbours, not span count/length, determine framing. Branches are not assigned invented bearings. */
export function crossarmAlignment(pole: PoleState, poles: PoleState[], spans: Span[], arm?: Attachment): ArmAlignment {
  const ids = new Set<string>();
  for (const s of spans) {
    const ref = s.fromPoleId === pole.id ? s.fromRef : s.toPoleId === pole.id ? s.toRef : null;
    if (ref === null || (arm && armForRef(pole, ref)?.id !== arm.id)) continue;
    ids.add(s.fromPoleId === pole.id ? s.toPoleId : s.fromPoleId);
  }
  const neighbours = [...ids].sort().map(id => poles.find(p => p.id === id)).filter(p => p !== undefined);
  if (!neighbours.length) return { yaw: null, mode: "Review", reason: "No connected spans" };
  if (neighbours.length > 2) return { yaw: null, mode: "Review", reason: "Branched framing: choose a manual orientation" };
  const vectors = neighbours.map(p => {
    const x = p.layoutX_ft - pole.layoutX_ft, z = (p.layoutZ_ft ?? 0) - (pole.layoutZ_ft ?? 0), length = Math.hypot(x, z);
    return { x: x / length, z: z / length, length };
  });
  if (vectors.some(v => !Number.isFinite(v.length) || v.length < 1e-6)) return { yaw: null, mode: "Review", reason: "Coincident or invalid pole coordinates" };
  let normal = vectors[0], mode: ArmAlignment["mode"] = "Terminal";
  if (vectors.length === 2) {
    // Incoming travel direction is opposite the first outward ray.
    const x = vectors[1].x - vectors[0].x, z = vectors[1].z - vectors[0].z, length = Math.hypot(x, z);
    if (length < 1e-6) return { yaw: null, mode: "Review", reason: "Overlapping span directions" };
    normal = { x: x / length, z: z / length, length };
    const deviation = degrees(Math.acos(Math.max(-1, Math.min(1, -vectors[0].x * vectors[1].x - vectors[0].z * vectors[1].z))));
    mode = deviation > 5 ? "Bisector" : "Tangent";
  }
  const sideYaw = arm?.props.mountSide === "back" ? 180 : arm?.props.mountSide === "left" ? -90 : arm?.props.mountSide === "right" ? 90 : 0;
  // Use the same transverse slot direction at both ends, independent of stored span direction.
  if (normal.x < -1e-9 || (Math.abs(normal.x) < 1e-9 && normal.z < 0)) normal = { ...normal, x: -normal.x, z: -normal.z };
  // Three.js positive Y rotation differs from plan heading; compensate exactly once.
  return { yaw: wrap(degrees(Math.atan2(normal.x, normal.z)) + (pole.headingDeg ?? 0) - sideYaw), mode };
}

export function armAutoAligns(a: Attachment): boolean {
  return a.kind === "crossarm" && !Number(a.props._manualRotation) && String(a.props.autoAlignWithConductors ?? 1) !== "0";
}

export function alignedAttachments(pole: PoleState, poles: PoleState[], spans: Span[]): Attachment[] {
  return pole.attachments.map(a => {
    if (!armAutoAligns(a)) return a;
    const result = crossarmAlignment(pole, poles, spans, a);
    return result.yaw === null ? a : { ...a, rotation_deg: result.yaw };
  });
}