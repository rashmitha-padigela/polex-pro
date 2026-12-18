import { useState } from "react";
import { ArrowLeftRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { profileRoutes } from "@/lib/plan-profile/routes";
import type { SheetData } from "@/lib/plan-profile/model";
import { formatLength, type UnitFormat } from "@/lib/units";

interface Props {
  routes: ReturnType<typeof profileRoutes>;
  activeId: string;
  recordedStations: boolean;
  data: SheetData | null;
  unitFormat: UnitFormat;
  onChange(id: string): void;
}

/** Presentation only: switching delegates to the existing independent-route model. */
export function ProfileAlignmentPicker({ routes, activeId, recordedStations, data, unitFormat, onChange }: Props) {
  const [previousId, setPreviousId] = useState<string | null>(null);
  const choices = [{ id: "all-alignments", label: "Combined (All Alignments)", poleIds: routes.flatMap(r => r.poleIds), issue: null }, ...(recordedStations ? [{ id: "", label: "Recorded alignment", poleIds: [], issue: null }] : []), ...routes];
  const index = choices.findIndex(route => route.id === activeId);
  const previous = choices.find(route => route.id === previousId && route.id !== activeId);
  const choose = (id: string) => {
    if (id === activeId) return;
    setPreviousId(activeId);
    onChange(id);
  };
  const step = (direction: number) => {
    const choice = choices[(index + direction + choices.length) % choices.length];
    if (choice) choose(choice.id);
  };
  const active = choices[index];
  const stations = data?.structures.filter(pole => Number.isFinite(pole.station)).map(pole => pole.station) ?? [];
  const issue = data?.profileIssue ?? active?.issue;
  const stationRange = stations.length && !issue
    ? `STA ${formatLength(Math.min(...stations), unitFormat)} – ${formatLength(Math.max(...stations), unitFormat)}`
    : null;
  const controls = [
    { label: "Previous alignment", icon: ChevronLeft, disabled: choices.length < 2, action: () => step(-1) },
    { label: "Next alignment", icon: ChevronRight, disabled: choices.length < 2, action: () => step(1) },
    { label: previous ? `Compare with ${previous.label}` : "Compare with previous alignment", icon: ArrowLeftRight, disabled: !previous, action: () => { if (previous) choose(previous.id); } },
  ];

  return <section aria-label="Crossing profile alignments" className="border-b border-border bg-background px-2 py-2 text-xs text-foreground">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="font-medium">Profile alignment</span>
      <div className="min-w-0 flex-1 basis-48 sm:max-w-md">
        <Select value={activeId || "recorded-alignment"} onValueChange={value => choose(value === "recorded-alignment" ? "" : value)}>
          <SelectTrigger aria-label="Profile alignment" className="h-8 min-w-0 bg-surface text-xs"><SelectValue>{active?.label}</SelectValue></SelectTrigger>
          <SelectContent className="max-w-[calc(100vw-2rem)]">
            {choices.map((route, i) => <SelectItem key={route.id} value={route.id || "recorded-alignment"} textValue={route.label} className="text-xs">
              <span className="block whitespace-normal break-words font-medium">{route.label}</span>
              <span className="block whitespace-normal text-[11px] text-muted-foreground">
                {route.id ? `${route.poleIds.length} structures · Alignment ${i + 1}${route.issue ? " · Route needs review" : ""}` : "Saved station values"}
              </span>
            </SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <TooltipProvider delayDuration={250}>
        <div className="flex shrink-0 items-center gap-1">
          {controls.map(({ label, icon: Icon, disabled, action }) => <Tooltip key={label}>
            <TooltipTrigger asChild><span className="inline-flex"><Button aria-label={label} variant="outline" size="icon" className="h-8 w-8" disabled={disabled} onClick={action}><Icon /></Button></span></TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>)}
        </div>
      </TooltipProvider>
      <span className="text-muted-foreground">{index + 1} / {choices.length}</span>
    </div>
    <div role="status" aria-live="polite" className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {issue ? <span className="text-destructive">{issue}</span> : <>
        {stationRange && <span className="font-medium text-foreground">{stationRange}</span>}
        <span>{activeId === "all-alignments" ? data?.profileStationing === "recorded" ? "Recorded stationing · all alignments" : "Independent stations per alignment · not a shared corridor axis" : activeId ? "Independent alignment stationing" : "Recorded stationing"}</span>
      </>}
      {activeId && activeId !== "all-alignments" && <span>Other alignments: crossing sections only · no shared chainage</span>}
    </div>
  </section>;
}