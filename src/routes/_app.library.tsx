import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader, Card } from "@/components/ui-kit";
import { LibraryFiles } from "@/components/library/LibraryFiles";
import { CONDUCTOR_LIBRARY } from "@/lib/conductors";
import { NESC_2023_LOAD_CASES, LOAD_CASE_IDS } from "@/lib/nesc/load-cases";
import { loadCriteriaSets, saveCriteriaSets, parseCriteriaFile, type CriteriaSet } from "@/lib/custom-criteria";
import { loadCustomPoles, saveCustomPoles, parsePoleFile, type CustomPole } from "@/lib/custom-poles";
import { loadCustomCables, saveCustomCables, parseCableFile, type CustomCable } from "@/lib/custom-cables";
import {
  PARTS_LIBRARY, loadCustomParts, saveCustomParts,
  type LibraryPart, type PartCategory,
} from "@/lib/parts-library";

export const Route = createFileRoute("/_app/library")({
  head: () => ({
    meta: [
      { title: "Engineering Library — POLE X PRO" },
      { name: "description", content: "Cables, NESC loading criteria and pole parts with their sources." },
      { property: "og:title", content: "Engineering Library — POLE X PRO" },
      { property: "og:description", content: "Cables, NESC loading criteria and pole parts with their sources." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LibraryPage,
});

type Tab = "files" | "cables" | "criteria" | "parts" | "poles";
const inputCx = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";

function LibraryPage() {
  const [tab, setTab] = useState<Tab>("files");
  const [custom, setCustom] = useState<LibraryPart[]>([]);
  const [sets, setSets] = useState<CriteriaSet[]>([]);
  useEffect(() => { setCustom(loadCustomParts()); setSets(loadCriteriaSets()); }, []);
  const [cables, setCables] = useState<CustomCable[]>([]);
  useEffect(() => setCables(loadCustomCables()), []);
  const [poles, setPoles] = useState<CustomPole[]>([]);
  useEffect(() => setPoles(loadCustomPoles()), []);
  const persistPoles = (n: CustomPole[]) => { setPoles(n); saveCustomPoles(n); };
  const importPoles = async (f: File | undefined) => {
    if (!f) return;
    try {
      const data = f.name.toLowerCase().endsWith(".json") || f.name.toLowerCase().endsWith(".csv") ? await f.text() : await f.arrayBuffer();
      const p = parsePoleFile(data, f.name); persistPoles([...poles, ...p]); toast.success(`Loaded ${p.length} pole rows from ${f.name}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not read pole table"); }
  };
  const persistCables = (n: CustomCable[]) => { setCables(n); saveCustomCables(n); };
  const importCables = async (f: File | undefined) => {
    if (!f) return;
    try { const c = parseCableFile(await f.text(), f.name); persistCables([...cables, ...c]); toast.success(`Loaded ${c.length} cables from ${f.name}`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not read cable file"); }
  };
  const persistSets = (n: CriteriaSet[]) => { setSets(n); saveCriteriaSets(n); };
  const importCriteria = async (f: File | undefined) => {
    if (!f) return;
    try { const set = parseCriteriaFile(await f.text(), f.name); persistSets([...sets, set]); toast.success(`Loaded ${set.cases.length} load cases from ${f.name}`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not read criteria file"); }
  };

  const persist = (next: LibraryPart[]) => { setCustom(next); saveCustomParts(next); };

  return (
    <div>
      <PageHeader eyebrow="Engineering data" title="Library"
        description="Our own library of cables, loading criteria and parts. Every value shows where it came from; unconfirmed values say 'Datasheet required'." />
      <div className="flex gap-2 mb-4" role="tablist">
        {([["files", "Files"], ["parts", "Parts"], ["cables", "Cables"], ["poles", "Wood poles"], ["criteria", "Loading criteria"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`h-8 px-3 rounded-md text-xs border ${tab === k ? "bg-primary text-primary-foreground border-primary" : "border-border"}`}>{l}</button>
        ))}
      </div>

      {tab === "files" && <LibraryFiles />}

      {tab === "poles" && (
        <div className="space-y-4">
          <Card>
            <div className="text-sm font-semibold mb-1">Load your own wood pole table</div>
            <p className="text-[11px] text-muted-foreground mb-2">Upload a .csv, .xlsx or .json from your own licensed copy of ANSI O5.1 or a supplier datasheet. Columns: species, class, length_ft, top_circumference_in, circumference_6ft_in. Class and length are required; blank values show as "Not provided". Nothing is built in or guessed.</p>
            <input type="file" accept=".csv,.xlsx,.xls,.json" className="text-xs" onChange={(e) => { importPoles(e.target.files?.[0]); e.target.value = ""; }} />
          </Card>
          {poles.length > 0 && (
            <Card>
              <div className="flex justify-between mb-2"><div className="text-sm font-semibold">Your pole table ({poles.length} rows)</div>
                <button className="text-xs text-destructive" onClick={() => persistPoles([])}>Remove all</button></div>
              <div className="overflow-x-auto max-h-96"><table className="w-full text-xs">
                <thead className="text-muted-foreground text-left"><tr><th className="py-1 pr-3">Species</th><th className="pr-3">Class</th><th className="pr-3">Length (ft)</th><th className="pr-3">Top circ. (in)</th><th className="pr-3">Circ. 6 ft from butt (in)</th><th className="pr-3">Source</th><th /></tr></thead>
                <tbody>{poles.map((p) => (<tr key={p.id} className="border-t border-border">
                  {[p.species, p.poleClass, p.length_ft, p.topCircumference_in, p.circumference6ftFromButt_in, p.source].map((v, j) => <td key={j} className="py-1 pr-3">{v ?? "Not provided"}</td>)}
                  <td><button className="text-destructive" onClick={() => persistPoles(poles.filter((x) => x.id !== p.id))}>Remove</button></td>
                </tr>))}</tbody></table></div>
            </Card>)}
        </div>
      )}

      {tab === "cables" && (
        <div className="space-y-4">
        <Card>
          <div className="text-sm font-semibold mb-1">Load your own cable file</div>
          <p className="text-[11px] text-muted-foreground mb-2">Upload a .json or .csv with columns name, material, stranding, codeWord, diameter_in, weight_lb_per_ft, ratedStrength_lb, ampacity_A. Missing values show as "Not provided".</p>
          <input type="file" accept=".json,.csv" className="text-xs" onChange={(e) => { importCables(e.target.files?.[0]); e.target.value = ""; }} />
        </Card>
        {cables.length > 0 && (
          <Card>
            <div className="text-sm font-semibold mb-2">Your cables</div>
            <div className="overflow-x-auto"><table className="w-full text-xs">
              <thead className="text-muted-foreground text-left"><tr><th className="py-1 pr-3">Cable</th><th className="pr-3">Material</th><th className="pr-3">Stranding</th><th className="pr-3">Diameter (in)</th><th className="pr-3">Weight (lb/ft)</th><th className="pr-3">Breaking strength (lb)</th><th className="pr-3">Ampacity (A)</th><th className="pr-3">Source</th><th /></tr></thead>
              <tbody>{cables.map((c) => (<tr key={c.id} className="border-t border-border">
                <td className="py-1 pr-3 font-medium">{c.name}</td>
                {[c.material, c.stranding, c.diameter_in, c.weight_lb_per_ft, c.ratedStrength_lb, c.ampacity_A].map((v, j) => <td key={j} className="pr-3">{v ?? "Not provided"}</td>)}
                <td className="pr-3">{c.source}</td>
                <td><button className="text-destructive" onClick={() => persistCables(cables.filter((x) => x.id !== c.id))}>Remove</button></td>
              </tr>))}</tbody></table></div>
          </Card>)}
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted-foreground text-left"><tr>
                <th className="py-1 pr-3">Cable</th><th className="pr-3">Code word</th><th className="pr-3">Stranding</th>
                <th className="pr-3">Diameter (in)</th><th className="pr-3">Weight (lb/ft)</th><th className="pr-3">Breaking strength (lb)</th><th>Ampacity (A)</th>
              </tr></thead>
              <tbody>{CONDUCTOR_LIBRARY.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="py-1 pr-3 font-medium">{c.id}</td><td className="pr-3">{c.codeWord}</td><td className="pr-3">{c.stranding}</td>
                  <td className="pr-3">{c.diameter_in}</td><td className="pr-3">{c.weight_lb_per_ft}</td><td className="pr-3">{c.ratedStrength_lb.toLocaleString()}</td><td>{c.ampacity_A}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2">Source: ASTM B232 (ACSR) / B231 (AAC) published conductor properties. Confirm ampacity for your ambient conditions.</p>
        </Card>
        </div>
      )}

      {tab === "criteria" && (
        <div className="space-y-4">
        <Card>
          <div className="text-sm font-semibold mb-1">Load your own criteria file</div>
          <p className="text-[11px] text-muted-foreground mb-2">Upload a .json or .csv with columns label, radialIce_in, wind_psf, temperature_F, kConstant_lbft. Missing values show as "Not provided".</p>
          <input type="file" accept=".json,.csv" className="text-xs" onChange={(e) => { importCriteria(e.target.files?.[0]); e.target.value = ""; }} />
        </Card>
        {sets.map((st) => (
          <Card key={st.id}>
            <div className="flex justify-between"><div className="text-sm font-semibold">{st.name}</div>
              <button className="text-xs text-destructive" onClick={() => persistSets(sets.filter((x) => x.id !== st.id))}>Remove</button></div>
            <div className="overflow-x-auto"><table className="w-full text-xs mt-2">
              <thead className="text-muted-foreground text-left"><tr><th className="py-1 pr-3">Case</th><th className="pr-3">Radial ice (in)</th><th className="pr-3">Wind (psf)</th><th className="pr-3">Temp (°F)</th><th>K (lb/ft)</th></tr></thead>
              <tbody>{st.cases.map((c, i) => (<tr key={i} className="border-t border-border">
                <td className="py-1 pr-3 font-medium">{c.label}</td>
                {[c.radialIce_in, c.wind_psf, c.temperature_F, c.kConstant_lbft].map((v, j) => <td key={j} className="pr-3">{v ?? "Not provided"}</td>)}
              </tr>))}</tbody></table></div>
            <p className="text-[11px] text-muted-foreground mt-2">Source: {st.source}</p>
          </Card>))}
        <div className="grid gap-3 md:grid-cols-3">
          {LOAD_CASE_IDS.map((id) => { const lc = NESC_2023_LOAD_CASES[id]; return (
            <Card key={id}>
              <div className="text-sm font-semibold">{lc.label}</div>
              <dl className="text-xs mt-2 grid grid-cols-2 gap-y-1">
                <dt className="text-muted-foreground">Radial ice</dt><dd>{lc.radialIce_in} in</dd>
                <dt className="text-muted-foreground">Wind</dt><dd>{lc.wind_psf} psf</dd>
                <dt className="text-muted-foreground">Temperature</dt><dd>{lc.temperature_F} °F</dd>
                <dt className="text-muted-foreground">K constant</dt><dd>{lc.kConstant_lbft} lb/ft</dd>
              </dl>
              <p className="text-[11px] text-muted-foreground mt-2">Source: {lc.rule}</p>
            </Card>); })}
        </div>
        </div>
      )}

      {tab === "parts" && (
        <div className="space-y-4">
          <AddPartForm onAdd={(p) => { persist([...custom, p]); toast.success(`Added ${p.name}`); }} />
          <PartsTable title="Your company parts" parts={custom} onDelete={(id) => persist(custom.filter((p) => p.id !== id))} />
          <PartsTable title="Manufacturer & standards-based parts" parts={PARTS_LIBRARY} />
        </div>
      )}
    </div>
  );
}

function PartsTable({ title, parts, onDelete }: { title: string; parts: LibraryPart[]; onDelete?: (id: string) => void }) {
  return (
    <Card>
      <div className="text-sm font-semibold mb-2">{title}</div>
      {parts.length === 0 ? <p className="text-xs text-muted-foreground">None yet. Add one above from a manufacturer datasheet.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead className="text-muted-foreground text-left"><tr><th className="py-1 pr-3">Type</th><th className="pr-3">Part</th><th className="pr-3">Key values</th><th className="pr-3">Weight</th><th className="pr-3">Source</th><th /></tr></thead>
          <tbody>{parts.map((p) => (
            <tr key={p.id} className="border-t border-border align-top">
              <td className="py-1 pr-3 capitalize">{p.category}</td>
              <td className="pr-3 font-medium">{p.name}</td>
              <td className="pr-3">{p.specs.map((s) => `${s.label}: ${s.value ?? "Datasheet required"}${s.value != null && s.unit ? ` ${s.unit}` : ""}`).join(" · ")}</td>
              <td className="pr-3">{p.weight_lb == null ? "Datasheet required" : `${p.weight_lb} lb`}</td>
              <td className="pr-3">{p.source.url ? <a href={p.source.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">{p.source.standard}</a> : p.source.standard}</td>
              <td>{onDelete && <button className="text-destructive" onClick={() => onDelete(p.id)}>Delete</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

function AddPartForm({ onAdd }: { onAdd: (p: LibraryPart) => void }) {
  const [category, setCategory] = useState<PartCategory>("insulator");
  const [name, setName] = useState("");
  const [catalog, setCatalog] = useState("");
  const [size, setSize] = useState("");
  const [strength, setStrength] = useState("");
  const [weight, setWeight] = useState("");
  const [source, setSource] = useState("");

  const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const submit = () => {
    if (!name.trim() || !source.trim()) { toast.error("Enter a part name and its source (for example the datasheet)."); return; }
    const sz = num(size), st = num(strength), w = num(weight);
    const props: Record<string, string | number> = {};
    if (category === "crossarm" && sz != null) props.size_ft = sz;
    if (category === "guy") { props.guyWireSize = name.trim(); if (st != null) props.guyRbs_lb = st; }
    if (category === "insulator" && st != null) props.mechanicalRating_lb = st;
    if (catalog.trim()) props.catalogNumber = catalog.trim();
    onAdd({
      id: `custom-${category}-${Date.now().toString(36)}`, category, name: name.trim(), props,
      specs: [
        { label: "Catalog no.", value: catalog.trim() || null },
        { label: category === "crossarm" ? "Length" : "Size", value: sz, unit: category === "crossarm" ? "ft" : "in" },
        { label: "Rated strength", value: st, unit: "lb" },
      ],
      weight_lb: w, source: { standard: source.trim() },
      verification: w != null && st != null ? "standard-published" : "requires-datasheet",
    });
    setName(""); setCatalog(""); setSize(""); setStrength(""); setWeight("");
  };

  return (
    <Card>
      <div className="text-sm font-semibold mb-2">Add a part to your library</div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-[11px]">Type<select className={inputCx} value={category} onChange={(e) => setCategory(e.target.value as PartCategory)}>
          <option value="crossarm">Crossarm</option><option value="insulator">Insulator</option><option value="guy">Guy wire</option></select></label>
        <label className="text-[11px]">Part name<input className={inputCx} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-[11px]">Catalog number<input className={inputCx} value={catalog} onChange={(e) => setCatalog(e.target.value)} /></label>
        <label className="text-[11px]">{category === "crossarm" ? "Length (ft)" : "Size (in)"}<input className={inputCx} inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} /></label>
        <label className="text-[11px]">Rated strength (lb)<input className={inputCx} inputMode="decimal" value={strength} onChange={(e) => setStrength(e.target.value)} /></label>
        <label className="text-[11px]">Weight (lb)<input className={inputCx} inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        <label className="text-[11px] lg:col-span-2">Source (datasheet, standard)<input className={inputCx} value={source} onChange={(e) => setSource(e.target.value)} /></label>
      </div>
      <button onClick={submit} className="mt-3 h-8 px-3 rounded-md bg-primary text-primary-foreground text-xs">Add part</button>
      <p className="text-[11px] text-muted-foreground mt-2">Leave a field empty if you don't have the value — it will show as "Datasheet required", never a guess. Your parts appear in the Library part list in the Pole Designer.</p>
    </Card>
  );
}
