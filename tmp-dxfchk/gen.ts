import { buildDxf } from "../src/lib/exporters/dxf";
import type { PoleState, Span, Attachment } from "../src/components/pole-designer/types";

let n = 0;
const att = (kind: any, h: number, name?: string): Attachment => ({
  id: `a${++n}`, kind, name: name ?? kind, heightFromTop: h,
  rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0, props: {},
});
const pole = (i: number): PoleState => ({
  id: `p${i}`, label: `Pole ${i}`, type: "wood", height_ft: 40, poleClass: "3",
  species: "SP", groundEmbed_ft: 6, gpsLat: 37.7749 + i * 0.0005, gpsLng: -122.4194 + i * 0.0006,
  attachments: [att("crossarm", 2), att("insulator", 2.2), att("transformer", 10),
    att("arrester", 5), att("fuse", 6), att("streetlight", 8), att("guy", 12),
    att("riser", 15), att("poletag", 18), att("groundwire", 20)],
  layoutX_ft: i * 150, layoutZ_ft: 0, groundElevation_ft: 100 + i,
});
const poles = [0, 1, 2].map(pole);
const spans: Span[] = [0, 1].map((i) => ({
  id: `s${i}`, fromPoleId: `p${i}`, toPoleId: `p${i + 1}`,
  fromRef: "a2", toRef: "a2", conductorType: "primary", size: "336 ACSR",
  sag_ft: 3, tension_lb: 2000, span_ft: 150, color: "#f00", phase: "A",
}));

for (const layout of ["plan", "elevation"] as const) {
  const txt = buildDxf(poles, spans, { layout, validate: false });
  await Bun.write(`/tmp/dxfchk/${layout}.dxf`, txt);
  console.log(layout, txt.length);
}
