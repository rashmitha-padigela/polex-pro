import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CONDUCTOR_LIBRARY } from "@/lib/conductors";
import { hangingIssues, hangingProps, hangingTension, resolveHangingMount, type HangingCable } from "@/lib/pole-design/hanging-cable";
import { aboveGroundHeight, type PoleState } from "./types";
import { selectHangingCable, useSelectedHangingCable } from "./hanging-selection";
import { cn } from "@/lib/utils";
import { crossarmSlotCount } from "@/lib/pole-assembly/mount-geometry";

const inp = "h-7 w-full rounded border border-border bg-background px-1.5 text-[11px]";
const numOrU = (v: string) => (v.trim() === "" ? undefined : Number(v));

export function CableInstallPanel({ pole, poles, onConnect, onChange, hangingOnly = false }: {
  pole: PoleState; poles: PoleState[];
  onConnect?: (targetId: string) => void;
  hangingOnly?: boolean;
  onChange: (cables: HangingCable[]) => void;
}) {
  const others = poles.filter(p => p.id !== pole.id)
    .map(p => ({ p, d: Math.hypot(p.layoutX_ft - pole.layoutX_ft, (p.layoutZ_ft ?? 0) - (pole.layoutZ_ft ?? 0)) }))
    .sort((a, b) => a.d - b.d);
  const [target, setTarget] = useState("");
  const cables = pole.hangingCables ?? [];
  const selected = useSelectedHangingCable();
  const above = aboveGroundHeight(pole);
  const set = (id: string, patch: Partial<HangingCable>) => onChange(cables.map(c => (c.id === id ? { ...c, ...patch } : c)));
  const add = () => onChange([...cables, { id: crypto.randomUUID(), label: `Cable ${cables.length + 1}`, mode: "span", size: CONDUCTOR_LIBRARY[0].id, distance_ft: 100, heightFromTop_ft: Math.min(2, Math.max(0, above - 1)), direction_deg: 0, sag_ft: 2 }]);
  const move = (c: HangingCable, d: Partial<Record<"dir" | "h" | "len", number>>) => set(c.id, {
    direction_deg: (((c.direction_deg + (d.dir ?? 0)) % 360) + 360) % 360,
    ...(c.mountRef ? { belowMount_ft: Math.max(0, (c.belowMount_ft ?? 0) + (d.h ?? 0)) } : { heightFromTop_ft: Math.min(Math.max(0, above), Math.max(0, c.heightFromTop_ft + (d.h ?? 0))) }),
    distance_ft: Math.max(1, c.distance_ft + (d.len ?? 0)),
  });
  return (
    <details className="mt-3 rounded-md border border-border bg-card/60" open>
      <summary className="cursor-pointer px-2 py-1.5 text-xs font-semibold">{hangingOnly ? "Hanging Conductors" : "Cable Installation"}</summary>
      <div className="space-y-3 px-2 pb-2 text-[11px]">
        {!hangingOnly && onConnect && <div className="space-y-1">
          <div className="font-semibold">Connect to another pole</div>
          {others.length ? (
            <div className="flex gap-1">
              <select aria-label="Pole to connect" className={inp} value={target || others[0].p.id} onChange={e => setTarget(e.target.value)}>
                {others.map(({ p, d }) => <option key={p.id} value={p.id}>{p.label} · {d.toFixed(0)} ft</option>)}
              </select>
              <Button size="sm" className="h-7" onClick={() => onConnect(target || others[0].p.id)}>Connect</Button>
            </div>
          ) : <p className="text-muted-foreground">No other pole available — use a hanging cable below. No extra pole is needed.</p>}
        </div>}
        <div className="space-y-2">
          <div className="flex items-center justify-between"><span className="font-semibold">Hanging cables (this pole only)</span><Button size="sm" variant="outline" className="h-7" onClick={add}>Add hanging conductor</Button></div>
          {cables.map(c => {
            const r = resolveHangingMount(c, pole.attachments), p = hangingProps(r), why = hangingIssues(r, above), T = p ? hangingTension(c, p.weight) : null;
            return (
              <div key={c.id} id={`hanging-row-${c.id}`} onClick={() => selectHangingCable(c.id)} className={cn("space-y-1 rounded border p-1.5", selected === c.id ? "border-primary ring-1 ring-primary" : "border-border")}>
                <div className="grid grid-cols-2 gap-1">
                  <label>Name<input className={inp} value={c.label} onChange={e => set(c.id, { label: e.target.value })} /></label>
                  <label>Installation<select className={inp} value={c.mode} onChange={e => set(c.id, { mode: e.target.value as HangingCable["mode"] })}><option value="span">To remote support</option><option value="drop">Free hanging drop</option></select></label>
                  <label>Cable type<select className={inp} value={c.size} onChange={e => set(c.id, { size: e.target.value })}>{CONDUCTOR_LIBRARY.map(s => <option key={s.id} value={s.id}>{s.id}</option>)}<option value="custom">Custom…</option></select></label>
                  <label>{c.mode === "drop" ? "Hanging length (ft)" : "Distance (ft)"}<input type="number" className={inp} value={Number.isFinite(c.distance_ft) ? c.distance_ft : ""} onChange={e => set(c.id, { distance_ft: numOrU(e.target.value) ?? NaN })} /></label>
                  <label>Hang from<select aria-label="Hang from" className={inp} value={c.mountRef ?? ""} onChange={e => set(c.id, { mountRef: e.target.value || undefined, belowMount_ft: e.target.value ? (c.belowMount_ft ?? 0) : undefined })}>
                    <option value="">Pole face</option>
                    {pole.attachments.filter(a => a.kind === "crossarm").flatMap(a => { const n = crossarmSlotCount(a); return Array.from({ length: n }, (_, i) => <option key={`${a.id}-${i}`} value={`arm:${a.id}:${i}`}>{a.name} · slot {i + 1} @ {a.heightFromTop} ft</option>); })}
                    {pole.attachments.filter(a => a.kind === "insulator").map(a => <option key={a.id} value={`ins:${a.id}`}>{a.name} @ {a.heightFromTop} ft</option>)}
                  </select></label>
                  {c.mountRef
                    ? <label>Extra drop below mount (ft)<input type="number" min={0} className={inp} value={c.belowMount_ft ?? 0} onChange={e => set(c.id, { belowMount_ft: Math.max(0, Number(e.target.value) || 0) })} /></label>
                    : <label>Attach below top (ft)<input type="number" className={inp} value={c.heightFromTop_ft} onChange={e => set(c.id, { heightFromTop_ft: Number(e.target.value) })} /></label>}
                  {c.mountRef && <p className="col-span-2 text-muted-foreground">Effective height: {Number.isFinite(r.heightFromTop_ft) ? `${r.heightFromTop_ft.toFixed(2)} ft below top` : "mount missing"}</p>}
                  {c.mode === "span" && <>
                    <label>Direction (°)<input type="number" className={inp} value={c.direction_deg} onChange={e => set(c.id, { direction_deg: Number(e.target.value) })} /></label>
                    <label>Sag (ft)<input type="number" className={inp} value={c.sag_ft ?? ""} onChange={e => set(c.id, { sag_ft: numOrU(e.target.value) })} /></label>
                    <label>Tension (lb, blank = from sag)<input type="number" className={inp} value={c.tension_lb ?? ""} onChange={e => set(c.id, { tension_lb: numOrU(e.target.value) })} /></label>
                  </>}
                  {c.size === "custom" && <>
                    <label>Weight (lb/ft)<input type="number" className={inp} value={c.weight_lb_per_ft ?? ""} onChange={e => set(c.id, { weight_lb_per_ft: numOrU(e.target.value) })} /></label>
                    <label>Diameter (in)<input type="number" className={inp} value={c.diameter_in ?? ""} onChange={e => set(c.id, { diameter_in: numOrU(e.target.value) })} /></label>
                    <label>Rated strength (lb)<input type="number" className={inp} value={c.ratedStrength_lb ?? ""} onChange={e => set(c.id, { ratedStrength_lb: numOrU(e.target.value) })} /></label>
                  </>}
                  <label className="col-span-2">Installation notes<input className={inp} value={c.notes ?? ""} onChange={e => set(c.id, { notes: e.target.value })} /></label>
                </div>
                {p && Number.isFinite(c.distance_ft) && <p className="text-muted-foreground">Bare weight on pole {(p.weight * (c.mode === "span" ? c.distance_ft / 2 : c.distance_ft)).toFixed(1)} lb · tension {T === null ? "—" : `${T.toFixed(0)} lb`}</p>}
                {why.length > 0 && <p className="text-destructive">FAIL · missing or invalid: {why.join("; ")}</p>}
                <div className="flex flex-wrap gap-1" aria-label="Move conductor">
                  {c.mode === "span" && <><Button size="sm" variant="outline" className="h-6 px-1.5" onClick={() => move(c, { dir: -15 })}>⟲ 15°</Button><Button size="sm" variant="outline" className="h-6 px-1.5" onClick={() => move(c, { dir: 15 })}>⟳ 15°</Button></>}
                  <Button size="sm" variant="outline" className="h-6 px-1.5" onClick={() => move(c, { h: -1 })}>Up 1 ft</Button>
                  <Button size="sm" variant="outline" className="h-6 px-1.5" onClick={() => move(c, { h: 1 })}>Down 1 ft</Button>
                  <Button size="sm" variant="outline" className="h-6 px-1.5" onClick={() => move(c, { len: -5 })}>−5 ft</Button>
                  <Button size="sm" variant="outline" className="h-6 px-1.5" onClick={() => move(c, { len: 5 })}>+5 ft</Button>
                  <Button size="sm" variant="ghost" className="h-6 text-destructive" onClick={(e) => { e.stopPropagation(); if (selected === c.id) selectHangingCable(null); onChange(cables.filter(x => x.id !== c.id)); }}>Remove</Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
