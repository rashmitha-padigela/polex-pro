// Structural analysis exchange (.spida JSON) export. Writes only values present
// in the design; missing inputs are omitted and reported, never invented.
import { aboveGroundHeight, type PoleState, type Span } from "@/components/pole-designer/types";

export interface SpidaExportResult { json: string; warnings: string[]; stats: { poles: number; spans: number; attachments: number } }

const m = (ft: number) => Math.round(ft * 0.3048 * 1e4) / 1e4;
const len = (ft: number) => ({ unit: "METRE", value: m(ft) });

export function exportSpidaProject(poles: PoleState[], spans: Span[], projectName = "POLE X PRO project"): SpidaExportResult {
  const warnings: string[] = [];
  let attachments = 0;
  const byId = new Map(poles.map((p) => [p.id, p]));
  const locations = poles.map((p) => {
    if (p.gpsLat == null || p.gpsLng == null) warnings.push(`Pole ${p.label}: no GPS coordinates; exported without geographic position`);
    if (!(p.height_ft > 0)) warnings.push(`Pole ${p.label}: missing pole length`);
    const wires = spans.filter((s) => s.fromPoleId === p.id || s.toPoleId === p.id).map((s) => {
      const other = byId.get(s.fromPoleId === p.id ? s.toPoleId : s.fromPoleId);
      return {
        id: s.id, externalId: s.id, clientItem: { size: s.size ?? s.conductorType },
        usageGroup: s.conductorType, tensionType: "STATIC",
        ...(s.tension_lb > 0 ? { tension: { unit: "POUND_FORCE", value: s.tension_lb } } : {}),
        ...(s.span_ft > 0 ? { spanLength: len(s.span_ft) } : {}),
        ...(other ? { connectionId: other.id, connectionLabel: other.label } : {}),
      };
    });
    const atts = p.attachments.map((a) => { attachments++; return {
      id: a.id, externalId: a.id, type: a.kind, description: a.name,
      ...(p.height_ft > 0 ? { attachmentHeight: len(aboveGroundHeight(p) - a.heightFromTop) } : {}),
      direction: a.rotation_deg,
    }; });
    return {
      id: p.id, label: p.label,
      ...(p.gpsLat != null && p.gpsLng != null ? { geographicCoordinate: { type: "Point", coordinates: [p.gpsLng, p.gpsLat] } } : {}),
      designs: [{
        label: "Design", layerType: "Measured",
        structure: {
          pole: {
            id: p.id, externalId: p.id,
            clientItem: { species: p.species ?? null, classOfPole: p.poleClass ?? null, height: p.height_ft > 0 ? len(p.height_ft) : null, materialCategory: String(p.type).toUpperCase() },
            ...(p.groundEmbed_ft > 0 ? { setDepth: len(p.groundEmbed_ft), agl: len(aboveGroundHeight(p)) } : {}),
            ...(p.groundElevation_ft != null ? { groundElevation: len(p.groundElevation_ft) } : {}),
          },
          wires, equipments: atts,
        },
      }],
    };
  });
  const doc = { label: projectName, schema: "/schema/spidacalc/calc/project.schema", version: 11, engineer: "", date: new Date().toISOString(), leads: [{ label: "Lead 1", locations }] };
  return { json: JSON.stringify(doc, null, 2), warnings, stats: { poles: poles.length, spans: spans.length, attachments } };
}
