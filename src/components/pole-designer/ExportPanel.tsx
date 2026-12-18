import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface ExportPanelProps {
  sourcePreserved: boolean;
  crs: string;
  symbolScale: number;
  onPplx: () => void;
  onOcalc: () => void;
  onSpida?: () => void;
  onBak?: () => void;
  onPreviewPdf: () => void;
  onPdf: () => void;
  onJson: () => void;
  onDxf: () => void;
  onDwg: () => void;
  onDxfOptions: () => void;
  onNetworkCsv: () => void;
  onNetworkDxf: () => void;
  onShp: () => void;
  onKmz: () => void;
  onImageKmz: () => void;
  onStub: (format: string) => void;
  onAttribution?: () => void;
}

/** Click-open export surface; authoring state and exporters stay in the designer. */
export function ExportPanel(props: ExportPanelProps) {
  const itemClass = "cursor-pointer rounded-none px-3 py-1.5 text-xs leading-4 font-normal";
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-auto gap-1.5 border-border bg-surface px-2.5 py-1 shadow-none data-[state=open]:bg-accent [&_svg]:size-3.5">
          <Download /> Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label="Export Panel"
        align="end"
        side="bottom"
        sideOffset={4}
        collisionPadding={8}
        className="w-[200px] max-w-[calc(100vw-16px)] rounded-md border-border bg-surface px-0 py-1 text-foreground shadow-elevation-2"
      >
        <DropdownMenuItem className={itemClass} onSelect={props.onPplx}>PPLX (native round-trip)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onOcalc}>Engineering PPLX Model (.pplx{props.sourcePreserved ? " · source preserved" : ""})</DropdownMenuItem>
        {props.onSpida && <DropdownMenuItem className={itemClass} onSelect={props.onSpida}>Structural Analysis Exchange (.spida)</DropdownMenuItem>}
        {props.onBak && <DropdownMenuItem className={itemClass} onSelect={props.onBak}>Line Design Backup (.bak)</DropdownMenuItem>}
        <DropdownMenuItem className={itemClass} onSelect={props.onPreviewPdf}>Preview NESC PDF (live)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onPdf}>NESC Pass/Fail PDF</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onJson}>JSON (payload only)</DropdownMenuItem>
        {props.onAttribution && <DropdownMenuItem className={itemClass} onSelect={props.onAttribution}>Standard Network Attribution (.xlsx)</DropdownMenuItem>}
        <DropdownMenuItem className={itemClass} onSelect={props.onDxf}>CAD Drawing (.dxf)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onDwg}>CAD Drawing (.dwg)</DropdownMenuItem>
        <DropdownMenuItem className={`${itemClass} text-[11px] italic text-muted-foreground`} onSelect={props.onDxfOptions}>DXF/DWG options… ({props.crs}, ×{props.symbolScale})</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onNetworkCsv}>Network CSV (poles + routes)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onNetworkDxf}>Network DXF (routes + poles)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onShp}>GIS Shapefile (.shp)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onKmz}>Geographic Network (.kmz)</DropdownMenuItem>
        <DropdownMenuItem className={itemClass} onSelect={props.onImageKmz}>KMZ Image Overlay… (georeferenced)</DropdownMenuItem>
        <DropdownMenuSeparator className="mx-0 my-1 bg-border" />
        <DropdownMenuItem className={`${itemClass} text-muted-foreground`} onSelect={() => props.onStub("Structural Pole Exchange")}>Structural Pole Exchange (.pol) — stub</DropdownMenuItem>
        <DropdownMenuItem className={`${itemClass} text-muted-foreground`} onSelect={() => props.onStub("Structural CAD Exchange")}>Structural CAD Exchange — stub</DropdownMenuItem>
        <DropdownMenuItem className={`${itemClass} text-muted-foreground`} onSelect={() => props.onStub("Pole Network Exchange")}>Pole Network Exchange (.pfng) — stub</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}