import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Copy, FolderInput, Loader2, Move, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useProjects } from "@/lib/projects";
import type { PoleState, Span } from "./types";
import { loadProjectDesign, transferEquipmentToProject, transferPolesToProject } from "@/lib/pole-assembly/project-transfer";
import { clonePolesBundle, movePolesByOffset, transferAttachments, validateAssetIntegrity } from "@/lib/pole-assembly/asset-operations";

export type TransferOperation = "copy" | "move" | "duplicate" | "clone";
export type TransferTarget =
  | { entity: "poles"; poleIds: string[]; initialOp: TransferOperation }
  | { entity: "equipment"; poleId: string; attachmentIds: string[]; initialOp: TransferOperation };

interface Props {
  target: TransferTarget | null;
  currentProjectId: string | null;
  poles: PoleState[];
  spans: Span[];
  onClose: () => void;
  onApplyLocal: (nextPoles: PoleState[], nextSpans: Span[], focusPoleId?: string, focusAttId?: string | null) => void;
}

export function AssetTransferDialog({ target, currentProjectId, poles, spans, onClose, onApplyLocal }: Props) {
  const { data: projects = [] } = useProjects();
  const [op, setOp] = useState<TransferOperation>("copy");
  const [scope, setScope] = useState<"same" | "project">("same");
  const [destProjectId, setDestProjectId] = useState("");
  const [destPoleId, setDestPoleId] = useState("");
  const [remotePoles, setRemotePoles] = useState<PoleState[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [dx, setDx] = useState("25");
  const [dz, setDz] = useState("0");
  const [dLat, setDLat] = useState("0");
  const [dLng, setDLng] = useState("0");
  const [heightDelta, setHeightDelta] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setOp(target.initialOp);
    setScope(target.initialOp === "duplicate" || target.initialOp === "clone" ? "same" : "same");
    setError(null);
    setDx(target.initialOp === "move" ? "20" : "25");
    setDz("0"); setDLat("0"); setDLng("0");
    setHeightDelta(target.entity === "equipment" && target.initialOp !== "move" ? "2" : "0");
    const otherProject = projects.find((p) => p.id !== currentProjectId)?.id ?? "";
    setDestProjectId(otherProject);
    if (target.entity === "equipment") {
      const otherPole = poles.find((p) => p.id !== target.poleId)?.id ?? target.poleId;
      setDestPoleId(target.initialOp === "move" ? otherPole : target.poleId);
    }
  }, [target, projects, currentProjectId, poles]);

  useEffect(() => {
    if (!target || target.entity !== "equipment" || scope !== "project" || !destProjectId) {
      setRemotePoles([]);
      return;
    }
    let cancelled = false;
    setLoadingRemote(true);
    loadProjectDesign(destProjectId)
      .then((res) => {
        if (cancelled) return;
        setRemotePoles(res.poles);
        setDestPoleId(res.poles[0]?.id ?? "");
      })
      .catch(() => { if (!cancelled) setRemotePoles([]); })
      .finally(() => { if (!cancelled) setLoadingRemote(false); });
    return () => { cancelled = true; };
  }, [target, scope, destProjectId]);

  const summary = useMemo(() => {
    if (!target) return null;
    if (target.entity === "poles") {
      const set = new Set(target.poleIds);
      const picked = poles.filter((p) => set.has(p.id));
      const attachments = picked.reduce((n, p) => n + p.attachments.length, 0);
      const assets = picked.reduce((n, p) => n + (p.assets?.length ?? 0), 0);
      const intraSpans = spans.filter((s) => set.has(s.fromPoleId) && set.has(s.toPoleId)).length;
      const boundarySpans = spans.filter((s) => set.has(s.fromPoleId) !== set.has(s.toPoleId)).length;
      return { title: `${picked.length} Pole${picked.length === 1 ? "" : "s"}`, attachments, assets, intraSpans, boundarySpans };
    }
    const pole = poles.find((p) => p.id === target.poleId);
    if (!pole) return null;
    const expanded = new Set(target.attachmentIds);
    for (const a of pole.attachments) {
      if (a.kind === "insulator" && typeof a.props.crossarmId === "string" && expanded.has(a.props.crossarmId)) expanded.add(a.id);
    }
    const assets = (pole.assets ?? []).filter((a) => a.attachmentId && expanded.has(a.attachmentId)).length;
    return { title: `${expanded.size} Equipment item${expanded.size === 1 ? "" : "s"}`, attachments: expanded.size, assets, intraSpans: 0, boundarySpans: 0 };
  }, [target, poles, spans]);

  if (!target || !summary) return null;
  const otherProjects = projects.filter((p) => p.id !== currentProjectId);
  const canCrossProject = op === "copy" || op === "move";

  async function handleConfirm() {
    if (!target) return;
    setError(null);
    setBusy(true);
    try {
      if (target.entity === "poles") {
        const offset = { dx_ft: Number(dx), dz_ft: Number(dz), dLat: Number(dLat), dLng: Number(dLng) };
        if (scope === "project" && canCrossProject) {
          const res = await transferPolesToProject({
            sourceProjectId: currentProjectId,
            targetProjectId: destProjectId,
            sourcePoles: poles,
            sourceSpans: spans,
            selectedPoleIds: target.poleIds,
            mode: op === "move" ? "move" : "copy",
            offset,
          });
          if (op === "move" && res.remainingSourcePoles && res.remainingSourceSpans) {
            onApplyLocal(res.remainingSourcePoles, res.remainingSourceSpans, res.remainingSourcePoles[0]?.id);
          }
          const projectName = projects.find((p) => p.id === destProjectId)?.name ?? "target project";
          toast.success(`${op === "move" ? "Moved" : "Copied"} ${res.poleCount} pole(s), ${res.attachmentCount} attachment(s), and ${res.assetCount} asset(s) to ${projectName}.`);
          if (res.warnings.length) toast.warning(res.warnings[0]);
          onClose();
          return;
        }
        if (op === "move") {
          const moved = movePolesByOffset(poles, spans, target.poleIds, offset);
          const errs = validateAssetIntegrity(moved.poles, moved.spans);
          if (errs.length) throw new Error(errs[0]);
          onApplyLocal(moved.poles, moved.spans, target.poleIds[0]);
          toast.success(`Moved ${target.poleIds.length} pole(s) by ΔX ${offset.dx_ft} ft, ΔZ ${offset.dz_ft} ft.`);
          onClose();
          return;
        }
        const cloned = clonePolesBundle(poles, spans, target.poleIds, {
          offset,
          labelSuffix: op === "clone" ? "Clone" : "Copy",
        });
        const nextPoles = [...poles, ...cloned.poles];
        const nextSpans = [...spans, ...cloned.spans];
        const errs = validateAssetIntegrity(nextPoles, nextSpans);
        if (errs.length) throw new Error(errs[0]);
        onApplyLocal(nextPoles, nextSpans, cloned.poles[0]?.id);
        toast.success(`${op === "clone" ? "Cloned" : "Duplicated"} ${cloned.poles.length} pole(s) with ${cloned.spans.length} span(s).`);
        onClose();
        return;
      }

      // Equipment transfer
      const sourcePole = poles.find((p) => p.id === target.poleId);
      if (!sourcePole) throw new Error("Source pole not found.");
      const hDelta = Number(heightDelta);
      if (scope === "project" && canCrossProject) {
        const res = await transferEquipmentToProject({
          targetProjectId: destProjectId,
          targetPoleId: destPoleId,
          sourcePole,
          sourceSpans: spans,
          attachmentIds: target.attachmentIds,
          mode: op === "move" ? "move" : "copy",
          heightOffset_ft: hDelta,
        });
        if (op === "move" && res.updatedSourcePole && res.remainingSourceSpans) {
          onApplyLocal(poles.map((p) => (p.id === sourcePole.id ? res.updatedSourcePole! : p)), res.remainingSourceSpans, sourcePole.id, null);
        }
        toast.success(`${op === "move" ? "Moved" : "Copied"} ${res.attachmentCount} equipment item(s) and ${res.assetCount} file(s) to target project.`);
        onClose();
        return;
      }

      const destPole = poles.find((p) => p.id === destPoleId);
      if (!destPole) throw new Error("Select a destination pole.");
      const res = transferAttachments(sourcePole, destPole, spans, target.attachmentIds, {
        mode: op === "move" ? "move" : "copy",
        heightOffset_ft: hDelta,
      });
      const nextPoles = poles.map((p) => (p.id === sourcePole.id ? res.sourcePole : p.id === destPole.id ? res.targetPole : p));
      const errs = validateAssetIntegrity(nextPoles, res.sourceSpans);
      if (errs.length) throw new Error(errs[0]);
      onApplyLocal(nextPoles, res.sourceSpans, destPole.id, res.createdAttachmentIds[0] ?? null);
      toast.success(`${op === "move" ? "Moved" : "Copied"} ${res.createdAttachmentIds.length} equipment item(s) to ${destPole.label}.`);
      if (res.warnings.length) toast.warning(res.warnings[0]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setBusy(false);
    }
  }

  const inputCx = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";
  return (
    <div role="dialog" aria-modal="true" aria-label="Copy, Move, Duplicate, or Clone" className="fixed inset-0 z-50 grid place-items-center bg-background/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface shadow-elevation-3 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {op === "move" ? <Move className="w-4 h-4 text-primary" /> : <Copy className="w-4 h-4 text-primary" />}
            <h2 className="text-sm font-semibold">Transfer {summary.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
        </div>

        <div className="grid grid-cols-4 gap-1">
          {(["copy", "move", "duplicate", "clone"] as TransferOperation[]).map((m) => (
            <button key={m} type="button" onClick={() => { setOp(m); if (m === "duplicate" || m === "clone") setScope("same"); }}
              className={`rounded-md border px-2 py-1.5 text-xs font-medium capitalize ${op === m ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent"}`}>
              {m}
            </button>
          ))}
        </div>

        {canCrossProject && (
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" onClick={() => setScope("same")} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${scope === "same" ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent"}`}>
              This Project / Location
            </button>
            <button type="button" onClick={() => setScope("project")} className={`inline-flex items-center justify-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium ${scope === "project" ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent"}`}>
              <FolderInput className="w-3.5 h-3.5" /> Another Project
            </button>
          </div>
        )}

        {scope === "project" && canCrossProject && (
          <div className="space-y-2">
            <label className="block text-xs font-medium">Destination Project
              <select value={destProjectId} onChange={(e) => setDestProjectId(e.target.value)} className={`mt-1 ${inputCx}`}>
                <option value="">— Select project —</option>
                {otherProjects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ""}</option>)}
              </select>
            </label>
            {otherProjects.length === 0 && <p className="text-[11px] text-warning">Create another project in Projects to copy or move across projects.</p>}
            {target.entity === "equipment" && (
              <label className="block text-xs font-medium">Destination Pole
                <select value={destPoleId} onChange={(e) => setDestPoleId(e.target.value)} disabled={loadingRemote || !remotePoles.length} className={`mt-1 ${inputCx}`}>
                  {loadingRemote ? <option>Loading poles…</option> : remotePoles.length ? remotePoles.map((p) => <option key={p.id} value={p.id}>{p.label} ({p.height_ft}ft {p.type})</option>) : <option value="">No poles in selected project</option>}
                </select>
              </label>
            )}
          </div>
        )}

        {scope === "same" && target.entity === "equipment" && (
          <label className="block text-xs font-medium">Destination Pole
            <select value={destPoleId} onChange={(e) => setDestPoleId(e.target.value)} className={`mt-1 ${inputCx}`}>
              {poles.filter((p) => op !== "move" || p.id !== target.poleId).map((p) => (
                <option key={p.id} value={p.id}>{p.label}{p.id === target.poleId ? " (current)" : ""}</option>
              ))}
            </select>
          </label>
        )}

        {target.entity === "poles" ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs">Offset X (ft)<input type="number" step="1" value={dx} onChange={(e) => setDx(e.target.value)} className={`mt-1 ${inputCx}`} /></label>
            <label className="text-xs">Offset Z (ft)<input type="number" step="1" value={dz} onChange={(e) => setDz(e.target.value)} className={`mt-1 ${inputCx}`} /></label>
            <label className="text-xs">Offset Latitude<input type="number" step="0.0001" value={dLat} onChange={(e) => setDLat(e.target.value)} className={`mt-1 ${inputCx}`} /></label>
            <label className="text-xs">Offset Longitude<input type="number" step="0.0001" value={dLng} onChange={(e) => setDLng(e.target.value)} className={`mt-1 ${inputCx}`} /></label>
          </div>
        ) : (
          <label className="block text-xs">Height offset below pole top (ft)
            <input type="number" step="0.5" value={heightDelta} onChange={(e) => setHeightDelta(e.target.value)} className={`mt-1 ${inputCx}`} />
          </label>
        )}

        <div className="rounded-md border border-border bg-muted/30 p-2.5 text-[11px] space-y-1">
          <div className="font-semibold">Included in transfer (relationships preserved)</div>
          <div className="text-muted-foreground">
            {summary.title} · {summary.attachments} attachment(s) · {summary.intraSpans} span(s) · {summary.assets} image/document file(s)
          </div>
          {summary.boundarySpans > 0 && (op === "move" && scope === "project" ? (
            <div className="flex items-start gap-1.5 text-warning pt-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{summary.boundarySpans} span(s) connected to unselected poles will be cleanly detached in the source project to prevent orphaned links.</span>
            </div>
          ) : (op !== "move" && (
            <div className="text-muted-foreground pt-0.5">
              {summary.boundarySpans} cross-boundary span(s) to unselected poles will not be duplicated.
            </div>
          )))}
        </div>

        {error && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">{error}</div>}

        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button size="sm" onClick={() => void handleConfirm()} disabled={busy || (scope === "project" && (!destProjectId || (target.entity === "equipment" && !destPoleId)))}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Confirm {op}
          </Button>
        </div>
      </div>
    </div>
  );
}