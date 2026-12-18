import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, FolderOpen, Plus, Save, Trash2, X, CheckCircle2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { assemblyChoices, equipmentChoices, poleChoices } from "@/lib/corridor/catalog";
import { findAssemblyUnit } from "@/components/pole-designer/insulators";
import { automaticEmbeddedLength } from "@/components/pole-designer/types";
import {
  catalogPaletteTemplates,
  selectEquipment, selectPalettePole, selectPaletteUnit, speciesForMaterial, classesForMaterial,

  getEquipmentCatalog,
  EQUIPMENT_GROUPS,

  VOLTAGE_CLASSES,
  deepClonePalette,
  heightsForTypeAndMaterial,
  loadSavedPaletteTemplates,
  savePaletteTemplate,
  validatePalette,
  type CorridorAttributePalette,
  type CorridorPoleMaterial,
  type CorridorPoleType,
  type EquipmentItemKey,
  type PhaseConfiguration,
  type PoleStatus,
} from "@/lib/corridor/palette";

interface Props {
  open: boolean;
  palette: CorridorAttributePalette;
  hasExistingPoles: boolean;
  selectedCount: number;
  onChange: (next: CorridorAttributePalette) => void;
  onApplyAndStart: (scope: "next" | "selected" | "all") => void;
  onClose: () => void;
}

const inp = "mt-0.5 w-full rounded border border-border bg-background px-2 py-1 text-xs text-foreground";

export function AttributePalette({ open, palette, hasExistingPoles, selectedCount, onChange, onApplyAndStart, onClose }: Props) {
  const [savedTemplates, setSavedTemplates] = useState<CorridorAttributePalette[]>(() => loadSavedPaletteTemplates());
  const [showSave, setShowSave] = useState(false);
  const [tplName, setTplName] = useState(palette.name);
  const [showLoad, setShowLoad] = useState(false);
  const [askScope, setAskScope] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ support: true, insulation: true, conductors: true, devices: false, telecom: false });

  const [catalogRevision, setCatalogRevision] = useState(0);
  useEffect(() => { const refresh = () => setCatalogRevision(v => v + 1); window.addEventListener("storage", refresh); window.addEventListener("focus", refresh); return () => { window.removeEventListener("storage", refresh); window.removeEventListener("focus", refresh); }; }, []);
  void catalogRevision;
  if (!open) return null;

  const validation = validatePalette(palette);
  const speciesList = speciesForMaterial(palette.material);
  const heightList = heightsForTypeAndMaterial(palette.poleType, palette.material);
  const classList = classesForMaterial(palette.material);
  const allTemplates = showLoad ? [...catalogPaletteTemplates(), ...savedTemplates] : savedTemplates;

  const patch = (partial: Partial<CorridorAttributePalette>) => onChange({ ...palette, ...partial });
  const patchProp = (partial: Partial<CorridorAttributePalette["propertySet"]>) =>
    onChange({ ...palette, propertySet: { ...palette.propertySet, ...partial } });

  const handleTypeChange = (poleType: CorridorPoleType) => {
    const heights = heightsForTypeAndMaterial(poleType, palette.material);
    const h = heights.includes(palette.height_ft) ? palette.height_ft : (heights[1] ?? heights[0] ?? 40);
    patch({ poleType, height_ft: h, embedment_ft: automaticEmbeddedLength(h) });
  };

  const handleMaterialChange = (material: CorridorPoleMaterial) => {
    const first = poleChoices(material)[0];
    onChange(selectPalettePole({ ...palette, material, poleCatalogId: "" }, first?.id ?? ""));
  };
  const choosePoleDimension = (key: "height_ft" | "poleClass" | "speciesOrGrade", value: string | number) => {
    const choice = poleChoices(palette.material).find(c => key === "height_ft" ? Number(c.entry.values["lengthft"]) === value && String(c.entry.values["poleclass"]) === palette.poleClass : key === "poleClass" ? String(c.entry.values["poleclass"]) === value && Number(c.entry.values["lengthft"]) === palette.height_ft : String(c.entry.values["polespecies"]) === value);
    if (choice) onChange(selectPalettePole(palette, choice.id));
  };
  const handleHeightChange = (h: number) => choosePoleDimension("height_ft", h);
  const toggleEquipment = (key: EquipmentItemKey, enabled: boolean) => {
    onChange({
      ...palette,
      equipment: { ...palette.equipment, [key]: { ...palette.equipment[key], enabled } },
    });
  };

  const updateEqAttr = (key: EquipmentItemKey, field: string, value: string | number) => {
    const cur = palette.equipment[key];
    onChange({
      ...palette,
      equipment: { ...palette.equipment, [key]: { ...cur, attributes: { ...cur.attributes, [field]: value } } },
    });
  };

  const updateEqProp = (key: EquipmentItemKey, field: keyof CorridorAttributePalette["equipment"][EquipmentItemKey]["propertySet"], value: string) => {
    const cur = palette.equipment[key];
    onChange({
      ...palette,
      equipment: { ...palette.equipment, [key]: { ...cur, propertySet: { ...cur.propertySet, [field]: value } } },
    });
  };

  const handleSaveTemplate = () => {
    const name = tplName.trim() || palette.name || "Custom Route Template";
    const nextTpl = { ...deepClonePalette(palette), id: `user-${Date.now().toString(36)}`, name };
    setSavedTemplates(savePaletteTemplate(nextTpl));
    patch({ name });
    setShowSave(false);
  };

  const handleApplyClick = () => {
    if (!validation.valid) return;
    if (hasExistingPoles) {
      setAskScope(true);
      return;
    }
    onApplyAndStart("next");
  };

  return (
    <aside aria-label="Attribute Palette" className="w-[340px] max-w-[92vw] shrink-0 border-r border-border bg-card flex flex-col min-h-0">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-muted/40">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Route Template</div>
          <h2 className="text-sm font-semibold text-foreground">Attribute Palette</h2>
        </div>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onClose} aria-label="Close Attribute Palette">
          <X className="w-4 h-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
        {/* Template Load / Save bar */}
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setShowLoad((v) => !v); setShowSave(false); }}>
            <FolderOpen className="w-3.5 h-3.5" />Load Template
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setTplName(palette.name); setShowSave((v) => !v); setShowLoad(false); }}>
            <Save className="w-3.5 h-3.5" />Save as Template
          </Button>
        </div>

        {showLoad && (
          <div className="rounded border border-border bg-muted/30 p-2 space-y-1">
            <div className="font-medium text-muted-foreground">Select Template</div>
            {allTemplates.map((t) => (
              <button key={t.id} type="button" onClick={() => { onChange(deepClonePalette(t)); setShowLoad(false); }}
                className="w-full text-left rounded px-2 py-1 hover:bg-accent text-foreground flex justify-between items-center">
                <span className="truncate">{t.name}</span>
                <span className="text-[10px] text-muted-foreground ml-1">{t.height_ft}ft</span>
              </button>
            ))}
          </div>
        )}

        {showSave && (
          <div className="rounded border border-border bg-muted/30 p-2 space-y-1.5">
            <label className="block text-muted-foreground">Template Name
              <input className={inp} value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="e.g. 12.47 kV Tangent" />
            </label>
            <div className="flex gap-1.5">
              <Button size="sm" className="h-7 text-xs" onClick={handleSaveTemplate}>Save</Button>
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setShowSave(false)}>Cancel</Button>
            </div>
          </div>
        )}

        {/* A) Pole Type */}
        <section className="space-y-1">
          <div className="font-semibold text-foreground">A. Pole Type</div>
          <div className="grid grid-cols-3 gap-1">
            {(["distribution", "sub-transmission", "transmission"] as CorridorPoleType[]).map((t) => (
              <button key={t} type="button" onClick={() => handleTypeChange(t)}
                className={cn("rounded border px-1.5 py-1.5 text-[11px] font-medium capitalize",
                  palette.poleType === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted")}>
                {t === "sub-transmission" ? "Sub-Trans" : t}
              </button>
            ))}
          </div>
        </section>

        {/* B) Pole Material */}
        <section className="space-y-1">
          <div className="font-semibold text-foreground">B. Pole Material</div>
          <div className="grid grid-cols-4 gap-1">
            {(["wood", "steel", "concrete", "fiberglass"] as CorridorPoleMaterial[]).map((m) => (
              <button key={m} type="button" onClick={() => handleMaterialChange(m)}
                className={cn("rounded border px-1 py-1.5 text-[11px] font-medium capitalize",
                  palette.material === m ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted")}>
                {m === "fiberglass" ? "FRP" : m}
              </button>
            ))}
          </div>
        </section>

        {/* C) Species / Grade */}
        <section className="space-y-1">
          <label className="block font-semibold text-foreground">C. Species / Grade
            <select className={inp} value={palette.speciesOrGrade} onChange={(e) => choosePoleDimension("speciesOrGrade", e.target.value)}>
              {speciesList.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </section>

        {/* D) Pole Height, Class & Embedment */}
        <section className="space-y-1.5">
          <div className="font-semibold text-foreground">D. Height, Class &amp; Embedment</div>
          <label className="block text-muted-foreground">Catalog Pole
            <select aria-label="Catalog Pole" className={inp} value={palette.poleCatalogId ?? ""} onChange={e => onChange(selectPalettePole(palette, e.target.value))}>
              <option value="">Not in catalog</option>{poleChoices(palette.material).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            <label className="text-muted-foreground">Height (ft)
              <select className={inp} value={palette.height_ft} onChange={(e) => handleHeightChange(Number(e.target.value))}>
                {heightList.map((h) => <option key={h} value={h}>{h} ft</option>)}
              </select>
            </label>
            <label className="text-muted-foreground">Class
              <select className={inp} value={palette.poleClass} onChange={(e) => choosePoleDimension("poleClass", e.target.value)}>
                {classList.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="text-muted-foreground">Embed (ft)
              <input type="number" step={0.5} min={0} className={inp} value={palette.embedment_ft}
                onChange={(e) => patch({ embedment_ft: Number(e.target.value) })} />
            </label>
          </div>
        </section>

        {/* E) Property Sets */}
        <section className="space-y-1.5 border-t border-border pt-3">
          <div className="font-semibold text-foreground">E. Property Set</div>
          <div className="grid grid-cols-2 gap-1.5">
            <label className="text-muted-foreground">ID Prefix
              <input className={inp} value={palette.propertySet.idPrefix} onChange={(e) => patchProp({ idPrefix: e.target.value })} placeholder="P-" />
            </label>
            <label className="text-muted-foreground">Owner
              <input className={inp} value={palette.propertySet.owner} onChange={(e) => patchProp({ owner: e.target.value })} />
            </label>
            <label className="text-muted-foreground">Voltage Class
              <input className={inp} value={palette.propertySet.voltageClass} onChange={e => patchProp({ voltageClass: e.target.value })} />
            </label>
            <label className="text-muted-foreground">Phase Config
              <select className={inp} value={palette.propertySet.phaseConfig} onChange={(e) => patchProp({ phaseConfig: e.target.value as PhaseConfiguration })}>
                {(["3-Phase", "2-Phase", "1-Phase"] as PhaseConfiguration[]).map((ph) => <option key={ph} value={ph}>{ph}</option>)}
              </select>
            </label>
            <label className="text-muted-foreground">Framing Std
              <select aria-label="Assembly Unit" className={inp} value={palette.unitCode ?? ""} onChange={e => {
                onChange(selectPaletteUnit(palette, e.target.value));
              }}><option value="">Not in catalog</option>{assemblyChoices().map(u => <option key={u.id} value={u.id}>{u.code} · {u.label}</option>)}</select>
            </label>
            <label className="text-muted-foreground">Status
              <select className={inp} value={palette.propertySet.status} onChange={(e) => patchProp({ status: e.target.value as PoleStatus })}>
                <option value="proposed">Proposed</option>
                <option value="existing">Existing</option>
              </select>
            </label>
            <label className="text-muted-foreground">Neutral / Ground
              <input className={inp} value={palette.propertySet.neutralGroundWire} onChange={(e) => patchProp({ neutralGroundWire: e.target.value })} />
            </label>
            <label className="text-muted-foreground">Install Date
              <input type="date" className={inp} value={palette.propertySet.installDate} onChange={(e) => patchProp({ installDate: e.target.value })} />
            </label>
          </div>
          <label className="block text-muted-foreground">Notes
            <textarea rows={2} className={inp} value={palette.propertySet.notes} onChange={(e) => patchProp({ notes: e.target.value })} />
          </label>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span>Custom Fields</span>
              <button type="button" className="inline-flex items-center gap-0.5 text-primary hover:underline"
                onClick={() => patchProp({ customFields: [...palette.propertySet.customFields, { key: "", value: "" }] })}>
                <Plus className="w-3 h-3" />Add
              </button>
            </div>
            {palette.propertySet.customFields.map((cf, idx) => (
              <div key={idx} className="flex gap-1 items-center">
                <input className={inp} placeholder="Field" value={cf.key}
                  onChange={(e) => { const n = [...palette.propertySet.customFields]; n[idx] = { ...cf, key: e.target.value }; patchProp({ customFields: n }); }} />
                <input className={inp} placeholder="Value" value={cf.value}
                  onChange={(e) => { const n = [...palette.propertySet.customFields]; n[idx] = { ...cf, value: e.target.value }; patchProp({ customFields: n }); }} />
                <button type="button" className="text-muted-foreground hover:text-destructive p-1" aria-label="Remove field"
                  onClick={() => patchProp({ customFields: palette.propertySet.customFields.filter((_, i) => i !== idx) })}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* F & G) Equipment Checklist with Inline Auto-Expand Attributes */}
        <section className="space-y-2 border-t border-border pt-3">
          <div className="font-semibold text-foreground">F. Equipment Checklist</div>
          {EQUIPMENT_GROUPS.map((grp) => {
            const items = getEquipmentCatalog().filter((m) => m.group === grp.id);
            const checkedCount = items.filter((m) => palette.equipment[m.key].enabled).length;
            const isOpen = !!openGroups[grp.id];
            return (
              <div key={grp.id} className="rounded border border-border overflow-hidden">
                <button type="button" onClick={() => setOpenGroups((g) => ({ ...g, [grp.id]: !g[grp.id] }))}
                  className="w-full flex items-center justify-between px-2 py-1.5 bg-muted/40 font-medium text-foreground">
                  <span className="flex items-center gap-1">
                    {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    {grp.label}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{checkedCount}/{items.length}</span>
                </button>
                {isOpen && (
                  <div className="divide-y divide-border">
                    {items.map((meta) => {
                      const cfg = palette.equipment[meta.key];
                      return (
                        <div key={meta.key} className="p-2">
                          <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground">
                            <input type="checkbox" checked={cfg.enabled} onChange={(e) => toggleEquipment(meta.key, e.target.checked)} />
                            <span>{meta.label}</span>
                          </label>
                          {cfg.enabled && (
                            <div className="mt-2 pl-4 border-l-2 border-primary/40 space-y-1.5">
                              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Equipment Attributes</div>
                              <div className="grid grid-cols-2 gap-1.5">
                                {meta.fields.map((f) => (
                                  <label key={f.key} className="text-[11px] text-muted-foreground">
                                    {f.label}
                                    {f.type === "select" && !!f.options?.length ? (
                                      <select className={inp} value={String(cfg.attributes[f.key] ?? "")}
                                        onChange={(e) => updateEqAttr(meta.key, f.key, e.target.value)}>
                                        {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                                      </select>
                                    ) : f.type === "number" ? (
                                      <input type="number" step={f.step ?? 1} min={f.min} className={inp}
                                        value={Number(cfg.attributes[f.key] ?? 0)}
                                        onChange={(e) => updateEqAttr(meta.key, f.key, Number(e.target.value))} />
                                    ) : (
                                      <input type="text" className={inp} value={String(cfg.attributes[f.key] ?? "")}
                                        onChange={(e) => updateEqAttr(meta.key, f.key, e.target.value)} />
                                    )}
                                  </label>
                                ))}
                              </div>
                              <div className="text-[10px] uppercase tracking-wider text-muted-foreground pt-1">Property Set</div>
                              <div className="grid grid-cols-2 gap-1.5">
                                <label className="text-[11px] text-muted-foreground">Owner
                                  <input className={inp} value={cfg.propertySet.owner} onChange={(e) => updateEqProp(meta.key, "owner", e.target.value)} placeholder={palette.propertySet.owner} />
                                </label>
                                <label className="text-[11px] text-muted-foreground">Catalog Code
                                  <select aria-label={`${meta.label} Catalog`} className={inp} value={cfg.propertySet.catalogCode} onChange={e => onChange(selectEquipment(palette, meta.key, e.target.value))}>
                                    <option value="">Not in catalog</option>{equipmentChoices(meta.key).map(c => <option key={c.id} value={c.id}>{c.code} · {c.label}</option>)}
                                  </select>
                                </label>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </div>

      {/* H) Validation & Action Footer */}
      <div className="p-3 border-t border-border bg-muted/30 space-y-2">
        {!validation.valid && (
          <div className="rounded border border-destructive/40 bg-destructive/10 p-2 text-[11px] text-destructive space-y-0.5">
            <div className="flex items-center gap-1 font-semibold"><AlertTriangle className="w-3.5 h-3.5" />Fix required fields</div>
            {validation.errors.map((err) => <div key={err}>• {err}</div>)}
          </div>
        )}
        {askScope ? (
          <div className="rounded border border-primary/40 bg-background p-2 space-y-1.5 text-xs">
            <div className="font-medium text-foreground">Apply palette changes to:</div>
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="default" className="h-7 justify-start text-xs" onClick={() => { setAskScope(false); onApplyAndStart("next"); }}>
                Next poles only
              </Button>
              <Button size="sm" variant="outline" className="h-7 justify-start text-xs" disabled={selectedCount === 0}
                onClick={() => { setAskScope(false); onApplyAndStart("selected"); }}>
                Selected poles ({selectedCount})
              </Button>
              <Button size="sm" variant="outline" className="h-7 justify-start text-xs" onClick={() => { setAskScope(false); onApplyAndStart("all"); }}>
                All poles in this route
              </Button>
              <Button size="sm" variant="ghost" className="h-6 text-[11px]" onClick={() => setAskScope(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Button className="w-full" size="sm" disabled={!validation.valid} onClick={handleApplyClick}>
            <CheckCircle2 className="w-4 h-4" />Apply and Start Placing Poles
          </Button>
        )}
      </div>
    </aside>
  );
}