// Drawing configuration for the Plan & Profile view.
//
// This is *presentation* state only: it never mutates the project's poles,
// spans or elevations. It is persisted per project so reopening a project
// restores the sheet layout the engineer set up.

export type MapType = "roadmap" | "satellite" | "hybrid" | "terrain";

/** Per-text presentation overrides applied to any editable sheet text. */
export interface TextStyle {
  size?: number;
  family?: string;
  weight?: number;
  color?: string;
  align?: "left" | "center" | "right";
}

export type LegendSymbol =
  | "line" | "dashed-line" | "circle" | "solid-circle"
  | "square" | "solid-square" | "triangle" | "marker" | "cross";

export interface LegendItem {
  id: string;
  label: string;
  symbol: LegendSymbol;
  color: string;
  size: number;      // glyph size, sheet pt
  thickness: number; // stroke width, sheet pt
  dashed: boolean;
}

export interface LegendConfig {
  title: string;
  visible: boolean;
  dx: number; dy: number;   // user drag offset from the default footer position
  textSize: number;
  items: LegendItem[];
}

/** Free-standing text the user added to the sheet (image/plan annotation). */
export interface FreeText {
  id: string;
  text: string;
  x: number; y: number;
  style: TextStyle;
}

export const TEXT_FONTS = [
  "'Helvetica Neue', Helvetica, Arial, sans-serif",
  "Arial, sans-serif",
  "'Times New Roman', Times, serif",
  "Georgia, serif",
  "'Courier New', monospace",
];

export const LEGEND_SYMBOLS: LegendSymbol[] = [
  "line", "dashed-line", "circle", "solid-circle", "square", "solid-square", "triangle", "marker", "cross",
];

export interface DrawingConfig {
  page: { w: number; h: number; margin: number };
  plan: {
    h: number;            // plan viewport height, sheet pt
    gap: number;          // spacing between plan and profile
    scale: number;        // 0 = fit to data, otherwise 1:N drawing scale
    northDeg: number;     // 0..360 north arrow rotation
    mapOn: boolean;
    mapOpacity: number;   // 0..1
    mapType: MapType;
    labelSize: number;
  };
  profile: {
    h: number;            // 0 = use remaining sheet height
    hScale: number;       // 0 = auto, otherwise 1:N
    vScale: number;       // 0 = auto, otherwise 1:N
    autoRange: boolean;
    stStart: number; stEnd: number; stStep: number; stMinor: number;
    elMin: number; elMax: number; elStep: number; elMinor: number;
    stDecimals: number; elDecimals: number;
    stFormat: "plain" | "chainage";
    labelSize: number;
    labelSide: "left" | "right" | "both";
  };
  draw: {
    textSize: number;
    annotationSize: number;
    lineWidth: number;
    grid: boolean;
  };
  /** User-dragged annotation offsets, keyed by structure id. */
  noteOffsets: Record<string, { dx: number; dy: number }>;
  /** User-edited profile callout text, keyed by structure id (newline separated). */
  noteText: Record<string, string>;
  /** User-dragged plan label offsets, keyed by `pole:id` / `road:id` / `building:id`. */
  labelOffsets: Record<string, { dx: number; dy: number }>;
  /** User-edited plan label text, keyed the same way as labelOffsets. */
  labelText: Record<string, string>;
  /** Font overrides, keyed `note:<id>` / `label:<key>` / `free:<id>`. */
  textStyles: Record<string, TextStyle>;
  /** Editable sheet legend. */
  legend: LegendConfig;
  /** User-added free text elements. */
  freeTexts: FreeText[];
}


export type SheetPresetId = "standard" | "ansi-b" | "arch-d" | "ansi-d";

export interface SheetPreset {
  id: SheetPresetId;
  label: string;
  shortLabel: string;
  w: number;
  h: number;
  margin: number;
  planH: number;
}

export const SHEET_PRESETS: Record<SheetPresetId, SheetPreset> = {
  standard: { id: "standard", label: "Standard (1700×1150)", shortLabel: "STANDARD", w: 1700, h: 1150, margin: 12, planH: 380 },
  "ansi-b": { id: "ansi-b", label: "ANSI B (11×17″)", shortLabel: "ANSI B 11×17", w: 1224, h: 792, margin: 10, planH: 255 },
  "arch-d": { id: "arch-d", label: "ARCH D (24×36″)", shortLabel: "ARCH D 24×36", w: 2592, h: 1728, margin: 18, planH: 575 },
  "ansi-d": { id: "ansi-d", label: "ANSI D (22×34″)", shortLabel: "ANSI D 22×34", w: 2448, h: 1584, margin: 16, planH: 525 },
};

export const PAGE_PRESETS: Record<string, { w: number; h: number }> = {
  "Standard (1700×1150)": { w: 1700, h: 1150 },
  "ANSI B (11×17″)": { w: 1224, h: 792 },
  "ARCH D (24×36″)": { w: 2592, h: 1728 },
  "ANSI D (22×34″)": { w: 2448, h: 1584 },
};

export function detectSheetPreset(page: { w: number; h: number }): SheetPresetId | null {
  for (const preset of Object.values(SHEET_PRESETS)) {
    if (preset.w === page.w && preset.h === page.h) return preset.id;
  }
  return null;
}

export function applySheetPreset(cfg: DrawingConfig, presetId: SheetPresetId): DrawingConfig {
  const preset = SHEET_PRESETS[presetId];
  return {
    ...cfg,
    page: { w: preset.w, h: preset.h, margin: preset.margin },
    plan: { ...cfg.plan, h: preset.planH },
    profile: { ...cfg.profile, h: 0 },
  };
}

export const SCALE_OPTIONS = [0, 100, 200, 500, 1000, 2000];

export const DEFAULT_CONFIG: DrawingConfig = {
  page: { w: 1700, h: 1150, margin: 12 },
  plan: {
    h: 380, gap: 8, scale: 0, northDeg: 0,
    mapOn: true, mapOpacity: 0.88, mapType: "satellite", labelSize: 10,
  },
  profile: {
    h: 0, hScale: 0, vScale: 0, autoRange: true,
    stStart: 0, stEnd: 1000, stStep: 100, stMinor: 4,
    elMin: 0, elMax: 100, elStep: 20, elMinor: 4,
    stDecimals: 0, elDecimals: 0, stFormat: "plain",
    labelSize: 10, labelSide: "both",
  },
  draw: { textSize: 10, annotationSize: 9.5, lineWidth: 1, grid: true },
  noteOffsets: {},
  noteText: {},
  labelOffsets: {},
  labelText: {},
  textStyles: {},
  legend: {
    title: "LEGEND",
    visible: true,
    dx: 0, dy: 0,
    textSize: 8,
    items: [
      { id: "lg-alignment", label: "PROJECT FEATURES / ALIGNMENT", symbol: "line", color: "#111111", size: 42, thickness: 1.2, dashed: false },
      { id: "lg-conductor", label: "LIVE CONDUCTOR PROFILE", symbol: "line", color: "#22c55e", size: 42, thickness: 2, dashed: false },
      { id: "lg-structure", label: "STRUCTURE / POLE", symbol: "solid-circle", color: "#e11d48", size: 12, thickness: 1.2, dashed: false },
      { id: "lg-ground", label: "EXISTING GROUND", symbol: "dashed-line", color: "#6b4a1f", size: 42, thickness: 1.6, dashed: true },
    ],
  },
  freeTexts: [],
};


const KEY = (project: string) => `pd:planprofile:cfg:${project}`;

export function loadConfig(project: string): DrawingConfig {
  try {
    const raw = localStorage.getItem(KEY(project));
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<DrawingConfig>;
    return mergeConfig(parsed);
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveConfig(project: string, cfg: DrawingConfig) {
  try { localStorage.setItem(KEY(project), JSON.stringify(cfg)); } catch { /* quota */ }
}

export function mergeConfig(partial: Partial<DrawingConfig>): DrawingConfig {
  return {
    page: { ...DEFAULT_CONFIG.page, ...partial.page },
    plan: { ...DEFAULT_CONFIG.plan, ...partial.plan },
    profile: { ...DEFAULT_CONFIG.profile, ...partial.profile },
    draw: { ...DEFAULT_CONFIG.draw, ...partial.draw },
    noteOffsets: partial.noteOffsets ?? {},
    noteText: partial.noteText ?? {},
    labelOffsets: partial.labelOffsets ?? {},
    labelText: partial.labelText ?? {},
    textStyles: partial.textStyles ?? {},
    legend: { ...DEFAULT_CONFIG.legend, ...partial.legend, items: partial.legend?.items ?? DEFAULT_CONFIG.legend.items },
    freeTexts: partial.freeTexts ?? [],
  };
}

export function newLegendItem(index: number): LegendItem {
  return {
    id: `lg-${Date.now().toString(36)}-${index}`,
    label: "NEW LEGEND ITEM",
    symbol: "line",
    color: "#111111",
    size: 42,
    thickness: 1.2,
    dashed: false,
  };
}


/** Feet represented by one sheet point at a 1:N drawing scale (72 pt = 1 in). */
export function ftPerPt(ratio: number): number {
  return ratio / (12 * 72);
}

export function formatStation(v: number, decimals: number, format: "plain" | "chainage"): string {
  if (format === "plain") return v.toFixed(decimals);
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  const whole = Math.floor(a / 100);
  const rest = a - whole * 100;
  return `${sign}${whole}+${rest.toFixed(decimals).padStart(decimals > 0 ? 3 + decimals : 2, "0")}`;
}
