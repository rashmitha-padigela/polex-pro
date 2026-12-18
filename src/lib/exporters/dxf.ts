// AutoCAD-conformant DXF 2013 (AC1027) ASCII writer.
//
// Emits a professional utility CAD drawing:
//   • Every equipment symbol is defined ONCE as an AutoCAD BLOCK and placed
//     with an INSERT entity (block reference) at the correct insertion point,
//     scale, and rotation — never exploded geometry.
//   • Every pole-mounted feature snaps to the pole edge along its mount-side
//     vector plus a symbol-specific radial standoff.
//   • Text is routed through the shared collision resolver (labelLayout.ts)
//     so no label overlaps another label, a symbol, a conductor, or a pole.
//     Leader lines are added automatically whenever a label had to move.
//   • Text color inherits its feature's layer color (group 62 on each TEXT).
//
// Required layers: POLES, CROSS_ARMS, TRANSFORMERS, GUY_ANCHORS, EQUIPMENT,
// STRUCTURES, CONDUCTORS, INSULATORS, TEXT, DIMENSIONS, GROUND.

import type { Attachment, AttachmentKind, MountSide, PoleState, Span } from "@/components/pole-designer/types";
import { guyGeometry, guyDescription } from "@/lib/pole-assembly/guy-anchor";
import { aboveGroundHeight } from "@/components/pole-designer/types";
import { effectiveAttachments } from "./scene-geometry";
import { resolveCrossarmFrame } from "@/lib/pole-assembly/mount-geometry";
import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import { findCrs, projectFromWgs84 } from "@/lib/coordinate-systems";
import { getBuiltInRecord } from "@/lib/crs/built-in-catalog";
import { loadProjectCrsConfig } from "@/lib/crs/persistence";
import { isUsSurveyFootUnit } from "@/lib/crs/units";
import { resolveLabelLayout, type LabelBox } from "@/components/pole-designer/labelLayout";
import { validateDxfText, formatDxfIssues, type DxfValidationReport } from "./dxf-validate";

export { validateDxfText, repairDxfText, formatDxfIssues } from "./dxf-validate";
export type { DxfValidationReport, DxfIssue, DxfRepairResult } from "./dxf-validate";


type Pair = [number, string | number];

// -------- layer palette (AutoCAD Color Index) -------------------------------

const AC_COLORS: Record<string, number> = {
  POLES: 7,                 // white/black — dense trunk
  CROSS_ARMS: 3,            // green
  TRANSFORMERS: 6,          // magenta
  FUSE: 2,                  // yellow
  LIGHTNING_ARRESTER: 1,    // red
  STREET_LIGHT: 51,         // amber
  GUY_ANCHORS: 30,          // orange
  EQUIPMENT: 42,            // ochre — generic
  STRUCTURES: 8,            // grey — RMU, JB, DP
  INSULATORS: 4,            // cyan
  CONDUCTORS: 250,          // dark red baseline (per-conductor overrides)
  TEXT: 7,                  // default; overridden per label
  DIMENSIONS: 5,            // blue leader lines
  GROUND: 8,                // grey baseline
  JUMPERS: 30,              // orange — equipment interconnect jumpers
  TERMINALS: 2,             // yellow — named connection points
  ANNOTATION: 7,            // general annotation
};



const CONDUCTOR_COLOR: Record<Span["conductorType"], number> = {
  primary: 1,
  secondary: 5,
  neutral: 7,
  communication: 4,
  transmission: 1,
};

// Symbol reference size (feet) — INSERT scale multiplies these.
const SZ = {
  poleRadius: 1.0,
  transformer: 1.6,
  guyAnchor: 0.9,
  fuse: 0.9,
  arrester: 0.75,
  regulator: 1.2,
  streetlightArm: 3.0,
  streetlightHead: 0.7,
  riser: 0.6,
  insulator: 0.35,
  bolt: 0.3,
  abSwitch: 0.9,
  goabSwitch: 1.0,
  rmu: 1.4,
  junctionBox: 0.6,
  service: 0.5,
  earthing: 0.7,
  dpStructure: 1.1,
  staySet: 0.9,
  labelSize: 1.2,
  equipLabelSize: 0.6,
};

// -------- low-level DXF helpers --------------------------------------------

function p(...xs: Pair[]): string {
  return xs.map(([c, v]) => `${c}\n${v}`).join("\n");
}

class HandleGen {
  private n = 0x100;
  next(): string { this.n += 1; return this.n.toString(16).toUpperCase(); }
  peek(): string { return this.n.toString(16).toUpperCase(); }
}

interface EntityCtx { h: HandleGen; owner: string }

function ent(type: string, ctx: EntityCtx, layer: string, extra: string, color?: number): string {
  const colorPair = color != null ? p([62, color]) + "\n" : "";
  return [
    p([0, type], [5, ctx.h.next()], [330, ctx.owner], [100, "AcDbEntity"], [8, layer]),
    colorPair + extra,
  ].join("\n");
}

function circle(ctx: EntityCtx, layer: string, x: number, y: number, r: number, color?: number): string {
  return ent("CIRCLE", ctx, layer,
    p([100, "AcDbCircle"], [10, x], [20, y], [30, 0], [40, r]), color);
}
function line(ctx: EntityCtx, layer: string, x1: number, y1: number, x2: number, y2: number, color?: number): string {
  return ent("LINE", ctx, layer,
    p([100, "AcDbLine"], [10, x1], [20, y1], [30, 0], [11, x2], [21, y2], [31, 0]), color);
}
function lwpolyline(ctx: EntityCtx, layer: string, pts: Array<[number, number]>, opts: { closed?: boolean; color?: number; width?: number } = {}): string {
  const { closed = false, color, width = 0 } = opts;
  const header = ent("LWPOLYLINE", ctx, layer,
    p([100, "AcDbPolyline"], [90, pts.length], [70, closed ? 1 : 0], [43, width]), color);
  const verts = pts.map(([x, y]) => p([10, x], [20, y])).join("\n");
  return `${header}\n${verts}`;
}
function solid(ctx: EntityCtx, layer: string, a: [number, number], b: [number, number], c: [number, number], d?: [number, number], color?: number): string {
  const q = d ?? c;
  // SOLID vertex order is a "bowtie": 1,2,4,3
  return ent("SOLID", ctx, layer,
    p([100, "AcDbTrace"],
      [10, a[0]], [20, a[1]], [30, 0],
      [11, b[0]], [21, b[1]], [31, 0],
      [12, q[0]], [22, q[1]], [32, 0],
      [13, c[0]], [23, c[1]], [33, 0]), color);
}
function mtext(ctx: EntityCtx, layer: string, x: number, y: number, h: number, s: string, color?: number, width?: number): string {
  const safe = String(s).replace(/[\r\n]/g, " ").replace(/\\/g, "\\\\");
  // Reference width must match the box the layout engine reserved, otherwise
  // AutoCAD wraps the text differently and labels visually collide.
  const refWidth = width && width > 0 ? width : Math.max(h * 2, safe.length * h * 0.6);
  return ent("MTEXT", ctx, layer,
    p([100, "AcDbMText"], [10, x], [20, y], [30, 0], [40, h], [41, refWidth],
      [71, 7], [72, 5], [1, safe], [7, "STANDARD"]), color);
}

// -------- BLOCK definition helpers ------------------------------------------
//
// Each block is defined at unit reference size around origin (0,0) and inserted
// with a scale factor. The block name (`BLK_*`) matches the equipment kind or
// role. Block-record handles are allocated up front and referenced by BLOCK
// and INSERT (via block name lookup at AutoCAD load).
//
// Every custom block also carries a standard set of AutoCAD ATTRIBUTE
// DEFINITIONS (ATTDEF) — FEATURE_ID, TYPE, LAYER, ROTATION, SCALE, X, Y — so
// each INSERT carries structured metadata that AutoCAD's Properties palette
// (and any downstream automation) can read without re-parsing the drawing.

interface BlockAttdef {
  tag: string;        // uppercase, no spaces (AutoCAD requirement)
  prompt: string;
  defaultValue: string;
  offsetX: number;    // relative to block insertion point
  offsetY: number;
  height: number;
  invisible?: boolean;
}

interface BlockDef {
  name: string;
  entities: (bctx: EntityCtx) => string[]; // drawn relative to (0,0)
  layer: string;                            // default layer
  recordHandle: string;
  attdefs: BlockAttdef[];
}

/** Attributes carried by every equipment block (all invisible in the drawing). */
const STANDARD_ATTDEFS: BlockAttdef[] = [
  { tag: "FEATURE_ID",        prompt: "Feature ID",        defaultValue: "",  offsetX: 0, offsetY: -1.6, height: 0.15, invisible: true },
  { tag: "BLOCK_NAME",        prompt: "Block",             defaultValue: "",  offsetX: 0, offsetY: -1.7, height: 0.15, invisible: true },
  { tag: "TYPE",              prompt: "Equipment",         defaultValue: "",  offsetX: 0, offsetY: -1.8, height: 0.15, invisible: true },
  { tag: "EQUIPMENT_TYPE",    prompt: "Equipment type",    defaultValue: "",  offsetX: 0, offsetY: -1.9, height: 0.15, invisible: true },
  { tag: "LAYER",             prompt: "Layer",             defaultValue: "",  offsetX: 0, offsetY: -2.0, height: 0.15, invisible: true },
  { tag: "POLE_NUMBER",       prompt: "Pole number",       defaultValue: "",  offsetX: 0, offsetY: -2.1, height: 0.15, invisible: true },
  { tag: "ROTATION",          prompt: "Rotation",          defaultValue: "0", offsetX: 0, offsetY: -2.2, height: 0.15, invisible: true },
  { tag: "STATUS",            prompt: "Status",            defaultValue: "EXISTING", offsetX: 0, offsetY: -2.3, height: 0.15, invisible: true },
  { tag: "SCALE",             prompt: "Scale",             defaultValue: "1", offsetX: 0, offsetY: -2.4, height: 0.15, invisible: true },
  { tag: "INSTALLATION_TYPE", prompt: "Installation type", defaultValue: "POLE_MOUNTED", offsetX: 0, offsetY: -2.5, height: 0.15, invisible: true },
  { tag: "COORD_X",           prompt: "X",                 defaultValue: "0", offsetX: 0, offsetY: -2.6, height: 0.15, invisible: true },
  { tag: "COORD_Y",           prompt: "Y",                 defaultValue: "0", offsetX: 0, offsetY: -2.8, height: 0.15, invisible: true },
];

/**
 * Named connection (snap) points per block, in block reference units around
 * the insertion point. These are the electrically meaningful terminals a
 * conductor, jumper, or ground lead must attach to. `buildDxf` rotates and
 * scales them with the INSERT so every cable lands exactly on hardware.
 */
const CONNECTION_POINTS: Record<string, Record<string, [number, number]>> = {
  BLK_POLE: {
    TOP: [0, 1], BOTTOM: [0, -1], LEFT: [-1, 0], RIGHT: [1, 0],
    CROSS_ARM: [0, 0.9], TRANSFORMER: [0.9, 0.3], STREET_LIGHT: [-1, 0.2],
    GUY_WIRE: [0, -0.9], CABLE_ATTACHMENT: [0, 1],
  },
  BLK_CROSSARM:   { LEFT_END: [-1, 0], CENTER: [0, 0.2], RIGHT_END: [1, 0], POLE_MOUNT: [0, -0.125] },
  BLK_INSULATOR:  { CABLE_TIE: [0, 1], TOP: [0, 1], BASE: [0, -1] },
  BLK_TRANSFORMER:{ HV_TERMINAL: [-0.45, 1.35], HV_TERMINAL_2: [0.45, 1.35], LV_TERMINAL: [0, -1.2], GROUND: [0.9, -1.2], POLE_MOUNT: [-1.3, 0] },
  BLK_FUSE:       { LINE_TERMINAL: [0, 1.3], LOAD_TERMINAL: [0, -1.3], POLE_MOUNT: [-0.35, 0] },
  BLK_ARRESTER:   { LINE_TERMINAL: [0, 1], GROUND_TERMINAL: [0, -1.5], POLE_MOUNT: [-0.4, 0] },
  BLK_STREETLIGHT:{ SUPPLY: [0, 0], LAMP: [3.15, -0.3] },
  BLK_RISER:      { TOP: [0, 1.8], BASE: [0, -0.6] },
  BLK_EARTHING:   { LEAD: [0, 0], GROUND_ROD: [0, -1.7] },
  BLK_GUY_ANCHOR: { ATTACH: [0, 0.7], GROUND: [0, -1] },
  BLK_TERMINAL:   { CONTACT: [0, 0] },
  BLK_CABLE_SUPPORT: { CABLE_TIE: [0, 0.9], POLE_MOUNT: [-0.8, 0] },
};


/** Build the concrete geometry for each named block (unit sized around origin). */
function makeBlockDefs(h: HandleGen): BlockDef[] {
  const mk = (
    name: string, layer: string,
    draw: (bctx: EntityCtx) => string[],
    attdefs: BlockAttdef[] = STANDARD_ATTDEFS,
  ): BlockDef => ({ name, layer, entities: draw, recordHandle: h.next(), attdefs });

  const filledDisc = (bctx: EntityCtx, layer: string, r: number, color?: number): string[] => {
    const out: string[] = [];
    const segs = 24;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      out.push(solid(bctx, layer, [0, 0],
        [r * Math.cos(a0), r * Math.sin(a0)],
        [r * Math.cos(a1), r * Math.sin(a1)], undefined, color));
    }
    out.push(circle(bctx, layer, 0, 0, r, color));
    return out;
  };
  const filledRect = (bctx: EntityCtx, layer: string, x0: number, y0: number, x1: number, y1: number, color?: number): string[] => [
    solid(bctx, layer, [x0, y0], [x1, y0], [x1, y1], [x0, y1], color),
    lwpolyline(bctx, layer, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], { closed: true, color }),
  ];
  const filledPoly = (bctx: EntityCtx, layer: string, r: number, sides: number, rot = 0, color?: number): string[] => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < sides; i++) {
      const a = rot + (i / sides) * Math.PI * 2;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    const out: string[] = [];
    for (let i = 0; i < sides; i++) {
      out.push(solid(bctx, layer, [0, 0], pts[i], pts[(i + 1) % sides], undefined, color));
    }
    out.push(lwpolyline(bctx, layer, pts, { closed: true, color }));
    return out;
  };
  const filledSquare = (bctx: EntityCtx, layer: string, r: number, color?: number): string[] =>
    filledPoly(bctx, layer, r * Math.SQRT2, 4, Math.PI / 4, color);

  return [
    mk("BLK_POLE", "POLES", (b) => filledDisc(b, "POLES", 1)),

    // CROSSARM — 2 ft wide × 0.25 ft thick bar with a saddle bracket at center.
    mk("BLK_CROSSARM", "CROSS_ARMS", (b) => {
      const l = 1, w = 0.125;
      return [
        ...filledRect(b, "CROSS_ARMS", -l, -w, l, w),
        lwpolyline(b, "CROSS_ARMS", [[-0.15, w], [-0.15, w + 0.2], [0.15, w + 0.2], [0.15, w]], { closed: true }),
      ];
    }),

    // TRANSFORMER — cylindrical drum with 2 HV bushings + mounting bracket.
    mk("BLK_TRANSFORMER", "TRANSFORMERS", (b) => {
      const out: string[] = [];
      out.push(...filledRect(b, "TRANSFORMERS", -0.9, -1.2, 0.9, 0.8));
      out.push(...filledRect(b, "TRANSFORMERS", -0.7, 0.8, 0.7, 1.0));
      out.push(...filledRect(b, "TRANSFORMERS", -0.55, 1.0, -0.35, 1.35));
      out.push(...filledRect(b, "TRANSFORMERS",  0.35, 1.0,  0.55, 1.35));
      out.push(lwpolyline(b, "TRANSFORMERS", [[-1.3, -0.3], [-0.9, -0.3], [-0.9, 0.3], [-1.3, 0.3]], { closed: true }));
      for (const y of [-0.8, -0.4, 0.0, 0.4]) out.push(line(b, "TRANSFORMERS", -0.9, y, 0.9, y));
      return out;
    }),

    // GUY_ANCHOR — anchor rod triangle with 3 buried hatches.
    mk("BLK_GUY_ANCHOR", "GUY_ANCHORS", (b) => [
      ...filledPoly(b, "GUY_ANCHORS", 0.7, 3, Math.PI / 2),
      line(b, "GUY_ANCHORS", -1.0, -0.7, 1.0, -0.7),
      line(b, "GUY_ANCHORS", -0.7, -1.0, 0.7, -1.0),
      line(b, "GUY_ANCHORS", -0.4, -1.3, 0.4, -1.3),
    ]),
    mk("BLK_STAY_SET", "GUY_ANCHORS", (b) => [
      ...filledPoly(b, "GUY_ANCHORS", 0.7, 3, Math.PI / 2),
      lwpolyline(b, "GUY_ANCHORS", [[-1.4, -0.4], [1.4, -0.4], [1.4, 0.4], [-1.4, 0.4]], { closed: true }),
    ]),

    // INSULATOR — pin insulator umbrella. Insertion = cable snap point (top).
    mk("BLK_INSULATOR", "INSULATORS", (b) => {
      const out: string[] = [];
      out.push(...filledRect(b, "INSULATORS", -0.1, -1.0, 0.1, 0.0));
      out.push(...filledDisc(b, "INSULATORS", 0.85));
      out.push(circle(b, "INSULATORS", 0, 0.55, 0.55));
      out.push(...filledRect(b, "INSULATORS", -0.12, 0.55, 0.12, 1.0));
      return out;
    }),

    // ARRESTER — vertical body with 3 porcelain fins + ground lead.
    mk("BLK_ARRESTER", "LIGHTNING_ARRESTER", (b) => {
      const out: string[] = [];
      out.push(...filledRect(b, "LIGHTNING_ARRESTER", -0.4, -1.0, 0.4, 1.0));
      for (const y of [-0.5, 0, 0.5]) {
        out.push(lwpolyline(b, "LIGHTNING_ARRESTER",
          [[-0.7, y - 0.08], [0.7, y - 0.08], [0.7, y + 0.08], [-0.7, y + 0.08]],
          { closed: true }));
      }
      out.push(line(b, "LIGHTNING_ARRESTER", 0, -1.0, 0, -1.5));
      return out;
    }),

    // FUSE CUTOUT — hinge / porcelain barrel / lower contact.
    mk("BLK_FUSE", "FUSE", (b) => {
      const out: string[] = [];
      out.push(...filledDisc(b, "FUSE", 0.35));
      out.push(...filledRect(b, "FUSE", -0.2, -1.0, 0.2, 1.0));
      out.push(circle(b, "FUSE", 0, 1.0, 0.3));
      out.push(lwpolyline(b, "FUSE", [[-0.3, -1.0], [0.3, -1.0], [0.3, -1.3], [-0.3, -1.3]], { closed: true }));
      return out;
    }),

    mk("BLK_REGULATOR", "EQUIPMENT", (b) => {
      const out = filledPoly(b, "EQUIPMENT", 1, 6, 0);
      for (const y of [-0.4, 0, 0.4]) out.push(line(b, "EQUIPMENT", -0.8, y, 0.8, y));
      return out;
    }),

    // STREETLIGHT — mast arm with luminaire on the end.
    mk("BLK_STREETLIGHT", "STREET_LIGHT", (b) => {
      const out: string[] = [];
      out.push(line(b, "STREET_LIGHT", 0, 0, 2.6, 0));
      out.push(line(b, "STREET_LIGHT", 2.6, 0, 3.0, -0.3));
      out.push(lwpolyline(b, "STREET_LIGHT",
        [[2.7, -0.5], [3.6, -0.4], [3.6, -0.1], [2.7, -0.2]], { closed: true }));
      out.push(...filledRect(b, "STREET_LIGHT", 2.7, -0.5, 3.6, -0.4));
      return out;
    }),

    mk("BLK_RISER", "EQUIPMENT", (b) => [
      ...filledDisc(b, "EQUIPMENT", 0.6),
      line(b, "EQUIPMENT", 0, 0.6, 0, 1.8),
    ]),
    mk("BLK_BOLT", "EQUIPMENT", (b) => filledSquare(b, "EQUIPMENT", 1)),
    mk("BLK_AB_SWITCH", "EQUIPMENT", (b) => [
      lwpolyline(b, "EQUIPMENT", [[-1, -1], [1, 1]]),
      lwpolyline(b, "EQUIPMENT", [[-1, 1], [1, -1]]),
      circle(b, "EQUIPMENT", 0, 0, 1),
    ]),
    mk("BLK_GOAB_SWITCH", "EQUIPMENT", (b) => [
      lwpolyline(b, "EQUIPMENT", [[-1, -1], [1, -1], [1, 1], [-1, 1]], { closed: true }),
      lwpolyline(b, "EQUIPMENT", [[-1, -1], [1, 1]]),
      lwpolyline(b, "EQUIPMENT", [[-1, 1], [1, -1]]),
    ]),
    mk("BLK_RMU", "STRUCTURES", (b) => [
      ...filledRect(b, "STRUCTURES", -1, -0.6, 1, 0.6),
    ]),
    mk("BLK_JUNCTION_BOX", "STRUCTURES", (b) => [
      lwpolyline(b, "STRUCTURES", [[-1, -1], [1, -1], [1, 1], [-1, 1]], { closed: true }),
      lwpolyline(b, "STRUCTURES", [[-1, -1], [1, 1]]),
    ]),
    mk("BLK_SERVICE", "EQUIPMENT", (b) => [
      line(b, "EQUIPMENT", 0, 0, 1.5, 0),
      ...filledDisc(b, "EQUIPMENT", 0.3),
    ]),
    mk("BLK_EARTHING", "EQUIPMENT", (b) => [
      line(b, "EQUIPMENT", 0, 0, 0, -1),
      line(b, "EQUIPMENT", -1, -1, 1, -1),
      line(b, "EQUIPMENT", -0.6, -1.35, 0.6, -1.35),
      line(b, "EQUIPMENT", -0.3, -1.7, 0.3, -1.7),
    ]),
    mk("BLK_DP_STRUCTURE", "STRUCTURES", (b) => [
      ...filledDisc(b, "STRUCTURES", 1),
      circle(b, "STRUCTURES", 0, 0, 1.4),
    ]),
    // TERMINAL — named electrical connection point (jumper/cable landing).
    mk("BLK_TERMINAL", "TERMINALS", (b) => [
      ...filledDisc(b, "TERMINALS", 0.35),
      circle(b, "TERMINALS", 0, 0, 0.7),
    ]),

    // CABLE SUPPORT — pole bracket that carries a cable / jumper loop.
    mk("BLK_CABLE_SUPPORT", "EQUIPMENT", (b) => [
      ...filledRect(b, "EQUIPMENT", -0.8, -0.15, 0.8, 0.15),
      line(b, "EQUIPMENT", 0.8, 0.15, 0.8, 0.9),
      circle(b, "EQUIPMENT", 0.8, 0.9, 0.22),
    ]),

    mk("BLK_POLE_TAG", "TEXT", () => [], []),

  ];
}


// -------- attachment → block mapping + edge-snap ----------------------------

// -------- attachment → block mapping + polar-slot arrangement ---------------
//
// Every equipment attachment is arranged as a slot on a ring around the pole:
//   center = poleCenter + (poleRadius + standoff + size) * (cos θ, sin θ)
// θ starts at the kind's preferred angle (e.g. transformer=top, streetlight=
// opposite of transformer). A greedy angular-collision pass then pushes any
// overlapping slots apart along the ring, and if the ring is fully packed the
// slots are distributed evenly on 360° so no symbol covers another.

function sideVec(side: MountSide): { dx: number; dy: number } {
  switch (side) {
    case "front": return { dx: 0, dy: 1 };
    case "back":  return { dx: 0, dy: -1 };
    case "left":  return { dx: -1, dy: 0 };
    default:      return { dx: 1, dy: 0 };
  }
}

/** Convert an explicit mountSide hint to an angle on the ring (0°=east, CCW+). */
function mountSideAngle(side: unknown): number | undefined {
  switch (side) {
    case "front": return 90;
    case "back":  return 270;
    case "left":  return 180;
    case "right": return 0;
    default:      return undefined;
  }
}

function propStr(a: Attachment, key: string): string | undefined {
  const v = a.props?.[key];
  return v == null ? undefined : String(v);
}

interface KindConfig {
  block: string;
  layer: string;
  size: number;        // ref size in ft (pre-symbolScale)
  standoff: number;    // gap from pole edge in ft
  angleDeg: number;    // preferred slot angle on the ring
  labelColor: number;
  labelPrefix?: string;
}

/**
 * Utility-CAD arrangement conventions:
 *   90°  top      → transformer, insulator (upper-primary side)
 *   60°  NNE      → fuse cutout (next to transformer)
 *   120° NNW      → lightning arrester (next to transformer, other side)
 *   180° opposite → street light (opposite the transformer)
 *   45°  NE       → regulator / AB switch
 *   225° SW       → GOAB switch / RMU
 *   270° down     → guy/stay / service drop
 *   315° SE       → junction box
 *   0°   right    → riser (climbable side)
 */
const KIND_CONFIG: Record<string, KindConfig> = {
  transformer:        { block: "BLK_TRANSFORMER", layer: "TRANSFORMERS", size: SZ.transformer, standoff: 0.4, angleDeg: 90,  labelColor: AC_COLORS.TRANSFORMERS },
  fuse:               { block: "BLK_FUSE",        layer: "FUSE",         size: SZ.fuse,        standoff: 0.3, angleDeg: 60,  labelColor: AC_COLORS.FUSE ?? AC_COLORS.EQUIPMENT },
  arrester:           { block: "BLK_ARRESTER",    layer: "LIGHTNING_ARRESTER", size: SZ.arrester, standoff: 0.3, angleDeg: 120, labelColor: AC_COLORS.LIGHTNING_ARRESTER ?? AC_COLORS.EQUIPMENT },
  regulator:          { block: "BLK_REGULATOR",   layer: "EQUIPMENT",    size: SZ.regulator,   standoff: 0.4, angleDeg: 45,  labelColor: AC_COLORS.EQUIPMENT },
  streetlight:        { block: "BLK_STREETLIGHT", layer: "STREET_LIGHT", size: 1,              standoff: 0,   angleDeg: 180, labelColor: AC_COLORS.STREET_LIGHT ?? AC_COLORS.EQUIPMENT },
  riser:              { block: "BLK_RISER",       layer: "EQUIPMENT",    size: SZ.riser,       standoff: 0.2, angleDeg: 0,   labelColor: AC_COLORS.EQUIPMENT },
  insulator:          { block: "BLK_INSULATOR",   layer: "INSULATORS",   size: SZ.insulator,   standoff: 0.05, angleDeg: 105, labelColor: AC_COLORS.INSULATORS },
  bolt:               { block: "BLK_BOLT",        layer: "EQUIPMENT",    size: SZ.bolt,        standoff: 0.05, angleDeg: 15,  labelColor: AC_COLORS.EQUIPMENT },
  ringbolt:           { block: "BLK_BOLT",        layer: "EQUIPMENT",    size: SZ.bolt,        standoff: 0.05, angleDeg: 30,  labelColor: AC_COLORS.EQUIPMENT },
  ab_switch:          { block: "BLK_AB_SWITCH",   layer: "EQUIPMENT",    size: SZ.abSwitch,    standoff: 0.4, angleDeg: 135, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "AB Switch" },
  abSwitch:           { block: "BLK_AB_SWITCH",   layer: "EQUIPMENT",    size: SZ.abSwitch,    standoff: 0.4, angleDeg: 135, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "AB Switch" },
  goab_switch:        { block: "BLK_GOAB_SWITCH", layer: "EQUIPMENT",    size: SZ.goabSwitch,  standoff: 0.5, angleDeg: 225, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "GOAB" },
  goabSwitch:         { block: "BLK_GOAB_SWITCH", layer: "EQUIPMENT",    size: SZ.goabSwitch,  standoff: 0.5, angleDeg: 225, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "GOAB" },
  rmu:                { block: "BLK_RMU",         layer: "STRUCTURES",   size: SZ.rmu,         standoff: 0.6, angleDeg: 210, labelColor: AC_COLORS.STRUCTURES, labelPrefix: "RMU" },
  junction_box:       { block: "BLK_JUNCTION_BOX",layer: "STRUCTURES",   size: SZ.junctionBox, standoff: 0.3, angleDeg: 315, labelColor: AC_COLORS.STRUCTURES, labelPrefix: "JB" },
  junctionBox:        { block: "BLK_JUNCTION_BOX",layer: "STRUCTURES",   size: SZ.junctionBox, standoff: 0.3, angleDeg: 315, labelColor: AC_COLORS.STRUCTURES, labelPrefix: "JB" },
  service_connection: { block: "BLK_SERVICE",     layer: "EQUIPMENT",    size: 1,              standoff: 0,   angleDeg: 270, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "Service" },
  service:            { block: "BLK_SERVICE",     layer: "EQUIPMENT",    size: 1,              standoff: 0,   angleDeg: 270, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "Service" },
  earthing:           { block: "BLK_EARTHING",    layer: "EQUIPMENT",    size: SZ.earthing,    standoff: 0.2, angleDeg: 250, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "Earth" },
  groundwire:         { block: "BLK_EARTHING",    layer: "EQUIPMENT",    size: SZ.earthing,    standoff: 0.2, angleDeg: 260, labelColor: AC_COLORS.EQUIPMENT, labelPrefix: "Ground" },
  dp_structure:       { block: "BLK_DP_STRUCTURE",layer: "STRUCTURES",   size: SZ.dpStructure, standoff: 0.5, angleDeg: 195, labelColor: AC_COLORS.STRUCTURES, labelPrefix: "DP" },
  dpStructure:        { block: "BLK_DP_STRUCTURE",layer: "STRUCTURES",   size: SZ.dpStructure, standoff: 0.5, angleDeg: 195, labelColor: AC_COLORS.STRUCTURES, labelPrefix: "DP" },
  stay_set:           { block: "BLK_STAY_SET",    layer: "GUY_ANCHORS",  size: SZ.staySet,     standoff: 0.5, angleDeg: 285, labelColor: AC_COLORS.GUY_ANCHORS, labelPrefix: "Stay Set" },
  staySet:            { block: "BLK_STAY_SET",    layer: "GUY_ANCHORS",  size: SZ.staySet,     standoff: 0.5, angleDeg: 285, labelColor: AC_COLORS.GUY_ANCHORS, labelPrefix: "Stay Set" },
};

interface ArrangedSlot {
  a: Attachment;
  cfg: KindConfig;
  angleRad: number;      // final slot angle
  cx: number;            // ft
  cy: number;            // ft
  label: string;
}

/**
 * Arrange non-linear attachments as non-overlapping slots on the pole ring.
 * Streetlight and service_connection stay as "arm" blocks anchored at the
 * pole edge — their block geometry already extends outward — so they still
 * participate in the ring so their arms don't cross other symbols.
 */
function arrangeAroundPole(
  pl: PoleState, poleFtX: number, poleFtY: number, poleR: number,
): ArrangedSlot[] {
  interface Seed extends ArrangedSlot { preferredDeg: number; halfArcDeg: number }
  const seeds: Seed[] = [];

  for (const a of pl.attachments) {
    if (a.kind === "crossarm" || a.kind === "guy") continue;
    if (a.kind === "poletag") continue;
    const subtype = propStr(a, "subtype") ?? a.kind;
    const cfg = KIND_CONFIG[subtype];
    if (!cfg) continue;

    const forced = mountSideAngle(a.props?.mountSide);
    const preferredDeg = forced ?? cfg.angleDeg;

    // Radial distance from pole center to symbol center.
    const r = poleR + cfg.standoff + cfg.size;
    // Angular half-width needed on the ring so symbols don't overlap.
    // atan(halfSize / radius). Add a small angular gap.
    const halfArcDeg = (Math.atan2(cfg.size + 0.4, r) * 180) / Math.PI;

    const heightNote = a.heightFromTop
      ? ` @${(aboveGroundHeight(pl) - a.heightFromTop).toFixed(1)}ft`
      : "";
    const kva = propStr(a, "kva");
    const kvaExtra = (subtype === "transformer" && kva) ? ` ${kva}kVA` : "";
    const baseName = a.name || cfg.labelPrefix || subtype;
    const label = `${baseName}${heightNote}${kvaExtra}`;

    seeds.push({
      a, cfg, preferredDeg, halfArcDeg,
      angleRad: 0, cx: 0, cy: 0, label,
    });
  }

  if (seeds.length === 0) return [];

  // Sort by preferred angle so shifting is predictable.
  seeds.sort((s1, s2) => s1.preferredDeg - s2.preferredDeg);

  // Greedy forward pass: ensure each slot doesn't overlap the previous.
  const gapDeg = 2;
  let cursor = -Infinity;
  const workingDeg: number[] = seeds.map((s) => s.preferredDeg);
  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    const minStart = cursor + gapDeg + s.halfArcDeg + (i > 0 ? seeds[i - 1].halfArcDeg : 0);
    if (i > 0 && workingDeg[i] < minStart) workingDeg[i] = minStart;
    cursor = workingDeg[i];
  }

  // Wrap check: if total span exceeds 360° - one gap, distribute evenly.
  const span = workingDeg[workingDeg.length - 1] - workingDeg[0];
  if (span > 360 - gapDeg * 2) {
    for (let i = 0; i < seeds.length; i++) {
      workingDeg[i] = seeds[0].preferredDeg + (i * 360) / seeds.length;
    }
  }

  // Materialize final positions.
  for (let i = 0; i < seeds.length; i++) {
    const rad = (workingDeg[i] * Math.PI) / 180;
    seeds[i].angleRad = rad;
    const r = poleR + seeds[i].cfg.standoff + seeds[i].cfg.size;
    seeds[i].cx = poleFtX + Math.cos(rad) * r;
    seeds[i].cy = poleFtY + Math.sin(rad) * r;
  }
  return seeds;
}


// -------- INSERT builder ----------------------------------------------------

/**
 * Emit an INSERT (block reference) at (x, y). Optionally attaches AutoCAD
 * ATTRIB entities carrying feature metadata — the block's ATTDEF tags define
 * the schema, this call fills in the runtime values. When attribs are present
 * the INSERT sets group-code 66=1 and a matching SEQEND is appended.
 */
function insertBlock(
  ctx: EntityCtx, blockName: string, layer: string,
  x: number, y: number, size: number, rotationDeg: number, color?: number,
  attribs?: Record<string, string>,
  attdefs?: BlockAttdef[],
): string {
  const colorPair = color != null ? p([62, color]) + "\n" : "";
  const hasAttribs = attribs && attdefs && attdefs.length > 0
    && attdefs.some((d) => attribs[d.tag] != null);

  const insertHandle = ctx.h.next();
  const insertLines = [
    p([0, "INSERT"], [5, insertHandle], [330, ctx.owner], [100, "AcDbEntity"], [8, layer]),
    colorPair + p(
      ...(hasAttribs ? [[66, 1] as Pair] : []),
      [100, "AcDbBlockReference"], [2, blockName],
      [10, x], [20, y], [30, 0],
      [41, size], [42, size], [43, size], [50, rotationDeg]),
  ];

  if (!hasAttribs) return insertLines.join("\n");

  const out: string[] = [insertLines.join("\n")];
  for (const d of attdefs!) {
    const value = attribs![d.tag];
    if (value == null) continue;
    const safe = String(value).replace(/[\r\n]/g, " ").slice(0, 250);
    const ax = x + d.offsetX * size;
    const ay = y + d.offsetY * size;
    out.push([
      p([0, "ATTRIB"], [5, ctx.h.next()], [330, insertHandle], [100, "AcDbEntity"], [8, layer]),
      p([100, "AcDbText"],
        [10, ax], [20, ay], [30, 0], [40, d.height * size],
        [1, safe], [7, "STANDARD"], [72, 0], [11, ax], [21, ay], [31, 0]),
      p([100, "AcDbAttribute"], [280, 0], [2, d.tag], [70, d.invisible ? 1 : 0]),
    ].join("\n"));
  }
  out.push(p([0, "SEQEND"], [5, ctx.h.next()], [330, insertHandle], [100, "AcDbEntity"], [8, layer]));
  return out.join("\n");
}

/** Standard attribute payload for a feature INSERT. */
function buildAttribs(
  featureId: string, type: string, layer: string,
  rotationDeg: number, scale: number, worldX: number, worldY: number,
  extra: Partial<Record<"BLOCK_NAME" | "EQUIPMENT_TYPE" | "POLE_NUMBER" | "STATUS" | "INSTALLATION_TYPE", string>> = {},
): Record<string, string> {
  return {
    FEATURE_ID: featureId,
    BLOCK_NAME: extra.BLOCK_NAME ?? "",
    TYPE: type,
    EQUIPMENT_TYPE: extra.EQUIPMENT_TYPE ?? type,
    LAYER: layer,
    POLE_NUMBER: extra.POLE_NUMBER ?? "",
    ROTATION: rotationDeg.toFixed(2),
    STATUS: extra.STATUS ?? "EXISTING",
    SCALE: scale.toFixed(3),
    INSTALLATION_TYPE: extra.INSTALLATION_TYPE ?? "POLE_MOUNTED",
    COORD_X: worldX.toFixed(3),
    COORD_Y: worldY.toFixed(3),
  };
}

/**
 * World-space position of a block's named connection points for a given
 * INSERT (rotation in degrees, uniform scale). Returns [] for blocks with no
 * declared connection schema.
 */
function connectionPointsFor(
  blockName: string, x: number, y: number, size: number, rotationDeg: number,
): Array<{ name: string; x: number; y: number }> {
  const schema = CONNECTION_POINTS[blockName];
  if (!schema) return [];
  const r = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  return Object.entries(schema).map(([name, [dx, dy]]) => ({
    name,
    x: x + (dx * cos - dy * sin) * size,
    y: y + (dx * sin + dy * cos) * size,
  }));
}



// -------- sections ----------------------------------------------------------
//
// Object-ownership model (Autodesk DXF reference, AC1032):
//   handle 0 ......... implicit root owner (tables + root dictionary)
//   root DICTIONARY .. owns ACAD_GROUP / ACAD_LAYOUT / ACAD_MLINESTYLE /
//                      ACAD_PLOTSTYLENAME child dictionaries
//   ACAD_LAYOUT ...... owns the "Model" and "Layout1" LAYOUT objects
//   LAYOUT ........... points at its *MODEL_SPACE / *PAPER_SPACE BLOCK_RECORD
//   TABLE ............ owns each of its symbol-table records (code 330)
//   BLOCK_RECORD ..... owns the BLOCK / ENDBLK pair and every entity inside
//
// Every handle below is allocated once, up front, so no reference can dangle
// and no handle can be reused. AutoCAD's AUDIT is unforgiving on both.

const TABLE_NAMES = ["VPORT", "LTYPE", "LAYER", "STYLE", "VIEW", "UCS", "APPID", "DIMSTYLE", "BLOCK_RECORD"] as const;
type TableName = typeof TABLE_NAMES[number];

interface DxfIds {
  msOwner: string;
  psOwner: string;
  rootDict: string;
  groupDict: string;
  layoutDict: string;
  mlineDict: string;
  plotStyleDict: string;
  plotStylePlaceholder: string;
  modelLayout: string;
  paperLayout: string;
  /** Handle of the "Standard" STYLE table record (DIMSTYLE code 340 target). */
  standardStyle: string;
  tables: Record<TableName, string>;
}

function allocIds(h: HandleGen): DxfIds {
  const tables = {} as Record<TableName, string>;
  for (const t of TABLE_NAMES) tables[t] = h.next();
  return {
    msOwner: h.next(),
    psOwner: h.next(),
    rootDict: h.next(),
    groupDict: h.next(),
    layoutDict: h.next(),
    mlineDict: h.next(),
    plotStyleDict: h.next(),
    plotStylePlaceholder: h.next(),
    modelLayout: h.next(),
    paperLayout: h.next(),
    standardStyle: h.next(),
    tables,
  };
}

function tableSection(h: HandleGen, ids: DxfIds, blocks: BlockDef[]): string {
  const rows: string[] = [];
  const T = ids.tables;
  rows.push(p([0, "SECTION"], [2, "TABLES"]));

  // VPORT
  rows.push(p([0, "TABLE"], [2, "VPORT"], [5, T.VPORT], [330, "0"], [100, "AcDbSymbolTable"], [70, 1]));
  rows.push(p(
    [0, "VPORT"], [5, h.next()], [330, T.VPORT], [100, "AcDbSymbolTableRecord"], [100, "AcDbViewportTableRecord"],
    [2, "*ACTIVE"], [70, 0],
    [10, 0], [20, 0], [11, 1], [21, 1],
    [12, 0], [22, 0], [13, 0], [23, 0],
    [14, 10], [24, 10], [15, 10], [25, 10],
    [16, 0], [26, 0], [36, 1], [17, 0], [27, 0], [37, 0],
    [40, 1000], [41, 1.5], [42, 50], [43, 0], [44, 0],
    [50, 0], [51, 0], [71, 0], [72, 100], [73, 1], [74, 3],
    [75, 0], [76, 0], [77, 0], [78, 0],
  ));
  rows.push(p([0, "ENDTAB"]));

  // LTYPE — BYBLOCK/BYLAYER must exist first or AutoCAD rebuilds the table.
  rows.push(p([0, "TABLE"], [2, "LTYPE"], [5, T.LTYPE], [330, "0"], [100, "AcDbSymbolTable"], [70, 3]));
  for (const [name, desc] of [["ByBlock", ""], ["ByLayer", ""], ["Continuous", "Solid line"]] as const) {
    rows.push(p(
      [0, "LTYPE"], [5, h.next()], [330, T.LTYPE], [100, "AcDbSymbolTableRecord"], [100, "AcDbLinetypeTableRecord"],
      [2, name], [70, 0], [3, desc], [72, 65], [73, 0], [40, 0],
    ));
  }
  rows.push(p([0, "ENDTAB"]));

  // LAYER
  const layerNames = Object.keys(AC_COLORS);
  rows.push(p([0, "TABLE"], [2, "LAYER"], [5, T.LAYER], [330, "0"], [100, "AcDbSymbolTable"], [70, layerNames.length + 1]));
  rows.push(p(
    [0, "LAYER"], [5, h.next()], [330, T.LAYER], [100, "AcDbSymbolTableRecord"], [100, "AcDbLayerTableRecord"],
    [2, "0"], [70, 0], [62, 7], [6, "Continuous"], [370, 25], [390, ids.plotStylePlaceholder],
  ));
  for (const name of layerNames) {
    rows.push(p(
      [0, "LAYER"], [5, h.next()], [330, T.LAYER], [100, "AcDbSymbolTableRecord"], [100, "AcDbLayerTableRecord"],
      [2, name], [70, 0], [62, AC_COLORS[name]], [6, "Continuous"], [370, 25], [390, ids.plotStylePlaceholder],
    ));
  }
  rows.push(p([0, "ENDTAB"]));

  // STYLE
  rows.push(p([0, "TABLE"], [2, "STYLE"], [5, T.STYLE], [330, "0"], [100, "AcDbSymbolTable"], [70, 1]));
  rows.push(p(
    [0, "STYLE"], [5, ids.standardStyle], [330, T.STYLE], [100, "AcDbSymbolTableRecord"], [100, "AcDbTextStyleTableRecord"],
    [2, "Standard"], [70, 0], [40, 0], [41, 1], [50, 0], [71, 0], [42, 2.5],
    [3, "txt"], [4, ""],
  ));
  rows.push(p([0, "ENDTAB"]));

  rows.push(p([0, "TABLE"], [2, "VIEW"], [5, T.VIEW], [330, "0"], [100, "AcDbSymbolTable"], [70, 0]));
  rows.push(p([0, "ENDTAB"]));
  rows.push(p([0, "TABLE"], [2, "UCS"], [5, T.UCS], [330, "0"], [100, "AcDbSymbolTable"], [70, 0]));
  rows.push(p([0, "ENDTAB"]));

  rows.push(p([0, "TABLE"], [2, "APPID"], [5, T.APPID], [330, "0"], [100, "AcDbSymbolTable"], [70, 1]));
  rows.push(p(
    [0, "APPID"], [5, h.next()], [330, T.APPID], [100, "AcDbSymbolTableRecord"], [100, "AcDbRegAppTableRecord"],
    [2, "ACAD"], [70, 0],
  ));
  rows.push(p([0, "ENDTAB"]));

  rows.push(p([0, "TABLE"], [2, "DIMSTYLE"], [5, T.DIMSTYLE], [330, "0"], [100, "AcDbSymbolTable"], [70, 1], [100, "AcDbDimStyleTable"], [71, 0]));
  rows.push(p(
    [0, "DIMSTYLE"], [105, h.next()], [330, T.DIMSTYLE], [100, "AcDbSymbolTableRecord"], [100, "AcDbDimStyleTableRecord"],
    [2, "Standard"], [70, 0], [340, ids.standardStyle],
  ));
  rows.push(p([0, "ENDTAB"]));

  // BLOCK_RECORD — MODEL_SPACE, PAPER_SPACE, and one per custom block.
  rows.push(p([0, "TABLE"], [2, "BLOCK_RECORD"], [5, T.BLOCK_RECORD], [330, "0"], [100, "AcDbSymbolTable"], [70, 2 + blocks.length]));
  rows.push(p(
    [0, "BLOCK_RECORD"], [5, ids.msOwner], [330, T.BLOCK_RECORD], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"],
    [2, "*Model_Space"], [340, ids.modelLayout], [70, 0], [280, 1], [281, 0],
  ));
  rows.push(p(
    [0, "BLOCK_RECORD"], [5, ids.psOwner], [330, T.BLOCK_RECORD], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"],
    [2, "*Paper_Space"], [340, ids.paperLayout], [70, 0], [280, 1], [281, 0],
  ));
  for (const b of blocks) {
    rows.push(p(
      [0, "BLOCK_RECORD"], [5, b.recordHandle], [330, T.BLOCK_RECORD], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"],
      [2, b.name], [70, 0], [280, 1], [281, 0],
    ));
  }
  rows.push(p([0, "ENDTAB"]));


  rows.push(p([0, "ENDSEC"]));
  return rows.join("\n");
}

function blocksSection(h: HandleGen, ids: DxfIds, blocks: BlockDef[]): string {
  const parts: string[] = [];
  parts.push(p([0, "SECTION"], [2, "BLOCKS"]));

  // *Model_Space
  parts.push(p(
    [0, "BLOCK"], [5, h.next()], [330, ids.msOwner], [100, "AcDbEntity"], [8, "0"],
    [100, "AcDbBlockBegin"], [2, "*Model_Space"], [70, 0],
    [10, 0], [20, 0], [30, 0], [3, "*Model_Space"], [1, ""],
  ));
  parts.push(p(
    [0, "ENDBLK"], [5, h.next()], [330, ids.msOwner], [100, "AcDbEntity"], [8, "0"],
    [100, "AcDbBlockEnd"],
  ));
  // *Paper_Space
  parts.push(p(
    [0, "BLOCK"], [5, h.next()], [330, ids.psOwner], [100, "AcDbEntity"], [67, 1], [8, "0"],
    [100, "AcDbBlockBegin"], [2, "*Paper_Space"], [70, 0],
    [10, 0], [20, 0], [30, 0], [3, "*Paper_Space"], [1, ""],
  ));
  parts.push(p(
    [0, "ENDBLK"], [5, h.next()], [330, ids.psOwner], [100, "AcDbEntity"], [67, 1], [8, "0"],
    [100, "AcDbBlockEnd"],
  ));


  // Custom blocks — flag 70=2 when the block carries ATTDEFs.
  for (const b of blocks) {
    const bctx: EntityCtx = { h, owner: b.recordHandle };
    const flag = (b.attdefs?.length ?? 0) > 0 ? 2 : 0;
    parts.push(p(
      [0, "BLOCK"], [5, h.next()], [330, b.recordHandle], [100, "AcDbEntity"], [8, b.layer],
      [100, "AcDbBlockBegin"], [2, b.name], [70, flag],
      [10, 0], [20, 0], [30, 0], [3, b.name], [1, ""],
    ));
    for (const e of b.entities(bctx)) parts.push(e);
    // ATTDEFs — schema for INSERT-time ATTRIB values.
    for (const d of (b.attdefs ?? [])) {
      parts.push([
        p([0, "ATTDEF"], [5, h.next()], [330, b.recordHandle], [100, "AcDbEntity"], [8, b.layer]),
        p([100, "AcDbText"],
          [10, d.offsetX], [20, d.offsetY], [30, 0], [40, d.height],
          [1, d.defaultValue], [7, "STANDARD"],
          [72, 0], [11, d.offsetX], [21, d.offsetY], [31, 0]),
        p([100, "AcDbAttributeDefinition"], [280, 0],
          [3, d.prompt], [2, d.tag], [70, d.invisible ? 1 : 0]),
      ].join("\n"));
    }
    parts.push(p(
      [0, "ENDBLK"], [5, h.next()], [330, b.recordHandle], [100, "AcDbEntity"], [8, b.layer],
      [100, "AcDbBlockEnd"],
    ));
  }


  parts.push(p([0, "ENDSEC"]));
  return parts.join("\n");
}

function classesSection(): string {
  return [p([0, "SECTION"], [2, "CLASSES"]), p([0, "ENDSEC"])].join("\n");
}
/**
 * OBJECTS section — the named object dictionary tree AutoCAD requires.
 * Without ACAD_LAYOUT + valid LAYOUT objects, AutoCAD 2018+ opens the file in
 * recovery mode and rebuilds Model space.
 */
function objectsSection(ids: DxfIds): string {
  const layoutObj = (handle: string, name: string, tabOrder: number, blockRecord: string, paper: boolean): string =>
    [
      p([0, "LAYOUT"], [5, handle], [330, ids.layoutDict], [100, "AcDbPlotSettings"],
        [1, ""], [2, "none_device"], [4, ""], [6, ""],
        [40, 0], [41, 0], [42, 0], [43, 0], [44, 0], [45, 0], [46, 0], [47, 0], [48, 0], [49, 0],
        [140, 0], [141, 0], [142, 1], [143, 1],
        [70, 688], [72, 0], [73, 0], [74, paper ? 5 : 0], [7, ""], [75, paper ? 16 : 0],
        [147, 1], [148, 0], [149, 0]),
      p([100, "AcDbLayout"], [1, name], [70, 1], [71, tabOrder],
        [10, 0], [20, 0], [11, 12], [21, 9],
        [12, 0], [22, 0], [32, 0], [14, 0], [24, 0], [34, 0], [15, 0], [25, 0], [35, 0],
        [146, 0], [13, 0], [23, 0], [33, 0],
        [16, 1], [26, 0], [36, 0], [17, 0], [27, 1], [37, 0],
        [76, 0], [330, blockRecord]),
    ].join("\n");

  return [
    p([0, "SECTION"], [2, "OBJECTS"]),
    // Root named-object dictionary (owner handle 0).
    p([0, "DICTIONARY"], [5, ids.rootDict], [330, "0"], [100, "AcDbDictionary"], [281, 1],
      [3, "ACAD_GROUP"], [350, ids.groupDict],
      [3, "ACAD_LAYOUT"], [350, ids.layoutDict],
      [3, "ACAD_MLINESTYLE"], [350, ids.mlineDict],
      [3, "ACAD_PLOTSTYLENAME"], [350, ids.plotStyleDict]),
    p([0, "DICTIONARY"], [5, ids.groupDict], [330, ids.rootDict], [100, "AcDbDictionary"], [281, 1]),
    p([0, "DICTIONARY"], [5, ids.layoutDict], [330, ids.rootDict], [100, "AcDbDictionary"], [281, 1],
      [3, "Model"], [350, ids.modelLayout],
      [3, "Layout1"], [350, ids.paperLayout]),
    p([0, "DICTIONARY"], [5, ids.mlineDict], [330, ids.rootDict], [100, "AcDbDictionary"], [281, 1]),
    p([0, "ACDBDICTIONARYWDFLT"], [5, ids.plotStyleDict], [330, ids.rootDict], [100, "AcDbDictionary"], [281, 1],
      [3, "Normal"], [350, ids.plotStylePlaceholder],
      [100, "AcDbDictionaryWithDefault"], [340, ids.plotStylePlaceholder]),
    p([0, "ACDBPLACEHOLDER"], [5, ids.plotStylePlaceholder], [330, ids.plotStyleDict]),
    layoutObj(ids.modelLayout, "Model", 0, ids.msOwner, false),
    layoutObj(ids.paperLayout, "Layout1", 1, ids.psOwner, true),
    p([0, "ENDSEC"]),
  ].join("\n");
}

function headerSection(
  minX: number, minY: number, maxX: number, maxY: number,
  handseed: string, insunits: number, measurement: number,
): string {
  return [
    p([0, "SECTION"], [2, "HEADER"]),
    // AC1032 = AutoCAD 2018 DXF — the widest-compatibility modern format,
    // read natively by AutoCAD 2018 through 2026 and by QGIS / Civil 3D.
    p([9, "$ACADVER"], [1, "AC1032"]),
    p([9, "$ACADMAINTVER"], [70, 0]),
    p([9, "$DWGCODEPAGE"], [3, "ANSI_1252"]),
    p([9, "$HANDSEED"], [5, handseed]),
    p([9, "$INSBASE"], [10, 0], [20, 0], [30, 0]),
    p([9, "$EXTMIN"], [10, minX], [20, minY], [30, 0]),
    p([9, "$EXTMAX"], [10, maxX], [20, maxY], [30, 0]),
    p([9, "$LIMMIN"], [10, minX], [20, minY]),
    p([9, "$LIMMAX"], [10, maxX], [20, maxY]),
    p([9, "$INSUNITS"], [70, insunits]),
    p([9, "$MEASUREMENT"], [70, measurement]),
    p([9, "$LUNITS"], [70, 2]),
    p([9, "$LUPREC"], [70, 4]),
    p([9, "$AUNITS"], [70, 0]),
    p([9, "$AUPREC"], [70, 2]),
    p([9, "$CLAYER"], [8, "0"]),
    p([9, "$TEXTSTYLE"], [7, "Standard"]),
    p([9, "$CELTYPE"], [6, "ByLayer"]),
    p([9, "$CECOLOR"], [62, 256]),
    p([9, "$CELWEIGHT"], [370, -1]),
    p([9, "$DIMSTYLE"], [2, "Standard"]),
    p([9, "$LTSCALE"], [40, 1]),
    p([9, "$TEXTSIZE"], [40, 1]),
    p([9, "$PDMODE"], [70, 0]),
    p([9, "$PDSIZE"], [40, 0]),
    p([9, "$FILLMODE"], [70, 1]),
    p([9, "$SPLFRAME"], [70, 0]),
    p([9, "$PSLTSCALE"], [70, 1]),
    p([9, "$UCSORG"], [10, 0], [20, 0], [30, 0]),
    p([9, "$UCSXDIR"], [10, 1], [20, 0], [30, 0]),
    p([9, "$UCSYDIR"], [10, 0], [20, 1], [30, 0]),
    p([0, "ENDSEC"]),
  ].join("\n");
}


// -------- exporter ----------------------------------------------------------

export type DxfUnits = "feet" | "us-feet" | "inches" | "meters" | "millimeters" | "degrees";

/** AutoCAD $INSUNITS + $MEASUREMENT codes per unit. */
const FT_TO_M = 0.3048;
const US_SURVEY_FT_TO_M = 1200 / 3937;

const UNIT_META: Record<DxfUnits, { insunits: number; measurement: number; ftMult: number; label: string }> = {
  feet:        { insunits: 2,  measurement: 0, ftMult: 1,                         label: "Feet" },
  "us-feet":  { insunits: 21, measurement: 0, ftMult: FT_TO_M / US_SURVEY_FT_TO_M, label: "US survey feet" },
  inches:      { insunits: 1,  measurement: 0, ftMult: 12,                        label: "Inches" },
  meters:      { insunits: 6,  measurement: 1, ftMult: FT_TO_M,                  label: "Meters" },
  millimeters: { insunits: 4,  measurement: 1, ftMult: 304.8,                    label: "Millimeters" },
  degrees:     { insunits: 0,  measurement: 1, ftMult: FT_TO_M / 111_320,         label: "Decimal degrees" },
};

function unitForCrs(crs: string): DxfUnits {
  const units = findCrs(crs)?.units;
  if (units === "meters") return "meters";
  if (units === "us-ft") return "us-feet";
  if (units === "degrees") return "degrees";
  const active = loadProjectCrsConfig();
  if (active?.id === crs) {
    const u = (active.units ?? "").toLowerCase();
    if (u.includes("deg")) return "degrees";
    if (active.us_survey_foot || isUsSurveyFootUnit(u)) return "us-feet";
    if (u.includes("foot") || u === "ft") return "feet";
    return "meters";
  }
  const rec = getBuiltInRecord(crs);
  if (rec?.proj4) {
    if (rec.proj4.includes("+proj=longlat")) return "degrees";
    if (rec.proj4.includes("+units=us-ft")) return "us-feet";
    if (rec.proj4.includes("+units=ft")) return "feet";
  }
  return "meters";
}

function offsetLatLng(lat: number, lng: number, eastFt: number, northFt: number): { lat: number; lng: number } {
  const latRad = (lat * Math.PI) / 180;
  const dLat = (northFt * FT_TO_M) / 111_320;
  const dLng = (eastFt * FT_TO_M) / (111_320 * Math.max(0.000001, Math.cos(latRad)));
  return { lat: lat + dLat, lng: lng + dLng };
}

function validGps(p: PoleState): p is PoleState & { gpsLat: number; gpsLng: number } {
  return p.gpsLat != null && p.gpsLng != null
    && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)
    && Math.abs(p.gpsLat) <= 90 && Math.abs(p.gpsLng) <= 180;
}

export function dxfUnitOptions(): Array<{ value: DxfUnits; label: string }> {
  return (Object.entries(UNIT_META) as Array<[DxfUnits, typeof UNIT_META[DxfUnits]]>)
    .map(([value, m]) => ({ value, label: m.label }));
}

export interface DxfExportOptions {
  includeGround?: boolean;
  /** Drawing units for schematic/elevation coordinates. Plan mode derives units from CRS. */
  units?: DxfUnits;
  /** Output CRS for georeferenced plan export. Default EPSG:4326. */
  crs?: string;
  /** Global multiplier for every symbol size and text height. Default 1. */
  symbolScale?: number;
  /**
   * `plan` (default) preserves real-world GPS/project coordinates in the
   * selected CRS. `elevation` draws each pole as a side-elevation view: vertical
   * trunk, horizontal crossarm at mount height, equipment stacked at their
   * heightFromTop, labels to the right with `@ft` values — matches the utility
   * one-line drawing convention.
   * `plan` uses the top-down polar-slot layout.
   */
  layout?: "elevation" | "plan";
  /**
   * Run the full AutoCAD structural self-check on the generated text and throw
   * `DxfExportError` when it fails. Default true — only disable for benchmarks.
   */
  validate?: boolean;

  /** Horizontal spacing (ft) between adjacent poles in elevation mode. */
  elevationPoleSpacing_ft?: number;
}

export interface DxfValidation {
  ok: boolean;
  poleCount: number;
  spanCount: number;
  attachmentCount: number;
  issues: Array<{ severity: "error" | "warn"; message: string }>;
}

export function validateForDxf(poles: PoleState[], spans: Span[], opts: DxfExportOptions = {}): DxfValidation {
  const issues: DxfValidation["issues"] = [];
  if (!poles.length) issues.push({ severity: "error", message: "No poles to export." });
  const layout = opts.layout ?? "plan";
  let attachmentCount = 0;
  for (const pl of poles) {
    attachmentCount += pl.attachments.length;
    if (layout === "plan" && !validGps(pl)) {
      issues.push({ severity: "error", message: `${pl.label}: valid GPS latitude/longitude is required for coordinate-accurate DXF plan export` });
    }
    if (layout !== "plan" && !Number.isFinite(pl.layoutX_ft)) {
      issues.push({ severity: "error", message: `${pl.label}: invalid layoutX_ft` });
    }
    if (!Number.isFinite(pl.height_ft) || pl.height_ft <= 0) {
      issues.push({ severity: "warn", message: `${pl.label}: height not set` });
    }
  }
  const byId = new Map(poles.map((pl) => [pl.id, pl]));
  for (const s of spans) {
    if (!byId.has(s.fromPoleId) || !byId.has(s.toPoleId)) {
      issues.push({ severity: "warn", message: `Span ${s.id} references unknown pole; skipped.` });
    }
  }
  return {
    ok: !issues.some((i) => i.severity === "error"),
    poleCount: poles.length, spanCount: spans.length, attachmentCount, issues,
  };
}

/** Estimate the on-page width of a label so the collision engine sizes it right. */
function estimateLabelSize(text: string, h: number): { w: number; h: number } {
  // Width must scale with the text height — a fixed 1-unit floor explodes the
  // layout when the drawing unit is degrees (1 unit = ~111 km).
  return { w: Math.max(h * 2, text.length * h * 0.6), h: h * 1.4 };
}

export function buildDxf(poles: PoleState[], spans: Span[], opts: DxfExportOptions = {}): string {
  poles = poles.map(p => ({ ...p, attachments: effectiveAttachments(p, poles, spans) }));
  const includeGround = opts.includeGround ?? true;
  const layout = opts.layout ?? "plan";
  const outCrs = opts.crs ?? "EPSG:4326";
  const unitKey: DxfUnits = layout === "plan" ? unitForCrs(outCrs) : (opts.units ?? "feet");
  const meta = UNIT_META[unitKey];
  const U = meta.ftMult;                                  // ft → drawing unit
  const symbolScale = Math.max(0.1, opts.symbolScale ?? 1);
  const S = U * symbolScale;                              // scales symbol size + text height

  const h = new HandleGen();
  const ids = allocIds(h);
  const msOwner = ids.msOwner;
  const psOwner = ids.psOwner;
  void psOwner;

  const blocks = makeBlockDefs(h);
  const ctx: EntityCtx = { h, owner: msOwner };

  // Scaled symbol reference sizes for this export.
  const SC = {
    poleRadius: SZ.poleRadius * S,
    transformer: SZ.transformer * S,
    guyAnchor: SZ.guyAnchor * S,
    insulator: SZ.insulator * S,
    labelSize: SZ.labelSize * S,
    equipLabelSize: SZ.equipLabelSize * S,
  };

  const entities: string[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const touch = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x; if (y < minY) minY = y;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  };

  const anchors: LabelBox[] = [];
  const symbolBoxes: LabelBox[] = [];

  const addSymbolBox = (id: string, x: number, y: number, size: number) => {
    symbolBoxes.push({
      id: `sym:${id}`,
      anchorX: x, anchorY: y,
      x: x - size, y: y - size,
      width: size * 2, height: size * 2,
      priority: 1000,
    });
  };

  /** Attach display text + color + height to the most recently pushed anchor. */
  const stash = (text: string, color: number, h?: number) => {
    const last = anchors[anchors.length - 1] as unknown as
      { _text?: string; _color?: number; _h?: number };
    last._text = text; last._color = color; if (h != null) last._h = h;
  };

  // Every custom block by name → block def, for ATTDEF lookup at INSERT time.
  const blocksByName = new Map(blocks.map((b) => [b.name, b] as const));

  /** Pole currently being drawn — scopes attribute metadata + snap keys. */
  let currentPole: PoleState | null = null;

  /** Electrical terminals worth marking + jumper-routing per pole. */
  const TERMINAL_NAMES = new Set([
    "HV_TERMINAL", "HV_TERMINAL_2", "LV_TERMINAL", "LINE_TERMINAL",
    "LOAD_TERMINAL", "GROUND_TERMINAL",
  ]);

  /**
   * Convenience wrapper around insertBlock: auto-attaches the standard ATTRIB
   * payload (FEATURE_ID / BLOCK_NAME / TYPE / EQUIPMENT_TYPE / LAYER /
   * POLE_NUMBER / ROTATION / STATUS / SCALE / INSTALLATION_TYPE / COORD_X /
   * COORD_Y) so every equipment INSERT carries feature metadata AutoCAD can
   * read from its Properties palette, and publishes the block's named
   * connection points (`conn:<featureId>:<NAME>`) so cables and jumpers snap
   * to real hardware terminals instead of symbol centers.
   */
  const insBlk = (
    blockName: string, layer: string,
    x: number, y: number, size: number, rot: number,
    meta: { featureId: string; type: string; equipmentType?: string; installation?: string },
    color?: number,
  ): string => {
    const bd = blocksByName.get(blockName);
    const attribs = buildAttribs(meta.featureId, meta.type, layer, rot, size / S || 1, x, y, {
      BLOCK_NAME: blockName,
      EQUIPMENT_TYPE: meta.equipmentType ?? meta.type,
      POLE_NUMBER: currentPole?.label ?? "",
      STATUS: "EXISTING",
      INSTALLATION_TYPE: meta.installation
        ?? (blockName === "BLK_POLE" ? "GROUND_SET"
          : blockName === "BLK_GUY_ANCHOR" ? "GROUND_ANCHOR" : "POLE_MOUNTED"),
    });
    // Publish named connection points for this placement.
    for (const cp of connectionPointsFor(blockName, x, y, size, rot)) {
      const key = `conn:${meta.featureId}:${cp.name}`;
      setSnap(key, cp.x, cp.y);
      if (currentPole) setSnap(`${currentPole.id}|${key}`, cp.x, cp.y);
    }
    return insertBlock(ctx, blockName, layer, x, y, size, rot, color, attribs, bd?.attdefs);
  };

  /** Draw a jumper between two named connection points on the same pole. */
  const jumper = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    if (Math.hypot(to.x - from.x, to.y - from.y) < 1e-9) return;
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2 + Math.hypot(to.x - from.x, to.y - from.y) * 0.18;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const inv = 1 - t;
      pts.push([
        inv * inv * from.x + 2 * inv * t * mx + t * t * to.x,
        inv * inv * from.y + 2 * inv * t * my + t * t * to.y,
      ]);
    }
    entities.push(lwpolyline(ctx, "JUMPERS", pts, { color: AC_COLORS.JUMPERS, width: 0.08 * S }));
  };


  /**
   * Map of DXF-world snap points for span endpoints. Keys mirror the endpoint
   * IDs produced by src/components/pole-designer/autoWire.ts (`ins:<id>`,
   * `arm:<crossarmId>:<slot>`, `ring:<id>`, `bolt:<id>`, `xfmr:<id>`) plus a
   * generic `att:<attachmentId>` fallback and per-pole trunk-level buckets
   * `pole:<id>:<hFtRounded>`. Populated while drawing each pole so span
   * rendering can connect insulator-to-insulator across poles.
   */
  const snapPoints = new Map<string, { x: number; y: number }>();
  const setSnap = (key: string, x: number, y: number) => {
    if (!snapPoints.has(key)) snapPoints.set(key, { x, y });
  };

  const projectGps = (lat: number, lng: number): { x: number; y: number } => {
    if (outCrs === "EPSG:4326") return { x: lng, y: lat };
    const projected = projectFromWgs84(lat, lng, outCrs);
    if (!projected) throw new Error(`Cannot transform WGS84 coordinates to ${outCrs}`);
    return projected;
  };

  /**
   * Convert a pole-local ENU offset to the selected CRS. When GPS exists, this
   * preserves the pole's exact stored lat/lng as the insertion point and only
   * offsets attachments from that base; no local layout origin is subtracted.
   */
  const projectPoleOffset = (pl: PoleState, eastFt = 0, northFt = 0): { x: number; y: number } => {
    if (validGps(pl)) {
      const p = offsetLatLng(pl.gpsLat, pl.gpsLng, eastFt, northFt);
      return projectGps(p.lat, p.lng);
    }
    return { x: (pl.layoutX_ft + eastFt) * U, y: ((pl.layoutZ_ft ?? 0) + northFt) * U };
  };

  const poleWorld = new Map<string, { x: number; y: number }>();



  // ---- ELEVATION LAYOUT (default) ----------------------------------------
  if (layout === "elevation") {
    const sortedPoles = [...poles].sort((a, b) => (a.layoutX_ft ?? 0) - (b.layoutX_ft ?? 0));
    const spacing = (opts.elevationPoleSpacing_ft ?? 40);

    // Assign a horizontal X (ft) to each pole. Use layoutX_ft if it spans a
    // reasonable range; otherwise fall back to even spacing so the drawing
    // never collapses to a single column.
    const xs = sortedPoles.map((p) => p.layoutX_ft ?? 0);
    const spread = xs.length > 1 ? (Math.max(...xs) - Math.min(...xs)) : 0;
    const useLayoutX = spread >= spacing * 0.5;
    const poleX = new Map<string, number>();
    for (let i = 0; i < sortedPoles.length; i++) {
      poleX.set(sortedPoles[i].id, useLayoutX ? xs[i] - xs[0] : i * spacing);
    }

    const groundY = 0;
    const trunkHalfWidth = 0.35; // ft

    // Ground line spanning the whole drawing.
    if (includeGround && sortedPoles.length) {
      const first = poleX.get(sortedPoles[0].id)!;
      const last = poleX.get(sortedPoles[sortedPoles.length - 1].id)!;
      const gxA = (first - spacing * 0.5) * U;
      const gxB = (last + spacing * 0.5) * U;
      entities.push(line(ctx, "GROUND", gxA, groundY, gxB, groundY));
      touch(gxA, groundY - 5 * U); touch(gxB, groundY + 5 * U);
    }

    // Per-attachment stack tracker so horizontally-stacked equipment at the
    // same height doesn't overlap.
    const rightCursor = new Map<string, number>(); // key `${poleId}|${yBucket}`

    for (const pl of sortedPoles) {
      currentPole = pl;
      const px = poleX.get(pl.id)! * U;

      const topY = aboveGroundHeight(pl) * U;
      touch(px, groundY); touch(px, topY);

      // Trunk: filled rectangle from ground to top (embed shown as dashed
      // sub-ground stub).
      const tw = trunkHalfWidth * U;
      entities.push(solid(ctx, "POLES",
        [px - tw, groundY], [px + tw, groundY],
        [px + tw, topY], [px - tw, topY], AC_COLORS.POLES));
      entities.push(lwpolyline(ctx, "POLES",
        [[px - tw, groundY], [px + tw, groundY], [px + tw, topY], [px - tw, topY]],
        { closed: true }));
      // Embedded portion below grade
      entities.push(lwpolyline(ctx, "POLES", [
        [px - tw, groundY], [px - tw, groundY - pl.groundEmbed_ft * U],
        [px + tw, groundY - pl.groundEmbed_ft * U], [px + tw, groundY],
      ]));
      addSymbolBox(`pole:${pl.id}`, px, topY / 2, tw);

      // Pole label below ground
      const poleLabel = `${pl.label} (${pl.type})`;
      const psize = estimateLabelSize(poleLabel, SC.labelSize);
      anchors.push({
        id: `label:pole:${pl.id}`,
        anchorX: px, anchorY: groundY - pl.groundEmbed_ft * U - 1.5 * S,
        x: px - psize.w / 2,
        y: groundY - pl.groundEmbed_ft * U - 1.5 * S - psize.h,
        width: psize.w, height: psize.h,
        priority: 5,
      });
      stash(poleLabel, AC_COLORS.POLES, SC.labelSize);
      touch(px, groundY - pl.groundEmbed_ft * U - 4 * S);

      // Attachments — draw at their heightFromTop.
      const usableTop = aboveGroundHeight(pl);
      for (const a of pl.attachments) {
        const h = a.heightFromTop ?? 0;
        const attachAglFt = usableTop - h;
        const ay = attachAglFt * U;
        const subtype = propStr(a, "subtype") ?? a.kind;

        if (a.kind === "crossarm") {
          const armFt = Math.max(2, Number(a.props?.size_ft) || 8);
          const len = armFt * U;
          // Draw crossarm as a proper BLOCK INSERT so it carries ATTRIBs.
          const acx = px + (Number(a.props?.armCenterOffset_ft) || 0) * U;
          entities.push(insBlk("BLK_CROSSARM", "CROSS_ARMS",
            acx, ay, len / 2, 0,
            { featureId: a.id, type: `Crossarm ${armFt}ft` }));
          addSymbolBox(a.id, acx, ay, len / 2);
          touch(acx - len / 2, ay + 1 * S); touch(acx + len / 2, ay - 1 * S);

          // Insulators snap onto crossarm slot positions (matches
          // localAnchorOffset() and autoWire.listOrdinalEndpoints() so cross-
          // pole conductors connect insulator-to-insulator).
          const hasExplicit = pl.attachments.some((x) => x.kind === "insulator" && String(x.props.crossarmId) === a.id);
          const qty = a.props?.armSlots === undefined && !hasExplicit && Number(a.props?.insulatorQty ?? 0) > 0
            ? Number(a.props?.insulatorQty)
            : 0;
          const insSize = SZ.insulator * S;
          for (let i = 0; i < qty; i++) {
            const s01 = qty === 1 ? 0 : (i / (qty - 1)) * 2 - 1;
            const ix = px + s01 * (len / 2) * 0.85;
            const iy = ay + 0.15 * S;                    // sit on top of arm
            const tipY = iy + insSize;                   // cable snap = tip
            entities.push(insBlk("BLK_INSULATOR", "INSULATORS",
              ix, iy, insSize, 0,
              { featureId: `${a.id}#${i}`, type: `Insulator slot ${i + 1}` }));
            setSnap(`arm:${a.id}:${i}`, ix, tipY);
        setSnap(`${pl.id}|` + `arm:${a.id}:${i}`, ix, tipY);
            addSymbolBox(`ins:${a.id}:${i}`, ix, iy + insSize / 2, insSize);
            touch(ix, tipY + insSize);
          }
          // Label crossarm to the right.
          const asize = estimateLabelSize(a.name || "Crossarm", SC.equipLabelSize);
          anchors.push({
            id: `label:${a.id}`,
            anchorX: px + len / 2, anchorY: ay,
            x: px + len / 2 + 0.6 * S, y: ay - asize.h / 2,
            width: asize.w, height: asize.h,
          });
          stash(`${a.name || "Crossarm"} @${attachAglFt.toFixed(1)}ft`,
            AC_COLORS.CROSS_ARMS, SC.equipLabelSize);
          continue;
        }

        if (a.kind === "insulator") {
          // Pole-mounted insulator (no crossarm): snap to pole edge.
          const insSize = SZ.insulator * S;
          const ix = px + tw + insSize * 0.5;
          const iy = ay;
          entities.push(insBlk("BLK_INSULATOR", "INSULATORS",
            ix, iy, insSize, 0, { featureId: a.id, type: "Insulator" }));
          setSnap(`ins:${a.id}`, ix, iy + insSize);
        setSnap(`${pl.id}|` + `ins:${a.id}`, ix, iy + insSize);
          setSnap(`att:${a.id}`, ix, iy + insSize);
        setSnap(`${pl.id}|` + `att:${a.id}`, ix, iy + insSize);
          addSymbolBox(a.id, ix, iy, insSize);
          touch(ix + insSize, iy + insSize);
          continue;
        }

        if (a.kind === "guy") {
          const gg = guyGeometry(pl, a, aboveGroundHeight(pl) - a.heightFromTop);
          if (!gg.lead) continue;
          const anchorDx = gg.lead * U * Math.sign(gg.ux ?? 1);
          const gx = px + anchorDx;
          entities.push(line(ctx, "GUY_ANCHORS", px, ay, gx, groundY));
          entities.push(insBlk("BLK_GUY_ANCHOR", "GUY_ANCHORS",
            gx, groundY, SC.guyAnchor, 0,
            { featureId: a.id, type: "Guy anchor" }));
          addSymbolBox(`guy:${a.id}`, gx, groundY, SC.guyAnchor);
          touch(gx, groundY);
          const gsize = estimateLabelSize(a.name || "Guy", SC.equipLabelSize);
          anchors.push({
            id: `label:${a.id}`,
            anchorX: gx, anchorY: groundY,
            x: gx + 0.5 * S, y: groundY + 0.4 * S,
            width: gsize.w, height: gsize.h,
          });
          stash(`${a.name || "Guy"} · ${guyDescription(a.props)}`, AC_COLORS.GUY_ANCHORS, SC.equipLabelSize);
          continue;
        }

        const cfg = KIND_CONFIG[subtype];
        if (!cfg) continue;

        // Horizontal stacking on the pole edge so co-height equipment doesn't
        // overlap. Insertion snaps to the pole's right edge.
        const bucket = `${pl.id}|${Math.round(attachAglFt * 2) / 2}`;
        const size = cfg.size * S;
        const prev = rightCursor.get(bucket) ?? (tw + 0.3 * S);
        const cx = px + prev + size;
        rightCursor.set(bucket, prev + size * 2 + 0.4 * S);

        entities.push(insBlk(cfg.block, cfg.layer, cx, ay, size, 0,
          { featureId: a.id, type: cfg.labelPrefix || subtype }, cfg.labelColor));
        addSymbolBox(a.id, cx, ay, size);
        // Snap point for cables terminating at this attachment (e.g. transformer
        // bushings, riser hookups) — pick the block's outward edge.
        setSnap(`att:${a.id}`, cx, ay + size * 0.6);
        setSnap(`${pl.id}|` + `att:${a.id}`, cx, ay + size * 0.6);
        setSnap(`xfmr:${a.id}`, cx, ay + size * 0.9);
        setSnap(`${pl.id}|` + `xfmr:${a.id}`, cx, ay + size * 0.9);
        setSnap(`ring:${a.id}`, cx, ay);
        setSnap(`${pl.id}|` + `ring:${a.id}`, cx, ay);
        setSnap(`bolt:${a.id}`, cx, ay);
        setSnap(`${pl.id}|` + `bolt:${a.id}`, cx, ay);
        setSnap(`gw:${a.id}`, cx, ay);
        setSnap(`${pl.id}|` + `gw:${a.id}`, cx, ay);
        touch(cx + size, ay + size); touch(cx - size, ay - size);

        const kva = propStr(a, "kva");
        const kvaPrefix = (subtype === "transformer" && kva) ? `${kva} kVA ` : "";
        const kvaSuffix = (subtype === "transformer" && kva) ? ` ${kva}kVA` : "";
        const base = a.name || cfg.labelPrefix || subtype;
        const text = `${kvaPrefix}${base} @${attachAglFt.toFixed(1)}ft${kvaSuffix}`;
        const lsize = estimateLabelSize(text, SC.equipLabelSize);
        anchors.push({
          id: `label:${a.id}`,
          anchorX: cx, anchorY: ay,
          x: cx + size + 0.5 * S, y: ay - lsize.h / 2,
          width: lsize.w, height: lsize.h,
        });
        stash(text, cfg.labelColor, SC.equipLabelSize);
      }
    }

    // Conductors: pole-to-pole between the actual snap points published by
    // each pole's insulator/attachment INSERT. Falls back to the mid-height
    // approximation only when a span's fromRef/toRef isn't in the snap map.
    for (const s of spans) {
      const a = sortedPoles.find((q) => q.id === s.fromPoleId);
      const b = sortedPoles.find((q) => q.id === s.toPoleId);
      if (!a || !b) continue;
      const ax = poleX.get(a.id)! * U;
      const bx = poleX.get(b.id)! * U;

      // Resolve endpoint snap points from the map. Try the ref verbatim, then
      // by attachment id, then fall back to trunk-level.
      const findSnap = (pl: PoleState, refX: number, ref: string): { x: number; y: number } => {
        const attId = ref.includes(":") ? ref.split(":")[1] : ref;
        // Pole-scoped first — a bare attachment id shared by both endpoints
        // must not collapse the conductor onto a single point.
        const scoped = snapPoints.get(`${pl.id}|${ref}`) ?? snapPoints.get(`${pl.id}|att:${attId}`);
        if (scoped) return scoped;
        const ownsAtt = pl.attachments.some((x) => x.id === attId);
        const direct = ownsAtt ? snapPoints.get(ref) : undefined;
        if (direct) return direct;
        const byAtt = ownsAtt ? snapPoints.get(`att:${attId}`) : undefined;
        if (byAtt) return byAtt;
        // Fallback: mid-height on trunk at the referenced attachment's h.
        const att = pl.attachments.find((x) => x.id === attId);
        const hFromTop = att?.heightFromTop ?? 2;
        const yAtt = (aboveGroundHeight(pl) - hFromTop) * U;
        return { x: refX, y: yAtt };
      };
      const pA = findSnap(a, ax, s.fromRef);
      const pB = findSnap(b, bx, s.toRef);
      const color = CONDUCTOR_COLOR[s.conductorType] ?? 7;
      if (Math.hypot(pB.x - pA.x, pB.y - pA.y) > 1e-9) {
        // Parabolic sag between the two attachment points (16 segments).
        const sag = Math.max(0, Number(s.sag_ft) || 0) * U;
        const pts: Array<[number, number]> = [];
        const N = sag > 0 ? 16 : 1;
        for (let i = 0; i <= N; i++) {
          const t = i / N;
          pts.push([
            pA.x + (pB.x - pA.x) * t,
            pA.y + (pB.y - pA.y) * t - 4 * sag * t * (1 - t),
          ]);
        }
        entities.push(lwpolyline(ctx, "CONDUCTORS", pts, { color, width: 0.15 * S }));
      }
      const mx = (pA.x + pB.x) / 2;
      const my = (pA.y + pB.y) / 2;
      const label = `${s.conductorType.toUpperCase()} ${s.size}${s.phase ? ` P${s.phase}` : ""}`;
      const size = estimateLabelSize(label, SC.equipLabelSize);
      anchors.push({
        id: `span:${s.id}`,
        anchorX: mx, anchorY: my,
        x: mx - size.w / 2, y: my + 0.6 * S,
        width: size.w, height: size.h,
      });
      stash(label, color, SC.equipLabelSize);
    }


    // Skip the plan-view pole loop below.
  } else {

  // ---- POLES + attachments ------------------------------------------------

  for (const pl of poles) {
    currentPole = pl;
    const base = projectPoleOffset(pl);

    const x = base.x, y = base.y;
    poleWorld.set(pl.id, base);
    touch(x, y);

    entities.push(insBlk("BLK_POLE", "POLES", x, y, SC.poleRadius, 0,
      { featureId: pl.id, type: `Pole ${pl.type}` }));
    addSymbolBox(`pole:${pl.id}`, x, y, SC.poleRadius);

    const poleLabel = `${pl.label} (${pl.type})`;
    const psize = estimateLabelSize(poleLabel, SC.labelSize);
    // Anchor the pole label to the north-east so it doesn't collide with the
    // preferred transformer slot (which is due north).
    anchors.push({
      id: `label:pole:${pl.id}`,
      anchorX: x, anchorY: y,
      x: x + SC.poleRadius + 1.2 * S,
      y: y + SC.poleRadius + 1.2 * S,
      width: psize.w, height: psize.h,
      priority: 5,
    });
    stash(poleLabel, AC_COLORS.POLES, SC.labelSize);


    // Crossarms — one per mount side; if multiple, offset yaw by 45° each so
    // they never render on top of each other. Kept out of the polar-slot ring
    // because they extend a full length rather than a small symbol footprint.
    for (const a of pl.attachments) {
      if (a.kind !== "crossarm") continue;
      const side = (a.props.mountSide as MountSide) ?? "front";
      const dir = sideVec(side);
      const length = (Number(a.props.size_ft) || 8) * U;
      const frame = resolveCrossarmFrame(a, aboveGroundHeight(pl), pl.type, pl);
      const axis = rotatePoleOffset(frame.axis, pl), center = rotatePoleOffset(frame.center, pl);
      const yawDeg = Math.atan2(-axis.z, axis.x) * 180 / Math.PI;
      const cx = x + center.x * U;
      const cy = y - center.z * U;
      entities.push(insBlk("BLK_CROSSARM", "CROSS_ARMS",
        cx, cy, length / 2, yawDeg,
        { featureId: a.id, type: `Crossarm ${Number(a.props.size_ft) || 8}ft` }));
      addSymbolBox(`crossarm:${a.id}`, cx, cy, length / 2);
      const hasExplicitPlan = pl.attachments.some((x) => x.kind === "insulator" && String(x.props.crossarmId) === a.id);
      const qty = a.props.armSlots === undefined && !hasExplicitPlan && Number(a.props.insulatorQty ?? 0) > 0
        ? Number(a.props.insulatorQty)
        : 0;
      const yawRad = (yawDeg * Math.PI) / 180;
      const ux = Math.cos(yawRad), uy = Math.sin(yawRad);
      for (let i = 0; i < qty; i++) {
        const slot = qty === 1 ? 0 : (i / (qty - 1)) * 2 - 1;
        const ix = cx + ux * (length / 2) * 0.85 * slot;
        const iy = cy + uy * (length / 2) * 0.85 * slot;
        setSnap(`arm:${a.id}:${i}`, ix, iy);
        setSnap(`${pl.id}|arm:${a.id}:${i}`, ix, iy);
      }
      const asize = estimateLabelSize(a.name, SC.equipLabelSize);
      anchors.push({
        id: `label:${a.id}`,
        anchorX: cx, anchorY: cy,
        x: cx + dir.dx * (length / 2 + 0.5 * S),
        y: cy + dir.dy * (length / 2 + 0.5 * S),
        width: asize.w, height: asize.h,
      });
      stash(a.name || "Cross Arm", AC_COLORS.CROSS_ARMS, SC.equipLabelSize);
      touch(cx + length / 2, cy + length / 2);
      touch(cx - length / 2, cy - length / 2);
    }

    // Guys — long radial lines to a distant anchor. Keep them off the ring
    // (they carry their own geometry) but reserve a symbol box at the anchor.
    for (const a of pl.attachments) {
      if (a.kind !== "guy") continue;
      const gg = guyGeometry(pl, a, aboveGroundHeight(pl) - a.heightFromTop);
      if (!gg.lead || gg.ux === null || gg.uz === null) continue;
      const rad = Math.atan2(-gg.uz, gg.ux);
      const dist = gg.lead * U;
      const ax = x + Math.cos(rad) * dist;
      const ay = y + Math.sin(rad) * dist;
      const sx = x + Math.cos(rad) * SC.poleRadius;
      const sy = y + Math.sin(rad) * SC.poleRadius;
      entities.push(line(ctx, "GUY_ANCHORS", sx, sy, ax, ay));
      entities.push(insertBlock(ctx, "BLK_GUY_ANCHOR", "GUY_ANCHORS",
        ax, ay, SC.guyAnchor, 0));
      addSymbolBox(`guy:${a.id}`, ax, ay, SC.guyAnchor);
      touch(ax, ay);
      const gsize = estimateLabelSize(a.name, SC.equipLabelSize);
      anchors.push({
        id: `label:${a.id}`,
        anchorX: ax, anchorY: ay,
        x: ax + Math.cos(rad) * 1.0 * S,
        y: ay + Math.sin(rad) * 1.0 * S,
        width: gsize.w, height: gsize.h,
      });
      stash(`${a.name || "Guy"} · ${guyDescription(a.props)}`, AC_COLORS.GUY_ANCHORS, SC.equipLabelSize);
    }

    // Every other equipment kind — arranged as non-overlapping slots on the
    // pole ring. Positions are computed in feet then scaled to drawing units.
    const arranged = arrangeAroundPole(pl, 0, 0, SZ.poleRadius);
    for (const slot of arranged) {
      const px = x + slot.cx * S;
      const py = y + slot.cy * S;
      const psz = slot.cfg.size * S;
      const slotDeg = (slot.angleRad * 180) / Math.PI;

      // Streetlight / service — block geometry extends outward, so rotate it
      // to point along the slot's radial direction and anchor at the pole edge.
      const isArm = slot.cfg.block === "BLK_STREETLIGHT" || slot.cfg.block === "BLK_SERVICE";
      if (isArm) {
        const armX = x + Math.cos(slot.angleRad) * SC.poleRadius;
        const armY = y + Math.sin(slot.angleRad) * SC.poleRadius;
        entities.push(insBlk(slot.cfg.block, slot.cfg.layer,
          armX, armY, S, slotDeg,
          { featureId: slot.a.id, type: slot.cfg.labelPrefix || slot.a.kind }, slot.cfg.labelColor));
        // The lamp head lives ~3 ft along the arm in block coords.
        const headX = armX + Math.cos(slot.angleRad) * 3 * S;
        const headY = armY + Math.sin(slot.angleRad) * 3 * S;
        addSymbolBox(slot.a.id, headX, headY, 0.8 * S);
        touch(headX + 1.2 * S, headY + 1.2 * S);
        touch(headX - 1.2 * S, headY - 1.2 * S);
        const lsize = estimateLabelSize(slot.label, SC.equipLabelSize);
        anchors.push({
          id: `label:${slot.a.id}`,
          anchorX: headX, anchorY: headY,
          x: headX + Math.cos(slot.angleRad) * 0.8 * S,
          y: headY + Math.sin(slot.angleRad) * 0.8 * S,
          width: lsize.w, height: lsize.h,
        });
        stash(slot.label, slot.cfg.labelColor, SC.equipLabelSize);
        continue;
      }

      // Short leader from pole edge to the symbol edge — draftsman convention
      // for pole-mounted equipment (fuse, arrester, transformer, etc.).
      const dx = px - x, dy = py - y;
      const d = Math.hypot(dx, dy);
      if (d > SC.poleRadius + psz + 0.05 * S) {
        const ux = dx / d, uy = dy / d;
        entities.push(line(ctx, slot.cfg.layer,
          x + ux * SC.poleRadius, y + uy * SC.poleRadius,
          px - ux * psz, py - uy * psz));
      }

      // Yaw the block along its slot angle so labels/branding read outward.
      entities.push(insBlk(slot.cfg.block, slot.cfg.layer,
        px, py, psz, slotDeg,
        { featureId: slot.a.id, type: slot.cfg.labelPrefix || slot.a.kind }, slot.cfg.labelColor));
      for (const k of [`att:${slot.a.id}`, `${slot.a.kind}:${slot.a.id}`,
        ...(slot.a.kind === "insulator" ? [`ins:${slot.a.id}`] : [])]) {
        setSnap(k, px, py);
        setSnap(`${pl.id}|${k}`, px, py);
      }
      addSymbolBox(slot.a.id, px, py, psz);
      touch(px + psz, py + psz);
      touch(px - psz, py - psz);

      // Initial label position: radially further outward than the symbol so
      // it doesn't overlap the pole trunk or adjacent slots.
      const lsize = estimateLabelSize(slot.label, SC.equipLabelSize);
      const labelR = SZ.poleRadius + slot.cfg.standoff + slot.cfg.size * 2 + 0.6;
      const lx = x + Math.cos(slot.angleRad) * labelR * S - lsize.w / 2;
      const ly = y + Math.sin(slot.angleRad) * labelR * S - lsize.h / 2;
      anchors.push({
        id: `label:${slot.a.id}`,
        anchorX: px, anchorY: py,
        x: lx, y: ly,
        width: lsize.w, height: lsize.h,
      });
      stash(slot.label, slot.cfg.labelColor, SC.equipLabelSize);
    }

    // ---- terminals + equipment jumpers ------------------------------------
    // Mark every published electrical terminal on this pole, then jumper the
    // transformer HV bushing to its cutout and arrester the way a utility
    // drawing shows the connection.
    const connOf = (attId: string, name: string) =>
      snapPoints.get(`${pl.id}|conn:${attId}:${name}`);
    for (const a of pl.attachments) {
      for (const name of TERMINAL_NAMES) {
        const pt = connOf(a.id, name);
        if (!pt) continue;
        entities.push(insertBlock(ctx, "BLK_TERMINAL", "TERMINALS",
          pt.x, pt.y, 0.12 * S, 0, AC_COLORS.TERMINALS));
        touch(pt.x, pt.y);
      }
    }
    const xfmr = pl.attachments.find((a) => a.kind === "transformer");
    if (xfmr) {
      const hv = connOf(xfmr.id, "HV_TERMINAL");
      const hv2 = connOf(xfmr.id, "HV_TERMINAL_2");
      const fuseAtt = pl.attachments.find((a) => a.kind === "fuse");
      const arrAtt = pl.attachments.find((a) => a.kind === "arrester");
      const fuseLoad = fuseAtt ? connOf(fuseAtt.id, "LOAD_TERMINAL") : undefined;
      const arrLine = arrAtt ? connOf(arrAtt.id, "LINE_TERMINAL") : undefined;
      if (hv && fuseLoad) jumper(fuseLoad, hv);
      if ((hv2 ?? hv) && arrLine) jumper(arrLine, (hv2 ?? hv)!);
    }
  }
  currentPole = null;


  // Plan conductors: route cable geometry between published equipment snap
  // points. If a span endpoint cannot be resolved, fall back to the exact pole
  // insertion coordinate instead of an offset local-layout point.
  for (const s of spans) {
    const fromPole = poles.find((p) => p.id === s.fromPoleId);
    const toPole = poles.find((p) => p.id === s.toPoleId);
    if (!fromPole || !toPole) continue;
    const fromBase = poleWorld.get(fromPole.id) ?? projectPoleOffset(fromPole);
    const toBase = poleWorld.get(toPole.id) ?? projectPoleOffset(toPole);
    const resolvePlanSnap = (pl: PoleState, ref: string, base: { x: number; y: number }) => {
      const attId = ref.includes(":") ? ref.split(":")[1] : ref;
      // Pole-scoped lookups first: a bare attachment id must never resolve to
      // an identically-named feature on the other end of the span, which would
      // collapse the conductor to a zero-length segment.
      const scoped = snapPoints.get(`${pl.id}|${ref}`) ?? snapPoints.get(`${pl.id}|att:${attId}`);
      if (scoped) return scoped;
      const ownsAtt = pl.attachments.some((a) => a.id === attId);
      const direct = ownsAtt ? snapPoints.get(ref) : undefined;
      if (direct) return direct;
      const byAtt = ownsAtt ? snapPoints.get(`att:${attId}`) : undefined;
      if (byAtt) return byAtt;
      const att = pl.attachments.find((a) => a.id === attId);
      if (att) {
        const side = sideVec((att.props.mountSide as MountSide) ?? "front");
        return { x: base.x + side.dx * SC.poleRadius, y: base.y + side.dy * SC.poleRadius };
      }
      return base;
    };
    const pA = resolvePlanSnap(fromPole, s.fromRef, fromBase);
    const pB = resolvePlanSnap(toPole, s.toRef, toBase);
    const color = CONDUCTOR_COLOR[s.conductorType] ?? AC_COLORS.CONDUCTORS;
    // A zero-length polyline is an invalid entity AutoCAD reports on load.
    if (Math.hypot(pB.x - pA.x, pB.y - pA.y) < 1e-9) continue;
    entities.push(lwpolyline(ctx, "CONDUCTORS", [[pA.x, pA.y], [pB.x, pB.y]], { color, width: 0.15 * S }));
    touch(pA.x, pA.y); touch(pB.x, pB.y);

    const label = `${s.conductorType.toUpperCase()} ${s.size}${s.phase ? ` P${s.phase}` : ""}`;
    const size = estimateLabelSize(label, SC.equipLabelSize);
    const mx = (pA.x + pB.x) / 2;
    const my = (pA.y + pB.y) / 2;
    anchors.push({
      id: `span:${s.id}`,
      anchorX: mx, anchorY: my,
      x: mx - size.w / 2, y: my + 0.8 * S,
      width: size.w, height: size.h,
    });
    stash(label, color, SC.equipLabelSize);
  }
  } // end plan-view else


  // ---- GROUND baseline (plan-view only) -----------------------------------
  if (layout !== "elevation" && includeGround && poles.length >= 2) {
    const sorted = [...poles].sort((pl, ql) => pl.layoutX_ft - ql.layoutX_ft);
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = poleWorld.get(sorted[i].id) ?? projectPoleOffset(sorted[i]);
      const b = poleWorld.get(sorted[i + 1].id) ?? projectPoleOffset(sorted[i + 1]);
      entities.push(line(ctx, "GROUND",
        a.x, a.y, b.x, b.y));
    }
  }

  // ---- LABEL COLLISION RESOLUTION -----------------------------------------
  const all: LabelBox[] = [...symbolBoxes, ...anchors];
  const resolved = resolveLabelLayout(all, {}, { padding: 0.6 * S, maxIterations: 120 });

  // Guaranteed de-collision pass: the iterative resolver can stall when many
  // labels compete for the same neighbourhood. Sweep the remaining text boxes
  // and stack any still-overlapping label upward until it is clear, so the
  // drawing never ships with unreadable annotation.
  {
    const gap = 0.4 * S;
    const boxes = resolved.filter((b) => !b.id.startsWith("sym:"));
    const fixedSyms = resolved.filter((b) => b.id.startsWith("sym:"));
    const hits = (a: typeof boxes[number], b: { finalX: number; finalY: number; width: number; height: number }) =>
      !(a.finalX + a.width + gap <= b.finalX || b.finalX + b.width + gap <= a.finalX
        || a.finalY + a.height + gap <= b.finalY || b.finalY + b.height + gap <= a.finalY);
    boxes.sort((a, b) => a.finalY - b.finalY || a.finalX - b.finalX);
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let guard = 0; guard < 200; guard++) {
        const clash = [...boxes.slice(0, i), ...fixedSyms].find((b) => hits(a, b));
        if (!clash) break;
        a.finalY = clash.finalY + clash.height + gap;
        a.moved = true;
      }
    }
  }


  for (const lb of resolved) {
    if (lb.id.startsWith("sym:")) continue;
    const orig = anchors.find((a) => a.id === lb.id);
    if (!orig) continue;
    const side = orig as unknown as { _color?: number; _text?: string; _h?: number };
    const color = side._color
      ?? (lb.id.startsWith("label:pole:") ? AC_COLORS.POLES
        : lb.id.startsWith("span:") ? AC_COLORS.CONDUCTORS
        : AC_COLORS.TEXT);

    let textStr = side._text ?? "";
    let textH = side._h ?? SC.equipLabelSize;

    // Fallback text derivation for anchors that didn't stash `_text`.
    if (!textStr) {
      if (lb.id.startsWith("label:pole:")) {
        const pl = poles.find((q) => `label:pole:${q.id}` === lb.id);
        if (pl) { textStr = `${pl.label} (${pl.type})`; textH = SC.labelSize; }
      } else if (lb.id.startsWith("span:")) {
        const s = spans.find((q) => `span:${q.id}` === lb.id);
        if (s) textStr = `${s.conductorType.toUpperCase()} ${s.size}${s.phase ? ` P${s.phase}` : ""}`;
      } else if (lb.id.startsWith("label:")) {
        const aid = lb.id.slice("label:".length);
        for (const pl of poles) {
          const a = pl.attachments.find((x) => x.id === aid);
          if (a) { textStr = a.name || a.kind; break; }
        }
      }
    }
    if (!textStr) continue;

    entities.push(mtext(ctx, "TEXT", lb.finalX, lb.finalY, textH, textStr, color, lb.width));
    touch(lb.finalX + lb.width, lb.finalY + lb.height);

    // Leader line only when the resolver had to move the label off its anchor
    // by more than a symbol-radius — keeps the drawing clean.
    if (lb.moved) {
      const cx = lb.finalX + lb.width / 2;
      const cy = lb.finalY + lb.height / 2;
      const dx = cx - lb.anchorX, dy = cy - lb.anchorY;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.5 * S) {
        entities.push(line(ctx, "DIMENSIONS", lb.anchorX, lb.anchorY, cx, cy));
      }
    }
  }


  if (!Number.isFinite(minX)) { minX = minY = 0; maxX = maxY = 100 * U; }
  const pad = Math.max(10 * U, (maxX - minX) * 0.1);

  const entitiesSection = [
    p([0, "SECTION"], [2, "ENTITIES"]),
    entities.join("\n"),
    p([0, "ENDSEC"]),
  ].join("\n");

  const tables = tableSection(h, ids, blocks);
  const blocksSec = blocksSection(h, ids, blocks);
  const objects = objectsSection(ids);
  const seed = (parseInt(h.peek(), 16) + 0x1000).toString(16).toUpperCase();
  const header = headerSection(
    minX - pad, minY - pad, maxX + pad, maxY + pad,
    seed, meta.insunits, meta.measurement,
  );

  const text = [
    header,
    classesSection(),
    tables,
    blocksSec,
    entitiesSection,
    objects,
    p([0, "EOF"]),
    "",
  ].join("\n");

  // Self-check: never hand the user a file AutoCAD would have to recover.
  if (opts.validate !== false) {
    const report = validateDxfText(text);
    if (!report.ok) {
      throw new DxfExportError(
        "The generated DXF failed AutoCAD structural validation and was not written.",
        report,
      );
    }
  }
  return text;
}

/** Thrown when the writer's own output fails structural validation. */
export class DxfExportError extends Error {
  constructor(message: string, public readonly report: DxfValidationReport) {
    super(`${message}\n${formatDxfIssues(report.issues)}`);
    this.name = "DxfExportError";
  }
}

