import * as THREE from "three";
import {
  aboveGroundHeight,
  type Attachment,
  type AttachmentKind,
  type PoleState,
  type Span,
} from "@/components/pole-designer/types";
import {
  armDrawsOwnInsulators,
  effectiveAttachments,
  resolveEndpointLocal,
} from "@/lib/exporters/scene-geometry";
import {
  crossarmSlotCount,
  crossarmSlotOffsetFt,
  resolveCrossarmFrame,
  resolveEquipmentFrame,
  resolveInsulatorMount,
} from "@/lib/pole-assembly/mount-geometry";
import { poleLabelTopOffsetFt } from "@/lib/label-scale";
import { attachmentHeight, poleBodyRadii, rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import { equipmentEnvelope } from "@/components/pole-designer/equipment-geometry";
import { liveBaseY } from "@/lib/pointcloud/snap";
import { buildGuyModel } from '@/lib/pole-assembly/guy-model';

export const FT_TO_M = 0.3048;

export type NetworkPickTarget =
  | { kind: "pole"; poleId: string; label: string }
  | { kind: "attachment"; poleId: string; attachmentId: string; attachmentKind: AttachmentKind; label: string }
  | { kind: "span"; spanId: string; label: string };

export interface NetworkSceneInput {
  poles: PoleState[];
  spans: Span[];
  activePoleId?: string | null;
  selectedPoleIds?: string[];
  selectedAttachmentId?: string | null;
  selectedSpanId?: string | null;
  /** Optional custom ground elevation resolver (ft) for tests or custom datums. */
  baseYLookup?: (pole: PoleState) => number;
}

export interface BuiltNetworkTopology {
  group: THREE.Group;
  pickables: THREE.Object3D[];
  center: THREE.Vector3;
  fitDistance: number;
  minGroundZ: number;
  spanExtentM: number;
  poleFocusMap: Map<string, { target: THREE.Vector3; distance: number }>;
  poleCount: number;
  spanCount: number;
  deviceCount: number;
  dispose: () => void;
}

/**
 * Converts Design View scene coordinates (feet, Y-up: +X East, +Y Up, +Z South)
 * into Z-up ENU world coordinates (meters: +X East, +Y True North, +Z Up).
 */
export function sceneFtToEnuMeters(xFt: number, yFt: number, zFt: number): THREE.Vector3 {
  return new THREE.Vector3(xFt * FT_TO_M, -zFt * FT_TO_M, yFt * FT_TO_M);
}

/** Converts a pole-local Y-up foot vector into world Z-up ENU meters. */
function localFtToEnuWorld(
  localFt: { x: number; y: number; z: number },
  pole: PoleState,
  baseYFt: number,
): THREE.Vector3 {
  const r = rotatePoleOffset(localFt, pole);
  return sceneFtToEnuMeters(pole.layoutX_ft + r.x, baseYFt + r.y, (pole.layoutZ_ft ?? 0) + r.z);
}

function tagPick(obj: THREE.Object3D, pick: NetworkPickTarget, pickables: THREE.Object3D[]): void {
  obj.userData.pick = pick;
  pickables.push(obj);
}

function createPoleLabelSprite(label: string, selected: boolean): THREE.Sprite | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = selected ? "rgba(15, 76, 92, 0.94)" : "rgba(22, 30, 36, 0.86)";
  ctx.beginPath();
  ctx.roundRect(6, 8, 244, 48, 10);
  ctx.fill();
  ctx.strokeStyle = selected ? "#38BDF8" : "#3FA9A0";
  ctx.lineWidth = selected ? 3 : 2;
  ctx.stroke();

  ctx.fillStyle = "#F0F5F6";
  ctx.font = '600 24px "Space Grotesk", system-ui, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label.slice(0, 16), 128, 33, 224);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.9, 0.48, 1);
  return sprite;
}

function createWoodTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#6F4C2E";
  ctx.fillRect(0, 0, 64, 128);
  for (let x = 0; x < 64; x += 3) {
    ctx.fillStyle = x % 6 === 0 ? "rgba(42, 26, 14, 0.28)" : "rgba(146, 108, 72, 0.16)";
    ctx.fillRect(x, 0, 2, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function spanClassColor(span: Span): number {
  if (span.color && /^#?[0-9a-f]{6}$/i.test(span.color)) {
    return new THREE.Color(span.color.startsWith("#") ? span.color : `#${span.color}`).getHex();
  }
  switch (span.conductorType) {
    case "transmission": return 0x1d4ed8;
    case "primary": return 0x202930;
    case "secondary": return 0xd97706;
    case "neutral": return 0x4b5d69;
    case "communication": return 0x0f7c78;
    default: return 0x202930;
  }
}

function makeMaterial(
  color: number,
  selected: boolean,
  opts: { roughness?: number; metalness?: number; map?: THREE.Texture | null } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: selected ? 0x38bdf8 : color,
    emissive: selected ? 0x0ea5e9 : 0x000000,
    emissiveIntensity: selected ? 0.35 : 0,
    roughness: opts.roughness ?? 0.65,
    metalness: opts.metalness ?? 0.15,
    map: selected ? null : (opts.map ?? null),
  });
}

function buildAttachmentMesh(
  a: Attachment,
  pole: PoleState,
  aboveFt: number,
  allEff: Attachment[],
  selected: boolean,
  pickables: THREE.Object3D[],
): THREE.Object3D | null {
  const pick: NetworkPickTarget = {
    kind: "attachment",
    poleId: pole.id,
    attachmentId: a.id,
    attachmentKind: a.kind,
    label: `${pole.label} · ${a.name || a.kind}`,
  };

  if (a.kind === "crossarm") {
    const frame = resolveCrossarmFrame(a, aboveFt, pole.type, pole);
    const armGroup = new THREE.Group();
    armGroup.position.copy(frame.center);
    armGroup.quaternion.copy(frame.quaternion);

    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(frame.length, frame.width, frame.thickness),
      makeMaterial(0x7c5737, selected, { roughness: 0.8 }),
    );
    tagPick(beam, pick, pickables);
    armGroup.add(beam);

    // Compact V-braces
    const braceMat = makeMaterial(0x8d979c, selected, { metalness: 0.5, roughness: 0.45 });
    for (const side of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(frame.length * 0.28, 0.1, 0.1), braceMat);
      brace.position.set(side * frame.length * 0.14, -frame.width * 2.1, 0);
      brace.rotation.z = side * 0.62;
      armGroup.add(brace);
    }

    if (armDrawsOwnInsulators(a)) {
      const qty = crossarmSlotCount(a);
      const insMat = makeMaterial(0x6f432e, selected, { roughness: 0.3 });
      for (let i = 0; i < qty; i++) {
        const off = crossarmSlotOffsetFt(a, i);
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.55, 10), insMat);
        ins.position.set(off, frame.width / 2 + 0.28, 0);
        tagPick(ins, pick, pickables);
        armGroup.add(ins);
      }
    }
    return armGroup;
  }

  if (a.kind === "insulator") {
    const mount = resolveInsulatorMount(a, aboveFt, pole.type, allEff, pole);
    const group = new THREE.Group();
    group.position.copy(mount.mountPoint);
    group.quaternion.copy(mount.bodyQuaternion);
    const bodyLen = Math.max(0.45, mount.mountPoint.distanceTo(mount.terminalPoint));
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, bodyLen, 12),
      makeMaterial(0x7a4b33, selected, { roughness: 0.3 }),
    );
    body.position.y = bodyLen / 2;
    tagPick(body, pick, pickables);
    group.add(body);
    return group;
  }

  if (a.kind === "guy") {
    const grp = buildGuyModel(a, pole, aboveFt, makeMaterial(0x7c878e, selected, { metalness: 0.5 }));
    grp.traverse(o => { if (o instanceof THREE.Mesh || o instanceof THREE.Line) tagPick(o, pick, pickables); });
    return grp;
  }

  if (a.kind === "conductor") return null;

  const eqFrame = resolveEquipmentFrame(a, aboveFt, pole.type, pole);
  const [w, h, d] = equipmentEnvelope(a);
  const grp = new THREE.Group();
  grp.position.copy(eqFrame.mountPoint);
  grp.quaternion.copy(eqFrame.quaternion);

  if (a.kind === "transformer") {
    const r = Math.max(0.6, w / 2);
    const tankH = Math.max(1.8, h);
    const tank = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, tankH, 16),
      makeMaterial(0x95a1a8, selected, { metalness: 0.35, roughness: 0.45 }),
    );
    tank.position.set(0, 0, r + 0.35);
    tagPick(tank, pick, pickables);
    grp.add(tank);

    const bushing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.16, 0.8, 10),
      makeMaterial(0x6f432e, selected, { roughness: 0.3 }),
    );
    bushing.position.set(0, tankH / 2 + 0.4, r + 0.35);
    tagPick(bushing, pick, pickables);
    grp.add(bushing);

    const bracket = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, tankH * 0.45, 0.6),
      makeMaterial(0x78848c, selected, { metalness: 0.5 }),
    );
    bracket.position.set(0, 0, 0.28);
    grp.add(bracket);
    return grp;
  }

  if (a.kind === "streetlight") {
    const armLen = Math.max(3, Number(a.props.armLength_ft) || 6);
    const mast = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.18, armLen),
      makeMaterial(0x94a3b8, selected, { metalness: 0.55 }),
    );
    mast.position.set(0, 0.3, armLen / 2);
    tagPick(mast, pick, pickables);
    grp.add(mast);

    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.32, 1.35),
      makeMaterial(0xe2e8f0, selected, { metalness: 0.3, roughness: 0.35 }),
    );
    head.position.set(0, 0.25, armLen + 0.4);
    tagPick(head, pick, pickables);
    grp.add(head);
    return grp;
  }

  const kindColor: Partial<Record<AttachmentKind, number>> = {
    arrester: 0x0284c7,
    fuse: 0xd97706,
    regulator: 0x64748b,
    riser: 0x475569,
    poletag: 0xeab308,
    bolt: 0x94a3b8,
    ringbolt: 0x94a3b8,
    groundwire: 0xb45309,
  };
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(Math.max(0.4, w), Math.max(0.4, h), Math.max(0.4, d)),
    makeMaterial(kindColor[a.kind] ?? 0x64748b, selected),
  );
  box.position.set(0, 0, Math.max(0.3, d / 2 + 0.12));
  tagPick(box, pick, pickables);
  grp.add(box);
  return grp;
}

/**
 * Builds the live utility-network 3D topology group from Pole Designer state
 * in exact Z-up ENU meters (+X East, +Y True North, +Z Up).
 */
export function buildNetworkTopology(input: NetworkSceneInput): BuiltNetworkTopology {
  const { poles, spans, activePoleId, selectedAttachmentId, selectedSpanId } = input;
  const selectedSet = new Set(input.selectedPoleIds ?? []);
  if (activePoleId) selectedSet.add(activePoleId);

  const getBaseY = input.baseYLookup ?? liveBaseY;
  const group = new THREE.Group();
  group.name = "utility-network-topology";

  const pickables: THREE.Object3D[] = [];
  const poleFocusMap = new Map<string, { target: THREE.Vector3; distance: number }>();
  const textures: THREE.Texture[] = [];
  const woodTex = createWoodTexture();
  if (woodTex) textures.push(woodTex);

  const bounds = new THREE.Box3();
  const baseYByPoleId = new Map<string, number>();
  const effByPoleId = new Map<string, Attachment[]>();
  let minGroundZ = Infinity;
  let deviceCount = 0;

  for (const pole of poles) {
    const baseYFt = getBaseY(pole);
    baseYByPoleId.set(pole.id, baseYFt);
    const aboveFt = Math.max(1, aboveGroundHeight(pole));
    const aboveM = aboveFt * FT_TO_M;
    const baseEnu = sceneFtToEnuMeters(pole.layoutX_ft, baseYFt, pole.layoutZ_ft ?? 0);
    if (baseEnu.z < minGroundZ) minGroundZ = baseEnu.z;

    const isPoleSelected = selectedSet.has(pole.id);
    const polePick: NetworkPickTarget = { kind: "pole", poleId: pole.id, label: pole.label };

    const poleEnuGroup = new THREE.Group();
    poleEnuGroup.position.copy(baseEnu);

    // Ground collar & selection ring in Z-up ENU plane
    const collar = new THREE.Mesh(
      new THREE.RingGeometry(0.34, isPoleSelected ? 0.92 : 0.6, 24),
      new THREE.MeshBasicMaterial({
        color: isPoleSelected ? 0x0ea5e9 : 0x5c707a,
        side: THREE.DoubleSide,
      }),
    );
    collar.position.z = 0.03;
    tagPick(collar, polePick, pickables);
    poleEnuGroup.add(collar);

    // Local Y-up feet frame mapped into Z-up ENU meters via Rx(+90°) + FT_TO_M
    const localFrame = new THREE.Group();
    localFrame.rotation.x = Math.PI / 2;
    localFrame.scale.setScalar(FT_TO_M);

    const assembly = new THREE.Group();
    assembly.rotation.y = -((pole.headingDeg ?? 0) * Math.PI) / 180;

    // Tapered pole trunk
    const radii = poleBodyRadii(pole);
    const poleBaseColor =
      pole.type === "steel" ? 0x8c98a1
        : pole.type === "concrete" ? 0xb5bcc0
          : pole.type === "iron" ? 0x525b63
            : 0xffffff;
    const trunkMat = makeMaterial(poleBaseColor, isPoleSelected, {
      roughness: pole.type === "steel" ? 0.45 : 0.85,
      metalness: pole.type === "steel" || pole.type === "iron" ? 0.45 : 0.05,
      map: pole.type === "wood" ? woodTex : null,
    });
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(radii.top, radii.bottom, aboveFt, 16),
      trunkMat,
    );
    trunk.position.y = aboveFt / 2;
    tagPick(trunk, polePick, pickables);
    assembly.add(trunk);

    // Attachments & devices
    const effAtts = effectiveAttachments(pole, poles, spans);
    effByPoleId.set(pole.id, effAtts);
    for (const att of effAtts) {
      const attSelected = pole.id === activePoleId && att.id === selectedAttachmentId;
      const mesh = buildAttachmentMesh(att, pole, aboveFt, effAtts, attSelected, pickables);
      if (mesh) {
        assembly.add(mesh);
        deviceCount++;
      }
    }

    // Hanging cables (single-pole supported cables)
    for (const hc of pole.hangingCables ?? []) {
      const attachY = attachmentHeight(aboveFt, hc.heightFromTop_ft ?? 6);
      const dirRad = ((hc.direction_deg ?? 0) * Math.PI) / 180;
      const len = Math.max(2, hc.distance_ft ?? 20);
      const start = new THREE.Vector3(0, attachY, 0);
      const end = hc.mode === "drop"
        ? new THREE.Vector3(0, Math.max(0.5, attachY - len), 0)
        : new THREE.Vector3(Math.cos(dirRad) * len, Math.max(1, attachY - 3), Math.sin(dirRad) * len);
      const mid = start.clone().lerp(end, 0.5);
      if (hc.mode !== "drop") mid.y -= Math.max(0.5, hc.sag_ft ?? 1.5);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const cableMesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 12, 0.07, 6, false),
        makeMaterial(0x0f766e, false),
      );
      assembly.add(cableMesh);
    }

    localFrame.add(assembly);
    poleEnuGroup.add(localFrame);

    // Floating pole ID tag
    const tag = createPoleLabelSprite(pole.label, isPoleSelected);
    if (tag) {
      const extraClearFt = effAtts.some((att) => att.kind !== "conductor" && att.heightFromTop <= 2.5) ? 1.4 : 0;
      tag.position.set(0, 0, aboveM + poleLabelTopOffsetFt(aboveFt, extraClearFt) * FT_TO_M);
      tag.userData["dynamicLabel"] = {
        kind: pole.type === "steel" || pole.type === "iron" ? "tower" : "pole",
        aspect: 4,
        objectSizeM: aboveM,
      };
      poleEnuGroup.add(tag);
    }

    group.add(poleEnuGroup);

    const poleTop = new THREE.Vector3(baseEnu.x, baseEnu.y, baseEnu.z + aboveM);
    const poleMid = new THREE.Vector3(baseEnu.x, baseEnu.y, baseEnu.z + aboveM * 0.55);
    bounds.expandByPoint(baseEnu);
    bounds.expandByPoint(poleTop);
    poleFocusMap.set(pole.id, { target: poleMid, distance: Math.max(18, aboveM * 2.2) });
  }

  // Conductor spans / network links with catenary sag
  const poleById = new Map(poles.map((p) => [p.id, p]));
  for (const span of spans) {
    const pA = poleById.get(span.fromPoleId);
    const pB = poleById.get(span.toPoleId);
    if (!pA || !pB) continue;

    const baseA = baseYByPoleId.get(pA.id) ?? 0;
    const baseB = baseYByPoleId.get(pB.id) ?? 0;
    const aboveA = Math.max(1, aboveGroundHeight(pA));
    const aboveB = Math.max(1, aboveGroundHeight(pB));
    const attA = effByPoleId.get(pA.id) ?? pA.attachments;
    const attB = effByPoleId.get(pB.id) ?? pB.attachments;

    const localA = resolveEndpointLocal(span.fromRef, attA, aboveA, pA.type, pA) ?? new THREE.Vector3(0, aboveA - 1.5, 0);
    const localB = resolveEndpointLocal(span.toRef, attB, aboveB, pB.type, pB) ?? new THREE.Vector3(0, aboveB - 1.5, 0);

    const worldA = localFtToEnuWorld(localA, pA, baseA);
    const worldB = localFtToEnuWorld(localB, pB, baseB);
    const sagM = Math.max(0.05, (Number.isFinite(span.sag_ft) ? span.sag_ft : 1.5) * FT_TO_M);

    const pts: THREE.Vector3[] = [];
    const segs = 20;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = new THREE.Vector3().lerpVectors(worldA, worldB, t);
      p.z -= 4 * sagM * t * (1 - t);
      pts.push(p);
      bounds.expandByPoint(p);
    }

    const isSpanSelected = span.id === selectedSpanId;
    const curve = new THREE.CatmullRomCurve3(pts);
    const radius = isSpanSelected ? 0.14 : 0.055;
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, segs, radius, 6, false),
      new THREE.MeshStandardMaterial({
        color: isSpanSelected ? 0x0ea5e9 : spanClassColor(span),
        emissive: isSpanSelected ? 0x38bdf8 : 0x000000,
        emissiveIntensity: isSpanSelected ? 0.55 : 0,
        roughness: 0.5,
      }),
    );

    const spanLabel = `${pA.label} → ${pB.label} (${span.size || span.conductorType})`;
    tagPick(tube, { kind: "span", spanId: span.id, label: spanLabel }, pickables);
    group.add(tube);
  }

  let center = new THREE.Vector3(0, 0, 5);
  let fitDistance = 64;
  let spanExtentM = 120;
  if (!bounds.isEmpty()) {
    center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const radius = Math.max(6, size.length() * 0.5);
    fitDistance = Math.max(24, Math.min(900, radius * 2.15));
    spanExtentM = Math.max(200, Math.max(size.x, size.y) * 3.5);
  }
  if (!Number.isFinite(minGroundZ)) minGroundZ = 0;

  const dispose = () => {
    for (const t of textures) t.dispose();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Sprite) {
        if ("geometry" in obj && obj.geometry) obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) {
          if (mat instanceof THREE.SpriteMaterial && mat.map) mat.map.dispose();
          mat.dispose();
        }
      }
    });
  };

  return {
    group,
    pickables,
    center,
    fitDistance,
    minGroundZ,
    spanExtentM,
    poleFocusMap,
    poleCount: poles.length,
    spanCount: spans.length,
    deviceCount,
    dispose,
  };
}