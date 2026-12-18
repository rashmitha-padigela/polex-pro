import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Link2, MapPin, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { assemblyChoices, catalogChoices } from "@/lib/corridor/catalog";
import { automaticEmbeddedLength } from "@/components/pole-designer/types";
import type { CorridorPole, CorridorPoleUnit, CorridorUnitCrossarm, CorridorUnitInsulator, CorridorUnitConductor, CorridorUnitDevice, CorridorUnitGuy } from "@/lib/corridor/engine";
import { formatLatLng, formatProjected, type CorridorProjection } from "@/lib/corridor/coords";
import type { CorridorSpanRecord } from "@/lib/corridor/spans";
import { changePoleUnit, classesForMaterial, speciesForMaterial, type CorridorPoleMaterial } from "@/lib/corridor/palette";

interface Props {
  pole: CorridorPole;
  spans: CorridorSpanRecord[];
  poles: CorridorPole[];
  proj: CorridorProjection;
  selectedEquipId: string | null;
  onSelectEquip: (id: string | null) => void;
  onUpdatePole: (id: string, patch: Partial<CorridorPole>) => void;
  onMoveByCoords: (id: string, lat: number, lng: number) => void;
  onOpenCrsDialog: () => void;
}

const inp = "mt-0.5 w-full rounded border border-border bg-background px-1.5 py-1 text-xs text-foreground";

export function PoleUnitTree({
  pole, spans, poles, proj, selectedEquipId, onSelectEquip, onUpdatePole, onMoveByCoords, onOpenCrsDialog,
}: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    pole: true, coords: true, crossarms: true, insulators: true, conductors: true, equipment: true, guys: true, spans: true,
  });
  const projected = proj.latLngToProjected(pole.lat, pole.lng);
  const [latDraft, setLatDraft] = useState(formatLatLng(pole.lat));
  const [lngDraft, setLngDraft] = useState(formatLatLng(pole.lng));
  const [eastDraft, setEastDraft] = useState(formatProjected(projected.easting));
  const [northDraft, setNorthDraft] = useState(formatProjected(projected.northing));
  const [coordErr, setCoordErr] = useState<string | null>(null);

  useEffect(() => {
    const p = proj.latLngToProjected(pole.lat, pole.lng);
    setLatDraft(formatLatLng(pole.lat));
    setLngDraft(formatLatLng(pole.lng));
    setEastDraft(formatProjected(p.easting));
    setNorthDraft(formatProjected(p.northing));
    setCoordErr(null);
  }, [pole.id, pole.lat, pole.lng, proj]);

  const toggle = (k: string) => setExpanded((e) => ({ ...e, [k]: !e[k] }));
  const unit: CorridorPoleUnit = pole.unit ?? { crossarms: [], insulators: [], conductors: [], equipment: [], guys: [] };
  const connectedSpans = spans.filter((s) => s.fromPoleId === pole.id || s.toPoleId === pole.id);
  const mat: CorridorPoleMaterial = pole.material ?? "wood";

  const patchUnit = (partial: Partial<CorridorPoleUnit>) => {
    const next = { ...unit, ...partial };
    if (unit.designAttachments) {
      next.designAttachments = unit.designAttachments.filter(a => a.kind === "crossarm" ? next.crossarms.some(x => x.id === a.id) : a.kind === "insulator" ? next.insulators.some(x => x.id === a.id) : true).map(a => {
        const oldArm = unit.crossarms.find(x => x.id === a.id), arm = next.crossarms.find(x => x.id === a.id);
        const oldIns = unit.insulators.find(x => x.id === a.id), ins = next.insulators.find(x => x.id === a.id);
        return { ...a, ...(arm ? { heightFromTop: arm.positionFromTop_ft, props: { ...a.props, size_ft: arm.length_ft } } : {}), ...(ins && oldIns ? { ...(ins.positionFromTop_ft !== oldIns.positionFromTop_ft ? { heightFromTop: a.heightFromTop + ins.positionFromTop_ft - oldIns.positionFromTop_ft } : {}), props: { ...a.props, ...(ins.offset_ft !== oldIns.offset_ft ? { offsetX_ft: ins.offset_ft } : {}) } } : {}) };
      });
    }
    onUpdatePole(pole.id, { unit: next });
  };

  const applyLatLng = () => {
    const lat = Number(latDraft), lng = Number(lngDraft);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setCoordErr("Enter valid Latitude (-90 to 90) and Longitude (-180 to 180).");
      return;
    }
    setCoordErr(null);
    onMoveByCoords(pole.id, lat, lng);
  };

  const applyEN = () => {
    const e = Number(eastDraft), n = Number(northDraft);
    if (!Number.isFinite(e) || !Number.isFinite(n)) {
      setCoordErr("Enter valid numeric Easting and Northing.");
      return;
    }
    const ll = proj.projectedToLatLng(e, n);
    if (!Number.isFinite(ll.lat) || !Number.isFinite(ll.lng) || Math.abs(ll.lat) > 90 || Math.abs(ll.lng) > 180) {
      setCoordErr("Projected coordinates fall outside valid WGS84 bounds.");
      return;
    }
    setCoordErr(null);
    onMoveByCoords(pole.id, ll.lat, ll.lng);
  };

  const SectionHeader = ({ id, title, count }: { id: string; title: string; count?: number }) => (
    <button type="button" onClick={() => toggle(id)}
      className="w-full flex items-center justify-between py-1 text-xs font-semibold text-foreground hover:text-primary">
      <span className="flex items-center gap-1">
        {expanded[id] ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        {title}
      </span>
      {count !== undefined && <span className="text-[10px] text-muted-foreground">{count}</span>}
    </button>
  );

  const updateArm = (id: string, p: Partial<CorridorUnitCrossarm>) =>
    patchUnit({ crossarms: unit.crossarms.map((a) => (a.id === id ? { ...a, ...p } : a)) });
  const updateIns = (id: string, p: Partial<CorridorUnitInsulator>) =>
    patchUnit({ insulators: unit.insulators.map((a) => (a.id === id ? { ...a, ...p } : a)) });
  const updateCond = (id: string, p: Partial<CorridorUnitConductor>) =>
    patchUnit({ conductors: unit.conductors.map((a) => (a.id === id ? { ...a, ...p } : a)) });
  const updateDev = (id: string, p: Partial<CorridorUnitDevice>) =>
    patchUnit({ equipment: unit.equipment.map((a) => (a.id === id ? { ...a, ...p } : a)) });
  const updateGuy = (id: string, p: Partial<CorridorUnitGuy>) =>
    patchUnit({ guys: unit.guys.map((a) => (a.id === id ? { ...a, ...p } : a)) });

  return (
    <div className="space-y-2 text-xs">
      {/* Pole Core */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="pole" title={`Pole · ${pole.label}`} />
        {expanded["pole"] && (
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            <label className="col-span-2 text-muted-foreground">Assembly Unit
              <select aria-label="Pole Assembly Unit" className={inp} value={pole.assemblyUnitCode ?? ""} onChange={e => onUpdatePole(pole.id, changePoleUnit(pole, e.target.value))}>
                <option value="">Not in catalog</option>{assemblyChoices().map(u => <option key={u.id} value={u.id}>{u.code} · {u.label}</option>)}
              </select>
            </label>
            <label className="text-muted-foreground">Structure ID
              <input className={inp} value={pole.label} onChange={(e) => onUpdatePole(pole.id, { label: e.target.value })} />
            </label>
            <label className="text-muted-foreground">Pole Type
              <select className={inp} value={pole.poleType ?? "distribution"} onChange={(e) => onUpdatePole(pole.id, { poleType: e.target.value as CorridorPole["poleType"] })}>
                <option value="distribution">Distribution</option>
                <option value="sub-transmission">Sub-transmission</option>
                <option value="transmission">Transmission</option>
              </select>
            </label>
            <label className="text-muted-foreground">Material
              <select className={inp} value={mat} onChange={(e) => {
                const nextMat = e.target.value as CorridorPoleMaterial;
                onUpdatePole(pole.id, { material: nextMat, speciesOrGrade: speciesForMaterial(nextMat)[0] ?? "", poleClass: classesForMaterial(nextMat)[0] ?? pole.poleClass });
              }}>
                <option value="wood">Wood</option>
                <option value="steel">Steel</option>
                <option value="concrete">Concrete</option>
                <option value="fiberglass">Fiberglass</option>
              </select>
            </label>
            <label className="text-muted-foreground">Species / Grade
              <select className={inp} value={pole.speciesOrGrade ?? speciesForMaterial(mat)[0]} onChange={(e) => onUpdatePole(pole.id, { speciesOrGrade: e.target.value })}>
                {speciesForMaterial(mat).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="text-muted-foreground">Height (ft)
              <input type="number" step={5} min={15} className={inp} value={pole.height_ft}
                onChange={(e) => {
                  const h = Number(e.target.value);
                  if (Number.isFinite(h) && h > 0) onUpdatePole(pole.id, { height_ft: h, embedment_ft: automaticEmbeddedLength(h) });
                }} />
            </label>
            <label className="text-muted-foreground">Class
              <select className={inp} value={pole.poleClass} onChange={(e) => onUpdatePole(pole.id, { poleClass: e.target.value })}>
                {classesForMaterial(mat).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="text-muted-foreground">Embedment (ft)
              <input type="number" step={0.5} min={0} className={inp} value={pole.embedment_ft ?? automaticEmbeddedLength(pole.height_ft)}
                onChange={(e) => onUpdatePole(pole.id, { embedment_ft: Number(e.target.value) })} />
            </label>
            <label className="text-muted-foreground">Ground Elev (ft)
              <input type="number" step={0.5} className={inp} value={pole.groundElev_ft ?? ""} placeholder="Auto / Survey"
                onChange={(e) => onUpdatePole(pole.id, { groundElev_ft: e.target.value === "" ? null : Number(e.target.value) })} />
            </label>
          </div>
        )}
      </div>

      {/* Coordinates (Latitude FIRST, Longitude SECOND, plain labels) */}
      <div className="rounded border border-border p-2 space-y-1.5">
        <div className="flex items-center justify-between">
          <SectionHeader id="coords" title="Coordinates & CRS" />
          <button type="button" onClick={onOpenCrsDialog} className="text-[10px] text-primary hover:underline shrink-0">
            Change CRS
          </button>
        </div>
        {expanded["coords"] && (
          <div className="space-y-1.5">
            <div className="text-muted-foreground">Elevation source: {pole.elevationSource ?? (pole.groundElev_ft == null ? "Unavailable — review" : "Entered elevation")} · {pole.elevationDatum ?? "Datum unknown"}</div>
            <div className="text-[10px] text-muted-foreground flex justify-between">
              <span className="truncate">{proj.crs.id} · {proj.crs.name}</span>
              <span className="shrink-0 ml-1">{proj.unitLabel} · {proj.verticalDatum}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="text-muted-foreground">Latitude
                <input className={cn(inp, "tabular-nums")} value={latDraft} onChange={(e) => setLatDraft(e.target.value)} />
              </label>
              <label className="text-muted-foreground">Longitude
                <input className={cn(inp, "tabular-nums")} value={lngDraft} onChange={(e) => setLngDraft(e.target.value)} />
              </label>
            </div>
            <Button size="sm" variant="outline" className="h-6 w-full text-[11px]" onClick={applyLatLng}>
              <MapPin className="w-3 h-3" />Move Pole by Latitude / Longitude
            </Button>
            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-border">
              <label className="text-muted-foreground">Easting ({proj.unitLabel})
                <input className={cn(inp, "tabular-nums")} value={eastDraft} onChange={(e) => setEastDraft(e.target.value)} />
              </label>
              <label className="text-muted-foreground">Northing ({proj.unitLabel})
                <input className={cn(inp, "tabular-nums")} value={northDraft} onChange={(e) => setNorthDraft(e.target.value)} />
              </label>
            </div>
            <Button size="sm" variant="outline" className="h-6 w-full text-[11px]" onClick={applyEN}>
              Move Pole by Easting / Northing
            </Button>
            {coordErr && <div className="text-[11px] text-destructive">{coordErr}</div>}
          </div>
        )}
      </div>

      {/* Crossarms */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="crossarms" title="Crossarms" count={unit.crossarms.length} />
        {expanded["crossarms"] && (
          <div className="mt-1 space-y-1.5">
            {unit.crossarms.length === 0 && <div className="text-muted-foreground">None attached</div>}
            {unit.crossarms.map((arm) => (
              <div key={arm.id} onClick={() => onSelectEquip(arm.id)}
                className={cn("rounded border p-1.5 cursor-pointer space-y-1", selectedEquipId === arm.id ? "border-primary bg-primary/10" : "border-border")}>
                <div className="flex justify-between items-center font-medium">
                  <span>{arm.type} ({arm.material}) · {arm.propertySet?.catalogCode}</span>
                  <button type="button" aria-label="Remove crossarm" className="text-muted-foreground hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); patchUnit({ crossarms: unit.crossarms.filter((x) => x.id !== arm.id) }); }}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <label className="text-[10px] text-muted-foreground">Length (ft)
                    <input type="number" step={0.5} className={inp} value={arm.length_ft} onChange={(e) => updateArm(arm.id, { length_ft: Number(e.target.value) })} />
                  </label>
                  <label className="text-[10px] text-muted-foreground">From Top (ft)
                    <input type="number" step={0.25} className={inp} value={arm.positionFromTop_ft} onChange={(e) => updateArm(arm.id, { positionFromTop_ft: Number(e.target.value) })} />
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Insulators */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="insulators" title="Insulators" count={unit.insulators.length} />
        {expanded["insulators"] && (
          <div className="mt-1 space-y-1.5">
            {unit.insulators.length === 0 && <div className="text-muted-foreground">None attached</div>}
            {unit.insulators.map((ins) => (
              <div key={ins.id} onClick={() => onSelectEquip(ins.id)}
                className={cn("rounded border p-1.5 cursor-pointer space-y-1", selectedEquipId === ins.id ? "border-primary bg-primary/10" : "border-border")}>
                <div className="flex justify-between items-center font-medium">
                  <span>{ins.type} · Phase {ins.phase} · {ins.propertySet?.catalogCode}</span>
                  <button type="button" aria-label="Remove insulator" className="text-muted-foreground hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); patchUnit({ insulators: unit.insulators.filter((x) => x.id !== ins.id) }); }}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <label className="text-[10px] text-muted-foreground">Offset (ft)
                    <input type="number" step={0.25} className={inp} value={ins.offset_ft} onChange={(e) => updateIns(ins.id, { offset_ft: Number(e.target.value) })} />
                  </label>
                  <label className="text-[10px] text-muted-foreground">From Top (ft)
                    <input type="number" step={0.25} className={inp} value={ins.positionFromTop_ft} onChange={(e) => updateIns(ins.id, { positionFromTop_ft: Number(e.target.value) })} />
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Conductors */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="conductors" title="Conductors / Neutral / Static" count={unit.conductors.length} />
        {expanded["conductors"] && (
          <div className="mt-1 space-y-1.5">
            {unit.conductors.length === 0 && <div className="text-muted-foreground">None attached</div>}
            {unit.conductors.map((c) => (
              <div key={c.id} onClick={() => onSelectEquip(c.id)}
                className={cn("rounded border p-1.5 cursor-pointer space-y-1", selectedEquipId === c.id ? "border-primary bg-primary/10" : "border-border")}>
                <div className="flex justify-between items-center font-medium">
                  <span>{c.role.toUpperCase()} ({c.phase}) · {c.size}</span>
                  <button type="button" aria-label="Remove conductor" className="text-muted-foreground hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); patchUnit({ conductors: unit.conductors.filter((x) => x.id !== c.id) }); }}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <label className="text-[10px] text-muted-foreground">Tension (lb)
                    <input type="number" step={50} className={inp} value={c.ratedTension_lb} onChange={(e) => updateCond(c.id, { ratedTension_lb: Number(e.target.value) })} />
                  </label>
                  <label className="text-[10px] text-muted-foreground">From Top (ft)
                    <input type="number" step={0.25} className={inp} value={c.positionFromTop_ft} onChange={(e) => updateCond(c.id, { positionFromTop_ft: Number(e.target.value) })} />
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Equipment */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="equipment" title="Equipment & Devices" count={unit.equipment.length} />
        {expanded["equipment"] && (
          <div className="mt-1 space-y-1.5">
            {unit.equipment.length === 0 && <div className="text-muted-foreground">None attached</div>}
            {unit.equipment.map((dev) => (
              <div key={dev.id} onClick={() => onSelectEquip(dev.id)}
                className={cn("rounded border p-1.5 cursor-pointer space-y-1", selectedEquipId === dev.id ? "border-primary bg-primary/10" : "border-border")}>
                <div className="flex justify-between items-center font-medium">
                  <span>{dev.label} · {dev.propertySet?.catalogCode}</span>
                  <button type="button" aria-label="Remove device" className="text-muted-foreground hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); patchUnit({ equipment: unit.equipment.filter((x) => x.id !== dev.id) }); }}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                <label className="block text-[10px] text-muted-foreground">From Top (ft)
                  <input type="number" step={0.5} className={inp} value={dev.positionFromTop_ft} onChange={(e) => updateDev(dev.id, { positionFromTop_ft: Number(e.target.value) })} />
                </label>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Guys & Anchors */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="guys" title="Guys & Anchors" count={unit.guys.length} />
        {expanded["guys"] && (
          <div className="mt-1 space-y-1.5">
            {unit.guys.length === 0 && <div className="text-muted-foreground">None attached</div>}
            {unit.guys.map((g) => (
              <div key={g.id} onClick={() => onSelectEquip(g.id)}
                className={cn("rounded border p-1.5 cursor-pointer space-y-1", selectedEquipId === g.id ? "border-primary bg-primary/10" : "border-border")}>
                <div className="flex justify-between items-center font-medium">
                  <span>{g.size} {g.hasAnchor ? `· ${g.anchorType ?? "Anchor"}` : ""}</span>
                  <button type="button" aria-label="Remove guy" className="text-muted-foreground hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); patchUnit({ guys: unit.guys.filter((x) => x.id !== g.id) }); }}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <label className="text-[10px] text-muted-foreground">Lead (ft)
                    <input type="number" step={1} className={inp} value={g.lead_ft} onChange={(e) => updateGuy(g.id, { lead_ft: Number(e.target.value) })} />
                  </label>
                  <label className="text-[10px] text-muted-foreground">Azimuth (deg)
                    <input type="number" step={5} className={inp} value={g.direction_deg} onChange={(e) => updateGuy(g.id, { direction_deg: Number(e.target.value) })} />
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Connections (Spans) */}
      <div className="rounded border border-border p-2">
        <SectionHeader id="spans" title="Connections (Spans)" count={connectedSpans.length} />
        {expanded["spans"] && (
          <div className="mt-1 space-y-1.5">
            {connectedSpans.length === 0 && <div className="text-muted-foreground">No connected spans yet</div>}
            {connectedSpans.map((sp) => {
              const fromLabel = poles.find((p) => p.id === sp.fromPoleId)?.label ?? sp.fromPoleId;
              const toLabel = poles.find((p) => p.id === sp.toPoleId)?.label ?? sp.toPoleId;
              return (
                <div key={sp.id} className="rounded border border-border p-1.5 space-y-1">
                  <div className="flex items-center justify-between font-medium">
                    <span className="flex items-center gap-1"><Link2 className="w-3 h-3 text-primary" />{fromLabel} → {toLabel}</span>
                    <span className="tabular-nums text-muted-foreground">{sp.length3D_ft.toFixed(1)} ft</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground">{sp.links.length} linked conductor(s)</div>
                  {sp.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1 text-[10px] text-warning">
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /><span>{w}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}