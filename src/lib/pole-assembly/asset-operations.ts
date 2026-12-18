import {
  aboveGroundHeight,
  type Attachment,
  type PoleMediaAsset,
  type PoleState,
  type Span,
} from "@/components/pole-designer/types";
import type { HangingCable } from "@/lib/pole-design/hanging-cable";
import { crossarmSlotCount } from "./mount-geometry";

export type IdGenerator = () => string;

export interface SpatialOffset {
  dx_ft?: number;
  dz_ft?: number;
  dLat?: number;
  dLng?: number;
}

export interface ClonePolesResult {
  poles: PoleState[];
  spans: Span[];
  poleIdMap: Record<string, string>;
  attachmentIdMap: Record<string, string>;
  assetIdMap: Record<string, string>;
  omittedBoundarySpans: number;
  warnings: string[];
}

export interface EquipmentTransferResult {
  sourcePole: PoleState;
  targetPole: PoleState;
  sourceSpans: Span[];
  movedAttachmentIds: string[];
  createdAttachmentIds: string[];
  transferredAssetCount: number;
  detachedSpanCount: number;
  warnings: string[];
}

export function createUniqueId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function uniqueLabel(base: string, existingLabels: Iterable<string>, suffix = "Copy"): string {
  const used = new Set(Array.from(existingLabels, (l) => l.trim().toLowerCase()));
  const clean = base.trim() || "Pole";
  const stripped = clean.replace(/\s*\(Copy(?:\s+\d+)?\)$/i, "").trim() || clean;
  const first = suffix ? `${stripped} (${suffix})` : stripped;
  if (!used.has(first.toLowerCase())) return first;
  for (let i = 2; i < 10_000; i++) {
    const candidate = suffix ? `${stripped} (${suffix} ${i})` : `${stripped} ${i}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `${stripped} (${Date.now().toString(36)})`;
}

export function remapEndpointRef(ref: string, attMap: Record<string, string>): string {
  const parts = ref.split(":");
  if (parts.length < 2) return ref;
  const [prefix, rawId, ...rest] = parts;
  if (!rawId) return ref;
  const mapped = attMap[rawId];
  if (!mapped) return ref;
  return [prefix, mapped, ...rest].join(":");
}

function validEndpointRefs(pole: PoleState): Set<string> {
  const refs = new Set<string>();
  for (const a of pole.attachments) {
    if (a.kind === "insulator") refs.add(`ins:${a.id}`);
    else if (a.kind === "transformer") refs.add(`xfmr:${a.id}`);
    else if (a.kind === "bolt") refs.add(`bolt:${a.id}`);
    else if (a.kind === "ringbolt") refs.add(`ring:${a.id}`);
    else if (a.kind === "crossarm") {
      const slots = Math.max(1, crossarmSlotCount(a));
      for (let i = 0; i < slots; i++) refs.add(`arm:${a.id}:${i}`);
    }
  }
  return refs;
}

function translateAttachment(a: Attachment, offset: SpatialOffset): Attachment {
  const props = { ...a.props };
  if (a.kind === "guy") {
    if (typeof props.anchorX_ft === "number" && Number.isFinite(props.anchorX_ft) && offset.dx_ft) {
      props.anchorX_ft = Number((props.anchorX_ft + offset.dx_ft).toFixed(3));
    }
    if (typeof props.anchorZ_ft === "number" && Number.isFinite(props.anchorZ_ft) && offset.dz_ft) {
      props.anchorZ_ft = Number((props.anchorZ_ft + offset.dz_ft).toFixed(3));
    }
  }
  return { ...a, props };
}

/**
 * Deep-clone one or more poles together with all attachments, crossarm->insulator links,
 * hanging cables, calibration stick, Street View metadata, associated images/documents,
 * and all spans connecting poles inside the selected bundle.
 */
export function clonePolesBundle(
  sourcePoles: PoleState[],
  sourceSpans: Span[],
  selectedIds: string[],
  opts?: {
    existingLabels?: string[];
    offset?: SpatialOffset;
    labelSuffix?: string;
    nextId?: IdGenerator;
  },
): ClonePolesResult {
  const genId = opts?.nextId ?? createUniqueId;
  const offset = opts?.offset ?? { dx_ft: 25, dz_ft: 0 };
  if ((offset.dx_ft !== undefined && !Number.isFinite(offset.dx_ft)) ||
      (offset.dz_ft !== undefined && !Number.isFinite(offset.dz_ft)) ||
      (offset.dLat !== undefined && !Number.isFinite(offset.dLat)) ||
      (offset.dLng !== undefined && !Number.isFinite(offset.dLng))) {
    throw new Error("Invalid spatial offset: coordinates must be finite numbers.");
  }
  const selectedSet = new Set(selectedIds);
  const chosen = sourcePoles.filter((p) => selectedSet.has(p.id));
  if (!chosen.length) throw new Error("Select at least one pole to copy or duplicate.");

  const usedLabels = new Set(opts?.existingLabels ?? sourcePoles.map((p) => p.label));
  const poleIdMap: Record<string, string> = {};
  const attachmentIdMap: Record<string, string> = {};
  const assetIdMap: Record<string, string> = {};
  const warnings: string[] = [];

  const clonedPoles: PoleState[] = chosen.map((pole) => {
    const newPoleId = genId();
    poleIdMap[pole.id] = newPoleId;
    const label = uniqueLabel(pole.label, usedLabels, opts?.labelSuffix ?? "Copy");
    usedLabels.add(label);

    // Pass 1: allocate fresh attachment IDs before remapping parent-child crossarmId links.
    const localAttMap: Record<string, string> = {};
    for (const a of pole.attachments) {
      const newAttId = genId();
      localAttMap[a.id] = newAttId;
      attachmentIdMap[a.id] = newAttId;
    }
    const attachments: Attachment[] = pole.attachments.map((raw) => {
      const a = translateAttachment(raw, offset);
      const props = { ...a.props };
      if (a.kind === "insulator" && typeof props.crossarmId === "string" && props.crossarmId) {
        if (localAttMap[props.crossarmId]) {
          props.crossarmId = localAttMap[props.crossarmId]!;
        } else {
          props.crossarmId = "";
          props.mount = "pole-side";
          warnings.push(`${label}: detached insulator "${a.name}" from missing crossarm.`);
        }
      }
      return { ...a, id: localAttMap[a.id]!, props };
    });

    const validRefs = validEndpointRefs({ ...pole, id: newPoleId, attachments });
    const hangingCables: HangingCable[] | undefined = pole.hangingCables?.map((c) => {
      const nextRef = c.mountRef ? remapEndpointRef(c.mountRef, localAttMap) : undefined;
      if (nextRef && !validRefs.has(nextRef)) {
        warnings.push(`${label}: hanging cable "${c.label}" mount was reset to pole face.`);
        const { mountRef: _drop, ...rest } = c;
        return { ...rest, id: genId() };
      }
      return { ...c, id: genId(), ...(nextRef ? { mountRef: nextRef } : {}) };
    });

    const assets: PoleMediaAsset[] | undefined = pole.assets?.map((asset) => {
      const newAssetId = genId();
      assetIdMap[asset.id] = newAssetId;
      const mappedAtt = asset.attachmentId ? localAttMap[asset.attachmentId] : undefined;
      if (asset.attachmentId && !mappedAtt) {
        warnings.push(`${label}: asset "${asset.name}" was reassigned to pole level.`);
      }
      const nextAsset: PoleMediaAsset = { ...asset, id: newAssetId };
      if (mappedAtt) nextAsset.attachmentId = mappedAtt;
      else delete nextAsset.attachmentId;
      return nextAsset;
    });

    const cloned: PoleState = {
      ...pole,
      id: newPoleId,
      label,
      layoutX_ft: Number((pole.layoutX_ft + (offset.dx_ft ?? 0)).toFixed(3)),
      layoutZ_ft: Number(((pole.layoutZ_ft ?? 0) + (offset.dz_ft ?? 0)).toFixed(3)),
      ...(pole.gpsLat !== undefined && offset.dLat ? { gpsLat: Number((pole.gpsLat + offset.dLat).toFixed(7)) } : {}),
      ...(pole.gpsLng !== undefined && offset.dLng ? { gpsLng: Number((pole.gpsLng + offset.dLng).toFixed(7)) } : {}),
      ...(pole.attributes ? { attributes: { ...pole.attributes } } : {}),
      ...(pole.calibrationStick ? { calibrationStick: { ...pole.calibrationStick } } : {}),
      ...(pole.streetViewCapture ? { streetViewCapture: { ...pole.streetViewCapture } } : {}),
      attachments,
      ...(hangingCables ? { hangingCables } : {}),
      ...(assets ? { assets } : {}),
    };
    return cloned;
  });

  let omittedBoundarySpans = 0;
  const clonedSpans: Span[] = [];
  for (const s of sourceSpans) {
    const fromIn = selectedSet.has(s.fromPoleId);
    const toIn = selectedSet.has(s.toPoleId);
    if (fromIn && toIn) {
      const newFromId = poleIdMap[s.fromPoleId]!;
      const newToId = poleIdMap[s.toPoleId]!;
      clonedSpans.push({
        ...s,
        id: genId(),
        fromPoleId: newFromId,
        toPoleId: newToId,
        fromRef: remapEndpointRef(s.fromRef, attachmentIdMap),
        toRef: remapEndpointRef(s.toRef, attachmentIdMap),
      });
    } else if (fromIn || toIn) {
      omittedBoundarySpans++;
    }
  }

  return { poles: clonedPoles, spans: clonedSpans, poleIdMap, attachmentIdMap, assetIdMap, omittedBoundarySpans, warnings };
}

/** Move one or more poles within the same project by a spatial offset, keeping all spans & guy anchors aligned. */
export function movePolesByOffset(
  poles: PoleState[],
  spans: Span[],
  selectedIds: string[],
  offset: SpatialOffset,
): { poles: PoleState[]; spans: Span[] } {
  const dx = offset.dx_ft ?? 0;
  const dz = offset.dz_ft ?? 0;
  const dLat = offset.dLat ?? 0;
  const dLng = offset.dLng ?? 0;
  if (![dx, dz, dLat, dLng].every(Number.isFinite)) {
    throw new Error("Invalid move offset: values must be finite numbers.");
  }
  const set = new Set(selectedIds);
  if (!poles.some((p) => set.has(p.id))) throw new Error("Select at least one pole to move.");

  const nextPoles = poles.map((p) => {
    if (!set.has(p.id)) return p;
    return {
      ...p,
      layoutX_ft: Number((p.layoutX_ft + dx).toFixed(3)),
      layoutZ_ft: Number(((p.layoutZ_ft ?? 0) + dz).toFixed(3)),
      ...(p.gpsLat !== undefined && dLat ? { gpsLat: Number((p.gpsLat + dLat).toFixed(7)) } : {}),
      ...(p.gpsLng !== undefined && dLng ? { gpsLng: Number((p.gpsLng + dLng).toFixed(7)) } : {}),
      attachments: p.attachments.map((a) => translateAttachment(a, { dx_ft: dx, dz_ft: dz })),
    };
  });

  const poleMap = new Map(nextPoles.map((p) => [p.id, p]));
  const nextSpans = spans.map((s) => {
    if (!set.has(s.fromPoleId) && !set.has(s.toPoleId)) return s;
    const a = poleMap.get(s.fromPoleId);
    const b = poleMap.get(s.toPoleId);
    if (!a || !b) return s;
    const dist = Math.hypot(b.layoutX_ft - a.layoutX_ft, (b.layoutZ_ft ?? 0) - (a.layoutZ_ft ?? 0));
    return dist > 0.1 ? { ...s, span_ft: Number(dist.toFixed(1)) } : s;
  });

  return { poles: nextPoles, spans: nextSpans };
}

/** Remove moved poles from a source design and prune any spans referencing them so zero orphans remain. */
export function extractPolesFromDesign(
  poles: PoleState[],
  spans: Span[],
  movedIds: string[],
): { poles: PoleState[]; spans: Span[]; removedBoundarySpans: number } {
  const moved = new Set(movedIds);
  const remainingPoles = poles.filter((p) => !moved.has(p.id));
  let removedBoundarySpans = 0;
  const remainingSpans = spans.filter((s) => {
    const fromOut = moved.has(s.fromPoleId);
    const toOut = moved.has(s.toPoleId);
    if (fromOut !== toOut) removedBoundarySpans++;
    return !fromOut && !toOut;
  });
  return { poles: remainingPoles, spans: remainingSpans, removedBoundarySpans };
}

/**
 * Copy, Duplicate, Clone, or Move one or more attachments (and their child insulators,
 * mounted hanging cables, and equipment-linked images/documents) on the same pole or to another pole.
 */
export function transferAttachments(
  sourcePole: PoleState,
  targetPole: PoleState,
  sourceSpans: Span[],
  attachmentIds: string[],
  opts: {
    mode: "copy" | "move";
    heightOffset_ft?: number;
    nextId?: IdGenerator;
  },
): EquipmentTransferResult {
  const genId = opts.nextId ?? createUniqueId;
  const heightDelta = opts.heightOffset_ft ?? 0;
  if (!Number.isFinite(heightDelta)) throw new Error("Height offset must be a finite number.");

  // Expand selection to include child insulators of any selected crossarm so assemblies stay intact.
  const expandedIds = new Set(attachmentIds);
  for (const a of sourcePole.attachments) {
    if (a.kind === "insulator" && typeof a.props.crossarmId === "string" && expandedIds.has(a.props.crossarmId)) {
      expandedIds.add(a.id);
    }
  }
  const picked = sourcePole.attachments.filter((a) => expandedIds.has(a.id));
  if (!picked.length) throw new Error("Select at least one equipment item or attachment.");

  const samePole = sourcePole.id === targetPole.id;
  if (samePole && opts.mode === "move") {
    throw new Error("Choose a different destination pole to move equipment.");
  }

  const maxDepth = Math.max(0, aboveGroundHeight(targetPole) - 0.5);
  const warnings: string[] = [];
  const idMap: Record<string, string> = {};
  for (const a of picked) idMap[a.id] = genId();

  const targetArmIds = new Set(targetPole.attachments.filter((a) => a.kind === "crossarm").map((a) => a.id));
  const createdAttachments: Attachment[] = picked.map((a) => {
    const nextHeight = Number(Math.max(0, Math.min(maxDepth, a.heightFromTop + heightDelta)).toFixed(2));
    if (nextHeight !== Number((a.heightFromTop + heightDelta).toFixed(2))) {
      warnings.push(`${a.name}: height clamped to ${nextHeight} ft to fit ${targetPole.label}.`);
    }
    const props = { ...a.props };
    if (a.kind === "insulator" && typeof props.crossarmId === "string" && props.crossarmId) {
      if (idMap[props.crossarmId]) {
        props.crossarmId = idMap[props.crossarmId]!;
      } else if (!samePole || !targetArmIds.has(props.crossarmId)) {
        props.crossarmId = "";
        props.mount = "pole-side";
        warnings.push(`${a.name}: mounted to pole face on ${targetPole.label} (parent crossarm not included).`);
      }
    }
    if (a.kind === "guy") {
      delete props.anchorX_ft;
      delete props.anchorZ_ft;
    }
    return { ...a, id: idMap[a.id]!, heightFromTop: nextHeight, props };
  });

  // Transfer hanging cables attached to any of the picked hardware items.
  const matchedHanging = (sourcePole.hangingCables ?? []).filter((c) => {
    if (!c.mountRef) return false;
    const [, refId] = c.mountRef.split(":");
    return Boolean(refId && expandedIds.has(refId));
  });
  const clonedHanging: HangingCable[] = matchedHanging.map((c) => ({
    ...c,
    id: genId(),
    ...(c.mountRef ? { mountRef: remapEndpointRef(c.mountRef, idMap) } : {}),
  }));

  // Transfer associated images/documents linked to these attachments.
  const matchedAssets = (sourcePole.assets ?? []).filter((asset) => asset.attachmentId && expandedIds.has(asset.attachmentId));
  const clonedAssets: PoleMediaAsset[] = matchedAssets.map((asset) => ({
    ...asset,
    id: genId(),
    attachmentId: idMap[asset.attachmentId!]!,
  }));

  const nextTargetPole: PoleState = {
    ...targetPole,
    attachments: [...targetPole.attachments, ...createdAttachments],
    ...(clonedHanging.length ? { hangingCables: [...(targetPole.hangingCables ?? []), ...clonedHanging] } : {}),
    ...(clonedAssets.length ? { assets: [...(targetPole.assets ?? []), ...clonedAssets] } : {}),
  };

  if (opts.mode === "copy") {
    return {
      sourcePole: samePole ? nextTargetPole : sourcePole,
      targetPole: nextTargetPole,
      sourceSpans,
      movedAttachmentIds: [],
      createdAttachmentIds: createdAttachments.map((a) => a.id),
      transferredAssetCount: clonedAssets.length,
      detachedSpanCount: 0,
      warnings,
    };
  }

  // Move mode: remove picked attachments, their hanging cables, their linked assets, and any spans referencing them.
  const removedRefs = new Set<string>();
  for (const a of picked) {
    if (a.kind === "insulator") removedRefs.add(`ins:${a.id}`);
    else if (a.kind === "transformer") removedRefs.add(`xfmr:${a.id}`);
    else if (a.kind === "bolt") removedRefs.add(`bolt:${a.id}`);
    else if (a.kind === "ringbolt") removedRefs.add(`ring:${a.id}`);
    else if (a.kind === "crossarm") {
      const slots = Math.max(1, crossarmSlotCount(a));
      for (let i = 0; i < slots; i++) removedRefs.add(`arm:${a.id}:${i}`);
    }
  }
  let detachedSpanCount = 0;
  const nextSourceSpans = sourceSpans.filter((s) => {
    const hit = (s.fromPoleId === sourcePole.id && removedRefs.has(s.fromRef)) ||
                (s.toPoleId === sourcePole.id && removedRefs.has(s.toRef));
    if (hit) detachedSpanCount++;
    return !hit;
  });
  const matchedHangingIds = new Set(matchedHanging.map((c) => c.id));
  const matchedAssetIds = new Set(matchedAssets.map((a) => a.id));
  const nextSourcePole: PoleState = {
    ...sourcePole,
    attachments: sourcePole.attachments.filter((a) => !expandedIds.has(a.id)),
    ...(sourcePole.hangingCables ? { hangingCables: sourcePole.hangingCables.filter((c) => !matchedHangingIds.has(c.id)) } : {}),
    ...(sourcePole.assets ? { assets: sourcePole.assets.filter((a) => !matchedAssetIds.has(a.id)) } : {}),
  };

  return {
    sourcePole: nextSourcePole,
    targetPole: nextTargetPole,
    sourceSpans: nextSourceSpans,
    movedAttachmentIds: Array.from(expandedIds),
    createdAttachmentIds: createdAttachments.map((a) => a.id),
    transferredAssetCount: clonedAssets.length,
    detachedSpanCount,
    warnings,
  };
}

/** Verify unique IDs and zero broken or orphaned parent-child / span / asset references. */
export function validateAssetIntegrity(poles: PoleState[], spans: Span[]): string[] {
  const errors: string[] = [];
  const poleIds = new Set<string>();
  const poleRefMap = new Map<string, Set<string>>();

  for (const p of poles) {
    if (!p.id) errors.push("Pole is missing an ID.");
    else if (poleIds.has(p.id)) errors.push(`Duplicate pole ID detected: ${p.id}.`);
    poleIds.add(p.id);

    if (!Number.isFinite(p.height_ft) || p.height_ft <= 0) errors.push(`${p.label}: invalid pole height.`);
    if (!Number.isFinite(p.groundEmbed_ft) || p.groundEmbed_ft < 0 || p.groundEmbed_ft >= p.height_ft) {
      errors.push(`${p.label}: invalid embedment depth.`);
    }

    const attIds = new Set<string>();
    const armIds = new Set<string>();
    for (const a of p.attachments) {
      if (!a.id) errors.push(`${p.label}: attachment "${a.name}" is missing an ID.`);
      else if (attIds.has(a.id)) errors.push(`${p.label}: duplicate attachment ID ${a.id}.`);
      attIds.add(a.id);
      if (a.kind === "crossarm") armIds.add(a.id);
    }
    for (const a of p.attachments) {
      if (a.kind === "insulator" && typeof a.props.crossarmId === "string" && a.props.crossarmId && !armIds.has(a.props.crossarmId)) {
        errors.push(`${p.label}: insulator "${a.name}" references missing crossarm ${a.props.crossarmId}.`);
      }
    }
    const refs = validEndpointRefs(p);
    poleRefMap.set(p.id, refs);

    const hcIds = new Set<string>();
    for (const c of p.hangingCables ?? []) {
      if (hcIds.has(c.id)) errors.push(`${p.label}: duplicate hanging cable ID ${c.id}.`);
      hcIds.add(c.id);
      if (c.mountRef && !refs.has(c.mountRef)) {
        errors.push(`${p.label}: hanging cable "${c.label}" references missing mount ${c.mountRef}.`);
      }
    }
    const assetIds = new Set<string>();
    for (const asset of p.assets ?? []) {
      if (assetIds.has(asset.id)) errors.push(`${p.label}: duplicate asset ID ${asset.id}.`);
      assetIds.add(asset.id);
      if (asset.attachmentId && !attIds.has(asset.attachmentId)) {
        errors.push(`${p.label}: asset "${asset.name}" references missing attachment ${asset.attachmentId}.`);
      }
    }
  }

  const spanIds = new Set<string>();
  for (const s of spans) {
    if (spanIds.has(s.id)) errors.push(`Duplicate span ID detected: ${s.id}.`);
    spanIds.add(s.id);
    if (!poleIds.has(s.fromPoleId)) errors.push(`Span ${s.id} references missing source pole ${s.fromPoleId}.`);
    if (!poleIds.has(s.toPoleId)) errors.push(`Span ${s.id} references missing target pole ${s.toPoleId}.`);
    const fromRefs = poleRefMap.get(s.fromPoleId);
    const toRefs = poleRefMap.get(s.toPoleId);
    if (fromRefs && s.fromRef && !fromRefs.has(s.fromRef)) errors.push(`Span ${s.id} references missing endpoint ${s.fromRef}.`);
    if (toRefs && s.toRef && !toRefs.has(s.toRef)) errors.push(`Span ${s.id} references missing endpoint ${s.toRef}.`);
  }

  return errors;
}