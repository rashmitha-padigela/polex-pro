import { useEffect, useMemo, useRef, useState } from "react";
import { X, Upload, Download, RefreshCw, Check, Table2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PoleState, PoleType, Span } from "./types";
import { BUILTIN, findEntry, loadCatalog, mergeCatalog, parseLibrary, type CatalogEntry, type Category } from "@/lib/plscadd/library-catalog";
import { FIELDS, TABS, attributeRows, updateAttributes, type AttributeRow, type Tab } from "@/lib/plscadd/attributes";
import { exportAttribution, readAttribution } from "@/lib/plscadd/workbook";
import { guyWireSizes, ANCHOR_ROD_SIZES } from "@/lib/pole-assembly/guy-anchor";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";

export const POLE_TYPE_IDS: PoleType[] = ["wood", "concrete", "steel", "iron"];
const control = "h-8 min-w-0 rounded border border-input bg-background px-2 text-xs";
interface Props {
  open: boolean; poles: PoleState[]; spans?: Span[]; selectedIds: string[];
  onClose: () => void; onSelectionChange: (ids: string[]) => void;
  onBulkUpdate: (ids: string[], patch: Partial<PoleState>) => void;
  onUpdateDesign?: (poles: PoleState[], spans: Span[]) => void;
  onFocus?: (id: string) => void; onSelectFeature?: (row: AttributeRow) => void;
}
export function AttributeTable({ open, poles, spans = [], selectedIds, onClose, onSelectionChange, onBulkUpdate, onUpdateDesign, onFocus, onSelectFeature }: Props) {
  const [tab, setTab] = useState<Tab>("poles");
  const [search, setSearch] = useState(""); const [filterKey, setFilterKey] = useState("label");
  const [op, setOp] = useState("contains"); const [filterValue, setFilterValue] = useState("");
  const [selection, setSelection] = useState<string[]>([]); const [editKey, setEditKey] = useState("propertySet"); const [editValue, setEditValue] = useState("");
  const [catalog, setCatalog] = useState<CatalogEntry[]>(BUILTIN); const [busy, setBusy] = useState(false);
  const upload = useRef<HTMLInputElement>(null); const designUpload = useRef<HTMLInputElement>(null);
  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem("polex:attribution-library:v1") ?? "[]"); if (Array.isArray(saved) && saved.every(e => e && e.label && e.sheet && e.values)) setCatalog(mergeCatalog(BUILTIN, saved)); } catch { /* original reference remains available */ } }, []);
  useEffect(() => { if (open) setSelection(selectedIds); }, [open]);
  useEscapeHandler(ESCAPE_PRIORITY.MODAL, () => {
    if (!open) return false;
    onClose();
    return "Closed attribute table";
  }, open);
  const all = useMemo(() => attributeRows(poles, spans), [poles, spans]);
  const fields = tab === 'spans' || tab === 'joints' || FIELDS[tab].some(f => f.key === 'stockNumber') ? FIELDS[tab] : [...FIELDS[tab], { key: 'stockNumber', label: 'Stock Number' }];
  const rows = all.filter(r => {
    if (r.tab !== tab) return false;
    if (search && !Object.values(r.values).some(v => String(v ?? "").toLowerCase().includes(search.toLowerCase()))) return false;
    const raw = r.values[filterKey]; const value = String(raw ?? "").toLowerCase(); const target = filterValue.toLowerCase();
    if (op === "empty") return raw == null || raw === "";
    if (op === "notempty") return raw != null && raw !== "";
    if (!target) return true;
    if (op === "contains") return value.includes(target);
    if (op === "eq") return value === target;
    if (op === "neq") return value !== target;
    return raw != null && raw !== "" && Number.isFinite(Number(raw)) && Number.isFinite(Number(target)) && (op === "gt" ? Number(raw) > Number(target) : Number(raw) < Number(target));
  });
  const selected = new Set(selection); const chosen = all.filter(r => r.tab === tab && selected.has(r.id));
  const field = fields.find(f => f.key === editKey); const category = editKey === "materialPropertySet" ? "materials" : tab as Category;
  const libraryField = editKey === "propertySet" || editKey === "stockNumber" || editKey === "materialPropertySet";
  const options = catalog.filter(e => e.category === category);
  const switchTab = (id: Tab) => { setTab(id); setSelection([]); setFilterKey(FIELDS[id][0]?.key ?? "name"); setEditKey(FIELDS[id].find(f => f.key === "propertySet")?.key ?? FIELDS[id][0]?.key ?? "name"); setEditValue(""); setFilterValue(""); };
  const select = (r: AttributeRow, additive: boolean) => {
    const next = additive ? (selected.has(r.id) ? selection.filter(id => id !== r.id) : [...selection, r.id]) : [r.id];
    setSelection(next); onSelectionChange([...new Set(all.filter(r => next.includes(r.id) && r.poleId).map(r => String(r.poleId)))]); onSelectFeature?.(r);
  };
  const apply = (targets: AttributeRow[], patch: Record<string, string | number>) => {
    if (!targets.length) return;
    try {
      const next = updateAttributes(poles, spans, targets, patch, catalog);
      if (onUpdateDesign) onUpdateDesign(next.poles, next.spans);
      else if (tab === "poles") onBulkUpdate(targets.map(r => r.id), patch as Partial<PoleState>);
      toast.success(`Updated ${targets.length} feature(s)`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Update failed"); }
  };
  const bulk = () => {
    if (!field || !editValue.trim()) return toast.error("Enter a value.");
    const v = field.kind === "number" ? Number(editValue) : editValue;
    if (typeof v === "number" && !Number.isFinite(v)) return toast.error("Enter a finite number.");
    if (["height_ft", "size_ft", "depth_in", "thickness_in"].includes(editKey) && typeof v === "number" && v <= 0) return toast.error("Dimensions must be greater than zero.");
    if (editKey === "groundEmbed_ft" && chosen.some(r => Number(v) < 0 || Number(v) >= Number(r.values.height_ft))) return toast.error("Embedment must be nonnegative and less than total height.");
    if (editKey === "species" && chosen.some(r => r.values.type !== "wood")) return toast.error("Species applies only to wood poles.");
    apply(chosen, { [editKey]: v });
  };
  const autofill = () => {
    let nextPoles = poles; let nextSpans = spans; let count = 0; let unresolved = 0;
    const targets = chosen.length ? chosen : all;
    try { for (const r of targets) {
      if (!r.values.propertySet || r.tab === "spans" || r.tab === "joints") continue;
      if (!findEntry(catalog, r.tab as Category, String(r.values.propertySet))) { unresolved++; continue; }
      const next = updateAttributes(nextPoles, nextSpans, [r], { propertySet: String(r.values.propertySet), ...(r.values.materialPropertySet ? { materialPropertySet: String(r.values.materialPropertySet) } : {}) }, catalog);
      nextPoles = next.poles; nextSpans = next.spans; count++;
    } } catch (error) { toast.error(error instanceof Error ? error.message : 'Autofill failed'); return; }
    if (count) onUpdateDesign?.(nextPoles, nextSpans);
    toast.info(`${count} feature(s) autofilled; ${unresolved} unresolved`);
  };
  const load = async (file: File, design: boolean) => {
    setBusy(true);
    try {
      const data = await file.arrayBuffer();
      if (design) { const next = readAttribution(data); if (!window.confirm(`Replace the current design with ${next.poles.length} imported poles?`)) return; onUpdateDesign?.(next.poles, next.spans); setSelection([]); toast.success("Attribution design imported"); }
      else { const parsed = parseLibrary(data, file.name); const next = mergeCatalog(catalog, parsed.entries); setCatalog(next); try { localStorage.setItem("polex:attribution-library:v1", JSON.stringify(next)); } catch { toast.warning("Library loaded for this session; browser storage is full."); } toast.success(`Loaded ${parsed.entries.length} property sets from ${file.name}`); }
    } catch (error) { toast.error(error instanceof Error ? error.message : "File could not be read"); }
    finally { setBusy(false); }
  };
  if (!open) return null;
  return <div className="fixed inset-0 z-[70] flex items-end justify-center bg-background/70 p-2 backdrop-blur-sm" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label="Engineering attribute table" className="flex h-[85vh] w-full max-w-[1600px] min-w-0 flex-col rounded-md border border-border bg-surface shadow-elevation-3" onClick={e => e.stopPropagation()}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2"><Table2 className="size-4 text-primary"/><h2 className="text-sm font-semibold">Engineering attributes</h2><span className="text-xs text-muted-foreground">{rows.length} shown · {chosen.length} selected</span><Button variant="ghost" size="icon" className="ml-auto size-7" onClick={onClose} aria-label="Close attribute table"><X/></Button></header>
      <nav role="tablist" aria-label="Feature categories" className="flex shrink-0 overflow-x-auto border-b border-border px-2">{TABS.map(t => <Button key={t.id} role="tab" aria-selected={t.id === tab} variant="ghost" className={cn("h-9 shrink-0 rounded-none text-xs", t.id === tab && "border-b-2 border-primary text-primary")} onClick={() => switchTab(t.id)}>{t.label}<span className="text-muted-foreground">{all.filter(r => r.tab === t.id).length}</span></Button>)}</nav>
      <div className="flex flex-wrap gap-2 border-b border-border p-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => upload.current?.click()}><Upload/>Upload Library File</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={autofill}><RefreshCw/>Autofill from Library</Button>
        <Button variant="outline" size="sm" onClick={() => exportAttribution(poles, spans, catalog)}><Download/>Export Attribution Workbook (.xlsx)</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => designUpload.current?.click()}><Upload/>Import Attribution</Button>
        <span className="self-center text-xs text-muted-foreground">{catalog.length} library entries</span>
        <input ref={upload} aria-label="Upload component library" type="file" accept=".xlsx,.csv" className="hidden" onChange={e => { const file = e.target.files?.[0]; if (file) void load(file, false); e.target.value = ""; }}/>
        <input ref={designUpload} aria-label="Import attribution workbook" type="file" accept=".xlsx" className="hidden" onChange={e => { const file = e.target.files?.[0]; if (file) void load(file, true); e.target.value = ""; }}/>
      </div>
      <div className="flex flex-wrap gap-2 border-b border-border p-2"><input aria-label="Search attributes" className={cn(control,"w-48")} placeholder="Search attributes…" value={search} onChange={e => setSearch(e.target.value)}/><select aria-label="Filter field" className={control} value={filterKey} onChange={e => setFilterKey(e.target.value)}>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select><select aria-label="Filter operator" className={control} value={op} onChange={e => setOp(e.target.value)}>{[["contains","contains"],["eq","="],["neq","≠"],["gt",">"],["lt","<"],["empty","is empty"],["notempty","is not empty"]].map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select><input aria-label="Filter value" className={cn(control,"w-32")} value={filterValue} disabled={op === "empty" || op === "notempty"} onChange={e => setFilterValue(e.target.value)}/><Button variant="ghost" size="sm" onClick={() => {setSearch("");setFilterValue("");setOp("contains");}}>Clear filter</Button></div>
      <div className="min-h-0 flex-1 overflow-auto"><table className="w-full border-collapse text-xs"><thead className="sticky top-0 z-10 bg-surface"><tr><th className="px-3 py-2"><input type="checkbox" aria-label="Select all filtered features" checked={rows.length > 0 && rows.every(r => selected.has(r.id))} onChange={e => setSelection(e.target.checked ? [...new Set([...selection,...rows.map(r => r.id)])] : selection.filter(id => !rows.some(r => r.id === id)))}/></th>{tab !== "poles" && <th className="whitespace-nowrap px-3 py-2 text-left">Parent Pole</th>}{fields.map(f => <th key={f.key} className="whitespace-nowrap px-3 py-2 text-left font-medium text-muted-foreground">{f.label}</th>)}{tab !== "spans" && tab !== "joints" && <th className="px-3 py-2 text-left">Library</th>}</tr></thead><tbody>{rows.map(r => <tr key={r.id} onClick={e => select(r, e.ctrlKey || e.metaKey || e.shiftKey)} onDoubleClick={() => { if (r.poleId) onFocus?.(r.poleId); }} className={cn("cursor-pointer border-t border-border", selected.has(r.id) ? "bg-primary/10" : "hover:bg-accent")}><td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${r.values.label ?? r.values.name ?? r.id}`} checked={selected.has(r.id)} onClick={e => e.stopPropagation()} onChange={() => select(r,true)}/></td>{tab !== "poles" && <td className="whitespace-nowrap px-3 py-2">{poles.find(p => p.id === r.poleId)?.label ?? "—"}</td>}{fields.map(f => <td key={f.key} className="whitespace-nowrap px-3 py-2">{r.values[f.key] ?? "—"}</td>)}{tab !== "spans" && tab !== "joints" && <td className="whitespace-nowrap px-3 py-2">{r.values.propertySet ? (findEntry(catalog, tab as Category, String(r.values.propertySet)) ? <span className="text-primary">Resolved</span> : <span className="text-warning">Unresolved in Library</span>) : "—"}</td>}</tr>)}{!rows.length && <tr><td colSpan={fields.length + 3} className="p-8 text-center text-muted-foreground">No features match this filter.</td></tr>}</tbody></table></div>
      <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/20 p-3"><span className="text-xs font-medium">Bulk update</span><select aria-label="Edit field" className={control} value={editKey} onChange={e => {setEditKey(e.target.value);setEditValue("");}}>{fields.filter(f => !f.readonly).map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select>{field?.kind === "enum" ? <select aria-label="Edit value" className={control} value={editValue} onChange={e => setEditValue(e.target.value)}><option value="">Select…</option>{(field.key === "guyWireSize" ? guyWireSizes() : field.key === "anchorRodSize" ? ANCHOR_ROD_SIZES : field.options)?.map(o => <option key={o}>{o}</option>)}</select> : <input aria-label="Edit value" className={cn(control,"w-60 max-w-full")} type={field?.kind === "number" ? "number" : "text"} list={libraryField ? "attribute-library-options" : undefined} value={editValue} onChange={e => setEditValue(e.target.value)} placeholder={libraryField ? "Search property set or stock number…" : "Value"}/>}<datalist id="attribute-library-options">{options.map(e => <option key={`${e.sheet}:${e.label}`} value={e.label}>{e.stock ? `${e.stock} · ` : ""}{e.sheet}</option>)}</datalist><Button size="sm" disabled={!chosen.length || !editValue || busy} onClick={bulk}><Check/>Apply to Selected</Button><Button variant="ghost" size="sm" onClick={() => setSelection([])}>Clear selection</Button></footer>
    </section>
  </div>;
}
