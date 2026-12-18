import { findPart, partProps, partsFor, type PartCategory } from "@/lib/parts-library";

export function PartPicker({ category, partId, onApply }: {
  category: PartCategory;
  partId?: string;
  onApply: (props: Record<string, string | number>, name: string) => void;
}) {
  const parts = partsFor(category);
  const sel = findPart(partId);
  return (
    <div className="rounded-md border border-border bg-muted/40 p-2 space-y-1.5">
      <label className="block text-[10px] uppercase tracking-wide text-muted-foreground">Library part</label>
      <select
        aria-label="Library part"
        value={sel?.id ?? ""}
        onChange={(e) => { const p = findPart(e.target.value); if (p) onApply(partProps(p), p.name); }}
        className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
      >
        <option value="">— Custom / not from library —</option>
        {parts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {sel && (
        <div className="text-[10px] space-y-0.5">
          {sel.specs.map((s) => (
            <div key={s.label} className="flex justify-between gap-2">
              <span className="text-muted-foreground">{s.label}</span>
              <span className="font-mono">{s.value === null ? "Datasheet required" : `${s.value}${s.unit ? ` ${s.unit}` : ""}`}</span>
            </div>
          ))}
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Weight</span>
            <span className="font-mono">{sel.weight_lb === null ? "Datasheet required" : `${sel.weight_lb} lb`}</span>
          </div>
          <div className="text-muted-foreground pt-1">Source: {sel.source.url ? <a href={sel.source.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">{sel.source.standard}</a> : sel.source.standard}{sel.source.note ? ` — ${sel.source.note}` : ""}</div>
          {sel.verification === "manufacturer-published" && (
            <div className="text-muted-foreground">Published dimensions; contour and fittings schematic. Confirm application with the supplier.</div>
          )}
          {sel.verification === "manufacturer-published" && sel.specs.some(s => s.label === "Shed diameter" && s.value === null) && (
            <div className="text-destructive">Shed diameter not published in this source. Enter a verified diameter to display the body.</div>
          )}
          {sel.verification === "requires-datasheet" && (
            <div className="text-destructive">Confirm against the supplier datasheet before construction use.</div>
          )}
        </div>
      )}
    </div>
  );
}
