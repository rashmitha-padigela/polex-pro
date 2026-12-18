// LiDAR Classifications: built from the classification codes actually stored in
// the loaded files. Visibility and colours are display-only; points and codes
// are never changed.

import { useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { setClassHidden, setClassMapping, setClassStyle, toggleDataset, updateSettings, usePointCloud, type Dataset } from "@/lib/pointcloud/store";
import { DERIVED_BASE, PRESETS, asprsClass, countKeys, defaultColor, keyLabel, type MappableCategory, type PresetId } from "@/lib/pointcloud/classes";
import { parseFeaFile } from "@/lib/pointcloud/feature-codes";
import { AutoClassifySection } from "./AutoClassifySection";
import { PoleVisualizationPanel } from "./PoleVisualizationPanel";
import { downloadBlob, writeCsv, writeLas } from "@/lib/pointcloud/export-las";

const MAP_OPTIONS: MappableCategory[] = ["ground", "pole", "cable", "vegetation", "building", "noise", "other"];
const SCHEMES_KEY = "lidar-color-schemes";
type Scheme = Record<number, { color?: string; label?: string }>;
const loadSchemes = (): Record<string, Scheme> => { try { return JSON.parse(localStorage.getItem(SCHEMES_KEY) ?? "{}"); } catch { return {}; } };

function classStats(datasets: Dataset[], key: number) {
  let n = 0; const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const d of datasets) for (let i = 0; i < d.count; i++) {
    const k = d.cls ? d.cls[i] : DERIVED_BASE + d.cat[i];
    if (k !== key) continue;
    n++;
    const x = d.origin[0] + d.pos[i * 3], y = d.origin[1] + d.pos[i * 3 + 1], z = d.origin[2] + d.pos[i * 3 + 2];
    if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x; if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
    if (z < b.minZ) b.minZ = z; if (z > b.maxZ) b.maxZ = z;
  }
  return { n, b };
}

export function ClassificationPanel() {
  const s = usePointCloud();
  const set = s.settings;
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [schemes, setSchemes] = useState<Record<string, Scheme>>(() => (typeof window === "undefined" ? {} : loadSchemes()));
  const feaRef = useRef<HTMLInputElement>(null);

  const perDs = useMemo(() => s.datasets.map((d) => ({ d, counts: countKeys(d.cls, d.cat) })), [s.datasets]);
  const rows = useMemo(() => {
    const m = new Map<number, { count: number; formats: Set<number | undefined>; datasets: string[] }>();
    for (const { d, counts } of perDs) for (const [k, c] of counts) {
      const r = m.get(k) ?? { count: 0, formats: new Set(), datasets: [] };
      r.count += c; r.formats.add(d.pointFormat); r.datasets.push(d.name); m.set(k, r);
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [perDs]);
  const stats = useMemo(() => (set.classSelected == null ? null : classStats(s.datasets, set.classSelected)), [s.datasets, set.classSelected]);
  const total = rows.reduce((a, [, r]) => a + r.count, 0);
  const present = rows.map(([k]) => k);
  const hidden = new Set(set.classHidden);
  if (!s.datasets.length) return null;

  const preset = (id: PresetId) => {
    const p = PRESETS[id]; const want = p.codes.filter((c) => present.includes(c));
    const missing = p.codes.filter((c) => !present.includes(c));
    setClassHidden(present.filter((k) => !want.includes(k as never)));
    const extra = id === "tower" ? " Tower points are not assumed to be utility poles." : "";
    setNote(want.length ? (missing.length ? `${p.label}: codes ${missing.join(", ")} not present in the data.${extra}` : `${p.label} shown.${extra}`) : `${p.label}: none of codes ${p.codes.join(", ")} exist in the loaded data — nothing to show.`);
  };
  const nameFor = (k: number, formats: Set<number | undefined>) => {
    if (k >= DERIVED_BASE) return keyLabel(k);
    const names = [...new Set([...formats].map((f) => asprsClass(k, f).name))];
    return names.length > 1 ? `${names.join(" / ")} (meaning differs by file format)` : names[0];
  };
  const saveScheme = () => {
    const name = window.prompt("Name for this colour scheme:")?.trim(); if (!name) return;
    const next = { ...schemes, [name]: set.classStyle }; setSchemes(next); localStorage.setItem(SCHEMES_KEY, JSON.stringify(next));
    setNote(`Colour scheme "${name}" saved in this browser.`);
  };
  const importFea = async (f: File) => {
    try {
      const codes = parseFeaFile(await f.text());
      const style = { ...set.classStyle }; let applied = 0;
      for (const c of codes) if (c.code < DERIVED_BASE && present.includes(c.code)) { style[c.code] = { ...style[c.code], label: `${c.name} (feature code ${c.code})` }; applied++; }
      updateSettings({ classStyle: style });
      setNote(`${codes.length} feature codes read from ${f.name}; ${applied} match codes in the loaded points and were used as names. Codes are not reassigned.`);
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)); }
  };
  const exportStats = () => {
    const out = rows.map(([k, r]) => ({ code: k < DERIVED_BASE ? k : null, name: set.classStyle[k]?.label ?? nameFor(k, r.formats), color: set.classStyle[k]?.color ?? defaultColor(k), points: r.count, percent: +((r.count / total) * 100).toFixed(3) }));
    downloadBlob(new Blob([JSON.stringify({ datasets: s.datasets.map((d) => ({ name: d.name, pointsInFile: d.sourceCount, pointsKept: d.count, lasVersion: d.lasVersion, pointFormat: d.pointFormat, classificationSource: d.classificationSource })), classes: out }, null, 2)], { type: "application/json" }), "classification-statistics.json");
  };
  const btn = "h-6 px-1.5 rounded border border-border hover:bg-accent";

  return (
    <div className="rounded border border-border p-2 space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="font-semibold">LiDAR Classifications</span>
        <select value={set.colorBy} onChange={(e) => updateSettings({ colorBy: e.target.value as "class" | "elevation" })} className="h-6 rounded border border-border bg-background">
          <option value="class">Colour by classification</option><option value="elevation">Colour by elevation</option>
        </select>
      </div>
      {perDs.map(({ d }) => (
        <div key={d.id} className="flex items-center gap-1 text-muted-foreground">
          <input type="checkbox" checked={d.visible} onChange={() => toggleDataset(d.id)} />
          <span className="truncate flex-1" title={d.name}>{d.name}</span>
          <span>{d.cls ? `LAS ${d.lasVersion ?? "?"} · format ${d.pointFormat ?? "?"}` : <span className="text-warning-foreground">No classification codes in file</span>}</span>
          <button className={btn} title="Save as LAS 1.4 with original coordinates and codes" onClick={() => downloadBlob(writeLas(d), d.name.replace(/\.(las|laz|xyz|txt|csv)$/i, "") + "-classified.las")}>LAS</button>
          <button className={btn} onClick={() => downloadBlob(writeCsv(d), d.name.replace(/\.\w+$/, "") + "-points.csv")}>CSV</button>
        </div>
      ))}
      <label className="flex items-center gap-2 text-muted-foreground">Point size
        <input type="range" min={1} max={8} step={0.5} value={set.pointSize} onChange={(e) => updateSettings({ pointSize: +e.target.value })} className="flex-1" />
        <span className="tabular-nums w-6">{set.pointSize}</span>
      </label>
      <div className="flex flex-wrap gap-1">
        <button className={btn} onClick={() => { setClassHidden([]); setNote(null); }}>Show All</button>
        <button className={btn} onClick={() => { setClassHidden(present); setNote(null); }}>Hide All</button>
        {(Object.keys(PRESETS) as PresetId[]).map((id) => <button key={id} className={btn} onClick={() => preset(id)}>{PRESETS[id].label}</button>)}
        <button className={btn} onClick={() => { setClassHidden([]); updateSettings({ classStyle: {}, classSelected: null }); setNote("Visibility and colours reset."); }}>Reset</button>
      </div>
      <div className="flex flex-wrap gap-1">
        <button className={btn} onClick={saveScheme}>Save colours</button>
        {Object.keys(schemes).length > 0 && (
          <select value="" onChange={(e) => { const sc = schemes[e.target.value]; if (sc) { updateSettings({ classStyle: sc }); setNote(`Colour scheme "${e.target.value}" restored.`); } }} className="h-6 rounded border border-border bg-background">
            <option value="">Restore colours…</option>
            {Object.keys(schemes).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
        <button className={btn} onClick={() => feaRef.current?.click()} title="Load survey feature code classification file">Load Feature Code Library (.fea)</button>
        <input ref={feaRef} type="file" accept=".fea" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFea(f); e.target.value = ""; }} />
        <button className={btn} onClick={exportStats}>Statistics JSON</button>
      </div>
      <AutoClassifySection />
      <PoleVisualizationPanel />
      {note && <div className="text-warning-foreground">{note}</div>}
      <ul className="space-y-0.5 max-h-72 overflow-auto">
        {rows.map(([k, r]) => {
          const st = set.classStyle[k] ?? {};
          const on = !hidden.has(k);
          const label = st.label ?? nameFor(k, r.formats);
          const selected = set.classSelected === k;
          return (
            <li key={k} className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded py-0.5", !on && "opacity-50", selected && "bg-accent")}>
              <input type="checkbox" checked={on} aria-label={`Show ${label}`} onChange={() => setClassHidden(on ? [...set.classHidden, k] : set.classHidden.filter((x) => x !== k))} />
              <input type="color" value={st.color ?? defaultColor(k)} onChange={(e) => setClassStyle(k, { color: e.target.value })} className="w-4 h-4 p-0 border-0 bg-transparent" title="Class colour" />
              {st.color && <button className="text-muted-foreground" title="Reset to default colour" onClick={() => setClassStyle(k, { color: undefined })}>↺</button>}
              <span className="font-mono w-8 shrink-0">{k >= DERIVED_BASE ? "—" : k}</span>
              {editing === k ? (
                <input autoFocus defaultValue={st.label ?? ""} placeholder={nameFor(k, r.formats)} className="h-5 flex-1 rounded border border-border bg-background px-1"
                  onBlur={(e) => { setClassStyle(k, { label: e.target.value.trim() }); setEditing(null); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
              ) : <button className="flex-1 min-w-0 break-words text-left leading-tight" title={`Code ${k >= DERIVED_BASE ? "—" : k}: ${label} · ${r.datasets.join(", ")} · click to highlight, double-click to rename`} onClick={() => updateSettings({ classSelected: selected ? null : k })} onDoubleClick={() => setEditing(k)}>{label}</button>}
              <span className="basis-full h-0" />
              <span className="w-[4.5rem] shrink-0" />
              <button className="text-muted-foreground hover:text-foreground" title="Show only this class" onClick={() => { setClassHidden(present.filter((x) => x !== k)); setNote(`Isolated: ${label}.`); }}>only</button>
              <span className="tabular-nums text-muted-foreground">{r.count.toLocaleString()} · {((r.count / total) * 100).toFixed(1)}%</span>
              {k < DERIVED_BASE && (
                <select value={set.classMap[k] ?? ""} title="Use this code in analysis as…" onChange={(e) => setClassMapping(k, (e.target.value || null) as MappableCategory | null)} className="h-5 rounded border border-border bg-background">
                  <option value="">standard</option>
                  {MAP_OPTIONS.map((o) => <option key={o} value={o}>as {o}</option>)}
                </select>
              )}
            </li>
          );
        })}
      </ul>
      <ClassLegend rows={rows.map(([k, r]) => ({ k, label: set.classStyle[k]?.label ?? nameFor(k, r.formats), std: k >= DERIVED_BASE ? keyLabel(k) : nameFor(k, r.formats), color: set.classStyle[k]?.color ?? defaultColor(k) }))} />
      {stats && stats.n > 0 && (
        <div className="rounded bg-muted/50 p-1.5 tabular-nums">
          <div className="font-semibold">Selected class: {stats.n.toLocaleString()} points ({((stats.n / total) * 100).toFixed(2)}%)</div>
          <div>Elevation {stats.b.minZ.toFixed(2)} – {stats.b.maxZ.toFixed(2)} ({set.units})</div>
          <div>X {stats.b.minX.toFixed(2)} – {stats.b.maxX.toFixed(2)} · Y {stats.b.minY.toFixed(2)} – {stats.b.maxY.toFixed(2)}</div>
          <div className="text-muted-foreground">Other classes are dimmed in the view. Confidence is not available — codes come from the file.</div>
        </div>
      )}
      <div className="text-muted-foreground">Counts come from the classification field of the points kept for analysis. Hiding a class only hides it in the view; the Ground Elevation surface has its own switch. "as …" changes how a code is used in ground and clearance analysis. LAS/CSV exports contain the points kept for analysis.</div>
    </div>
  );
}

function ClassLegend({ rows }: { rows: { k: number; label: string; std: string; color: string }[] }) {
  const [q, setQ] = useState(""); const [open, setOpen] = useState(false);
  const t = q.trim().toLowerCase();
  const list = rows.filter((r) => !t || String(r.k).includes(t) || r.label.toLowerCase().includes(t) || r.std.toLowerCase().includes(t));
  return (
    <div className="rounded border border-border p-1.5">
      <button className="font-semibold w-full text-left" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Classification legend</button>
      {open && (
        <div className="space-y-1 mt-1">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or name" className="h-6 w-full rounded border border-border bg-background px-1" />
          <table className="w-full">
            <thead><tr className="text-muted-foreground text-left"><th className="w-6"></th><th className="w-10">Code</th><th>Full name</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.k} className="align-top">
                  <td><span className="inline-block w-3 h-3 rounded-sm border border-border" style={{ background: r.color }} /></td>
                  <td className="font-mono">{r.k >= DERIVED_BASE ? "—" : r.k}</td>
                  <td className="break-words">{r.label}{r.label !== r.std && <div className="text-muted-foreground">Standard: {r.std}</div>}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={3} className="text-muted-foreground">No match.</td></tr>}
            </tbody>
          </table>
          <div className="text-muted-foreground">Names come from the ASPRS LAS class list for each file's point format, or from a loaded .fea file / your own rename. Codes without a standard name are shown by number and can be renamed (double-click in the list).</div>
        </div>
      )}
    </div>
  );
}
