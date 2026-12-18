import { supabase } from "@/integrations/supabase/client";
import { readLocalDesign, writeLocalDesign } from "@/lib/design-persistence";
import type { HubDesign } from "@/lib/project-hub";
import type { PoleState, Span } from "@/components/pole-designer/types";
import {
  clonePolesBundle,
  createUniqueId,
  extractPolesFromDesign,
  transferAttachments,
  uniqueLabel,
  validateAssetIntegrity,
  type SpatialOffset,
} from "./asset-operations";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProjectDesignRecord {
  design: HubDesign;
  poles: PoleState[];
  spans: Span[];
}

export interface CrossProjectTransferSummary {
  poleCount: number;
  attachmentCount: number;
  spanCount: number;
  assetCount: number;
  removedBoundarySpans: number;
  dbSyncedPoles: number;
  warnings: string[];
  remainingSourcePoles?: PoleState[];
  remainingSourceSpans?: Span[];
  updatedSourcePole?: PoleState;
}

export async function loadProjectDesign(projectId: string): Promise<ProjectDesignRecord> {
  const local = readLocalDesign(projectId) as HubDesign | null;
  const { data, error } = await supabase
    .from("project_designs")
    .select("data, updated_at")
    .eq("project_id", projectId)
    .maybeSingle();

  const remote = (!error && data?.data ? (data.data as unknown as HubDesign) : null);
  const localTs = local?.savedAt ?? 0;
  const remoteTs = data?.updated_at ? Date.parse(data.updated_at) : 0;
  const chosen: HubDesign = (localTs > remoteTs ? local ?? remote : remote ?? local) ?? {
    poles: [],
    spans: [],
    planFeatures: [],
  };
  return {
    design: chosen,
    poles: Array.isArray(chosen.poles) ? (chosen.poles as PoleState[]) : [],
    spans: Array.isArray(chosen.spans) ? (chosen.spans as Span[]) : [],
  };
}

async function saveProjectDesign(projectId: string, design: HubDesign): Promise<void> {
  const payload: HubDesign = { ...design, savedAt: Date.now() };
  const serialized = JSON.stringify(payload);
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("project_designs")
    .upsert(
      {
        project_id: projectId,
        data: JSON.parse(serialized),
        saved_by: auth.user?.id ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "project_id" },
    );
  if (error) throw new Error(`Could not save destination project: ${error.message}`);
  writeLocalDesign(projectId, serialized);
}

/** Sync relational DB rows (poles, pole_photos + storage, equipment_tags, measurements, reports, gps_records) if present. */
async function syncRelationalPoleRecords(
  sourceProjectId: string | null,
  targetProjectId: string,
  poleIdMap: Record<string, string>,
  mode: "copy" | "move",
  warnings: string[],
): Promise<number> {
  if (!sourceProjectId || !UUID_RE.test(sourceProjectId) || !UUID_RE.test(targetProjectId)) return 0;
  const candidateIds = Object.keys(poleIdMap).filter((id) => UUID_RE.test(id));
  if (!candidateIds.length) return 0;

  const { data: dbPoles, error: polesErr } = await supabase
    .from("poles")
    .select("*")
    .eq("project_id", sourceProjectId)
    .in("id", candidateIds);
  if (polesErr || !dbPoles?.length) return 0;

  const { data: existingTargetPoles } = await supabase
    .from("poles")
    .select("pole_number")
    .eq("project_id", targetProjectId);
  const usedNumbers = new Set((existingTargetPoles ?? []).map((r) => r.pole_number));
  let synced = 0;

  for (const row of dbPoles) {
    const nextNumber = usedNumbers.has(row.pole_number)
      ? uniqueLabel(row.pole_number, usedNumbers, mode === "copy" ? "Copy" : "Moved")
      : row.pole_number;
    usedNumbers.add(nextNumber);

    if (mode === "move") {
      const { error: movePoleErr } = await supabase
        .from("poles")
        .update({ project_id: targetProjectId, pole_number: nextNumber })
        .eq("id", row.id);
      if (movePoleErr) {
        warnings.push(`Relational pole ${row.pole_number} could not be moved: ${movePoleErr.message}`);
        continue;
      }
      await supabase.from("pole_photos").update({ project_id: targetProjectId }).eq("pole_id", row.id);
      // Reports table disallows UPDATE via RLS; clone report rows into destination project.
      const { data: repRows } = await supabase.from("reports").select("*").eq("pole_id", row.id);
      if (repRows?.length) {
        await supabase.from("reports").insert(
          repRows.map(({ id: _id, created_at: _c, ...rest }) => ({ ...rest, project_id: targetProjectId })),
        );
      }
      synced++;
      continue;
    }

    // Copy mode: insert new pole row with fresh UUID and clone linked photos, tags, measurements, gps_records, reports.
    const newDbPoleId = createUniqueId();
    const { id: _oldId, created_at: _c, updated_at: _u, ...poleRest } = row;
    const { error: insPoleErr } = await supabase
      .from("poles")
      .insert({ ...poleRest, id: newDbPoleId, project_id: targetProjectId, pole_number: nextNumber });
    if (insPoleErr) {
      warnings.push(`Relational pole ${row.pole_number} could not be copied: ${insPoleErr.message}`);
      continue;
    }

    const photoIdMap: Record<string, string> = {};
    const { data: photos } = await supabase.from("pole_photos").select("*").eq("pole_id", row.id);
    for (const ph of photos ?? []) {
      const newPhotoId = createUniqueId();
      let storagePath = ph.storage_path;
      const ext = ph.storage_path.split(".").pop() || "jpg";
      const copiedPath = `${targetProjectId}/${newDbPoleId}/${newPhotoId}.${ext}`;
      const { error: copyFileErr } = await supabase.storage.from("pole-photos").copy(ph.storage_path, copiedPath);
      if (!copyFileErr) storagePath = copiedPath;
      const { id: _pid, created_at: _pc, ...phRest } = ph;
      const { error: insPhErr } = await supabase.from("pole_photos").insert({
        ...phRest,
        id: newPhotoId,
        pole_id: newDbPoleId,
        project_id: targetProjectId,
        storage_path: storagePath,
      });
      if (!insPhErr) photoIdMap[ph.id] = newPhotoId;
    }

    const { data: tags } = await supabase.from("equipment_tags").select("*").eq("pole_id", row.id);
    if (tags?.length) {
      await supabase.from("equipment_tags").insert(
        tags.map(({ id: _tid, created_at: _tc, updated_at: _tu, photo_id, ...rest }) => ({
          ...rest,
          pole_id: newDbPoleId,
          photo_id: photo_id ? (photoIdMap[photo_id] ?? null) : null,
        })),
      );
    }

    const { data: meas } = await supabase.from("measurements").select("*").eq("pole_id", row.id);
    if (meas?.length) {
      await supabase.from("measurements").insert(
        meas.map(({ id: _mid, created_at: _mc, updated_at: _mu, photo_id, ...rest }) => ({
          ...rest,
          pole_id: newDbPoleId,
          photo_id: photo_id ? (photoIdMap[photo_id] ?? null) : null,
        })),
      );
    }

    const { data: reps } = await supabase.from("reports").select("*").eq("pole_id", row.id);
    if (reps?.length) {
      await supabase.from("reports").insert(
        reps.map(({ id: _rid, created_at: _rc, ...rest }) => ({
          ...rest,
          project_id: targetProjectId,
          pole_id: newDbPoleId,
        })),
      );
    }

    const { data: gps } = await supabase.from("gps_records").select("*").eq("pole_id", row.id);
    if (gps?.length) {
      await supabase.from("gps_records").insert(
        gps.map(({ id: _gid, ...rest }) => ({ ...rest, pole_id: newDbPoleId })),
      );
    }
    synced++;
  }
  return synced;
}

/** Copy or Move one or more poles (with attachments, spans, images, documents) to another project. */
export async function transferPolesToProject(params: {
  sourceProjectId: string | null;
  targetProjectId: string;
  sourcePoles: PoleState[];
  sourceSpans: Span[];
  selectedPoleIds: string[];
  mode: "copy" | "move";
  offset?: SpatialOffset;
}): Promise<CrossProjectTransferSummary> {
  const { sourceProjectId, targetProjectId, sourcePoles, sourceSpans, selectedPoleIds, mode, offset } = params;
  if (!targetProjectId) throw new Error("Choose a destination project.");
  if (mode === "move" && sourceProjectId === targetProjectId) {
    throw new Error("Choose a different project to move poles across projects.");
  }
  const target = await loadProjectDesign(targetProjectId);
  const cloned = clonePolesBundle(sourcePoles, sourceSpans, selectedPoleIds, {
    existingLabels: target.poles.map((p) => p.label),
    offset: offset ?? { dx_ft: 0, dz_ft: 0 },
    labelSuffix: mode === "copy" ? "Copy" : "",
  });

  const nextTargetPoles = [...target.poles, ...cloned.poles];
  const nextTargetSpans = [...target.spans, ...cloned.spans];
  const integrityErrors = validateAssetIntegrity(nextTargetPoles, nextTargetSpans);
  if (integrityErrors.length) {
    throw new Error(`Integrity check failed: ${integrityErrors[0]}`);
  }

  await saveProjectDesign(targetProjectId, {
    ...target.design,
    poles: nextTargetPoles,
    spans: nextTargetSpans,
  });

  const warnings = [...cloned.warnings];
  const dbSyncedPoles = await syncRelationalPoleRecords(sourceProjectId, targetProjectId, cloned.poleIdMap, mode, warnings);

  const attachmentCount = cloned.poles.reduce((acc, p) => acc + p.attachments.length, 0);
  const assetCount = cloned.poles.reduce((acc, p) => acc + (p.assets?.length ?? 0), 0);

  if (mode === "move") {
    const extracted = extractPolesFromDesign(sourcePoles, sourceSpans, selectedPoleIds);
    const sourceErrors = validateAssetIntegrity(extracted.poles, extracted.spans);
    if (sourceErrors.length) throw new Error(`Source cleanup validation failed: ${sourceErrors[0]}`);
    return {
      poleCount: cloned.poles.length,
      attachmentCount,
      spanCount: cloned.spans.length,
      assetCount,
      removedBoundarySpans: extracted.removedBoundarySpans,
      dbSyncedPoles,
      warnings,
      remainingSourcePoles: extracted.poles,
      remainingSourceSpans: extracted.spans,
    };
  }

  return {
    poleCount: cloned.poles.length,
    attachmentCount,
    spanCount: cloned.spans.length,
    assetCount,
    removedBoundarySpans: cloned.omittedBoundarySpans,
    dbSyncedPoles,
    warnings,
  };
}

/** Copy or Move equipment/attachments (plus child insulators, hanging cables, and linked images/docs) to a pole in another project. */
export async function transferEquipmentToProject(params: {
  targetProjectId: string;
  targetPoleId: string;
  sourcePole: PoleState;
  sourceSpans: Span[];
  attachmentIds: string[];
  mode: "copy" | "move";
  heightOffset_ft?: number;
}): Promise<CrossProjectTransferSummary> {
  const { targetProjectId, targetPoleId, sourcePole, sourceSpans, attachmentIds, mode, heightOffset_ft } = params;
  if (!targetProjectId || !targetPoleId) throw new Error("Choose both a destination project and a destination pole.");
  const target = await loadProjectDesign(targetProjectId);
  const destPole = target.poles.find((p) => p.id === targetPoleId);
  if (!destPole) throw new Error("Selected destination pole no longer exists in that project.");

  const result = transferAttachments(sourcePole, destPole, sourceSpans, attachmentIds, {
    mode,
    heightOffset_ft: heightOffset_ft ?? 0,
  });
  const nextTargetPoles = target.poles.map((p) => (p.id === destPole.id ? result.targetPole : p));
  const errors = validateAssetIntegrity(nextTargetPoles, target.spans);
  if (errors.length) throw new Error(`Integrity check failed: ${errors[0]}`);

  await saveProjectDesign(targetProjectId, {
    ...target.design,
    poles: nextTargetPoles,
    spans: target.spans,
  });

  return {
    poleCount: 1,
    attachmentCount: result.createdAttachmentIds.length,
    spanCount: 0,
    assetCount: result.transferredAssetCount,
    removedBoundarySpans: result.detachedSpanCount,
    dbSyncedPoles: 0,
    warnings: result.warnings,
    ...(mode === "move" ? { updatedSourcePole: result.sourcePole, remainingSourceSpans: result.sourceSpans } : {}),
  };
}