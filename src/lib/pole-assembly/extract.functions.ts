// ============================================================================
// Assembly extraction (PDF drawing / photograph -> PoleAssemblyConfig input)
// ----------------------------------------------------------------------------
// The model is instructed to OMIT anything it cannot read off the source.
// Omitted keys become "undetected" fields in the review step — the app never
// substitutes an invented dimension silently.
// ============================================================================

import { createServerFn } from "@tanstack/react-start";

export interface ExtractedCrossarm {
  armType?: string;
  length_ft?: number;
  thickness_in?: number;
  material?: string;
  heightFromTop_ft?: number;
  mountSide?: "front" | "back" | "left" | "right";
  rotation_deg?: number;
  insulatorQty?: number;
  phaseSpacing_in?: number;
}

export interface ExtractedInsulator {
  type?: string;
  crossarmIndex?: number;
  slot?: number;
  mount?: "pole-top" | "pole-side" | "crossarm";
  mountSide?: "front" | "back" | "left" | "right";
  heightFromTop_ft?: number;
  phase?: string;
  orientation?: "vertical" | "horizontal";
  flipped?: boolean;
  deadEnd?: boolean;
  height_in?: number;
  diameter_in?: number;
}

export interface ExtractedEquipment {
  kind: string;
  name?: string;
  heightFromTop_ft?: number;
  mountSide?: "front" | "back" | "left" | "right";
  rotation_deg?: number;
  kva?: number;
  rating_A?: number;
  voltage_kV?: number;
  width_in?: number;
  height_in?: number;
  depth_in?: number;
  notes?: string;
}

export interface ExtractedAssembly {
  label?: string;
  poleType?: "wood" | "concrete" | "steel" | "iron";
  height_ft?: number;
  poleClass?: string;
  species?: string;
  groundEmbed_ft?: number;
  buttDiameter_in?: number;
  topDiameter_in?: number;
  phases?: "single" | "two" | "three" | "three-double";
  neutral?: boolean;
  deadEnd?: "none" | "left" | "right" | "double" | "corner" | "vertical" | "horizontal";
  unitCode?: string;
  gpsLat?: number;
  gpsLng?: number;
  crossarms: ExtractedCrossarm[];
  insulators: ExtractedInsulator[];
  equipment: ExtractedEquipment[];
  notes: string[];
}

export interface AssemblyExtraction {
  assemblies: ExtractedAssembly[];
  /** e.g. "1/4in = 1ft" when the drawing carries a scale bar. */
  drawingScale?: string;
  warnings: string[];
  confidence: number;
  raw?: string;
}

const SCHEMA_PROMPT = `Return STRICT JSON of exactly this shape (no prose, no markdown fences):
{
  "drawingScale": string,          // omit when the source shows no scale
  "assemblies": [
    {
      "label": string,
      "poleType": "wood"|"concrete"|"steel"|"iron",
      "height_ft": number,
      "poleClass": string,
      "species": string,
      "groundEmbed_ft": number,
      "buttDiameter_in": number,
      "topDiameter_in": number,
      "phases": "single"|"two"|"three"|"three-double",
      "neutral": boolean,
      "deadEnd": "none"|"left"|"right"|"double"|"corner"|"vertical"|"horizontal",
      "unitCode": string,          // construction assembly unit if the sheet names one
      "gpsLat": number, "gpsLng": number,
      "crossarms": [
        { "armType": "Tangent"|"Dead-End", "length_ft": number, "thickness_in": number,
          "material": string, "heightFromTop_ft": number,
          "mountSide": "front"|"back"|"left"|"right", "rotation_deg": number,
          "insulatorQty": number, "phaseSpacing_in": number }
      ],
      "insulators": [
        { "type": string, "crossarmIndex": number, "slot": number,
          "mount": "pole-top"|"pole-side"|"crossarm",
          "mountSide": "front"|"back"|"left"|"right",
          "heightFromTop_ft": number, "phase": "A"|"B"|"C"|"N",
          "orientation": "vertical"|"horizontal", "flipped": boolean,
          "deadEnd": boolean, "height_in": number, "diameter_in": number }
      ],
      "equipment": [
        { "kind": "transformer"|"arrester"|"fuse"|"regulator"|"streetlight"|"guy"|"riser"|"groundwire"|"poletag"|"bolt"|"ringbolt",
          "name": string, "heightFromTop_ft": number,
          "mountSide": "front"|"back"|"left"|"right", "rotation_deg": number,
          "kva": number, "rating_A": number, "voltage_kV": number,
          "width_in": number, "height_in": number, "depth_in": number, "notes": string }
      ],
      "notes": [ string ]
    }
  ],
  "warnings": [ string ],
  "confidence": 0..1
}

CRITICAL RULES:
- NEVER invent a dimension, class, rating or spacing. If a value is not shown or
  cannot be measured from the drawing, OMIT the key entirely. Omission is correct;
  a guessed number is a failure.
- When the source is a dimensioned drawing, read dimension strings and the scale
  bar and convert everything to feet (lengths, mount heights) or inches
  (diameters, spacings, arm thickness).
- Mount heights are measured DOWN from the pole top.
- Dead-end structures: report the arrangement in "deadEnd" (left/right/double/
  corner/vertical/horizontal), set insulator "orientation" to "horizontal" for
  strain/dead-end strings that pull away from the arm, and set "flipped" true for
  strings terminating toward the left.
- Create one insulator entry per physical insulator, linked to its arm via
  "crossarmIndex" (0-based, indexing the "crossarms" array) and its "slot".
- Report each transformer, cutout, arrester, bracket, riser or light separately.
- Put anything ambiguous in "warnings" instead of guessing.`;

async function callGateway(
  content: Array<Record<string, unknown>>,
): Promise<AssemblyExtraction> {
  const key = process.env.LOVABLE_API_KEY;
  if (!key) {
    return { assemblies: [], warnings: ["AI is not configured for this project — extraction unavailable"], confidence: 0 };
  }
  try {
    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Lovable-API-Key": key },
      body: JSON.stringify({
        model: "google/gemini-3-pro-preview",
        response_format: { type: "json_object" },
        messages: [{ role: "user", content }],
      }),
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      const msg = resp.status === 429
        ? "AI rate limit reached — try again shortly"
        : resp.status === 402
          ? "AI credits exhausted for this workspace"
          : `AI request failed (HTTP ${resp.status}) ${text.slice(0, 160)}`;
      return { assemblies: [], warnings: [msg], confidence: 0 };
    }
    const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = json.choices?.[0]?.message?.content ?? "";
    const parsed = safeJson(raw);
    if (!parsed) return { assemblies: [], warnings: ["The model returned unreadable JSON"], confidence: 0, raw };
    return {
      assemblies: normalizeAssemblies(parsed.assemblies),
      drawingScale: typeof parsed.drawingScale === "string" ? parsed.drawingScale : undefined,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String) : [],
      confidence: clamp01(Number(parsed.confidence ?? 0.5)),
      raw,
    };
  } catch (e) {
    return { assemblies: [], warnings: [(e as Error).message], confidence: 0 };
  }
}

export const extractPoleAssembliesFromPdf = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { filename?: string; base64?: string };
    if (!v || typeof v.base64 !== "string" || !v.base64.length) throw new Error("base64 PDF content required");
    return { filename: String(v.filename ?? "drawing.pdf"), base64: v.base64 };
  })
  .handler(async ({ data }): Promise<AssemblyExtraction> => {
    return callGateway([
      {
        type: "text",
        text: `You are a utility distribution engineer reading a pole construction drawing.
Extract every pole structure it defines, with real dimensions taken from the drawing.
${SCHEMA_PROMPT}`,
      },
      { type: "file", file: { filename: data.filename, file_data: `data:application/pdf;base64,${data.base64}` } },
    ]);
  });

export const extractPoleAssemblyFromImage = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { imageDataUrl?: string; heightHint_ft?: number };
    if (!v || typeof v.imageDataUrl !== "string" || !v.imageDataUrl.startsWith("data:image/")) {
      throw new Error("imageDataUrl must be a data:image/... base64 URL");
    }
    return { imageDataUrl: v.imageDataUrl, heightHint_ft: Number(v.heightHint_ft) || undefined };
  })
  .handler(async ({ data }): Promise<AssemblyExtraction> => {
    return callGateway([
      {
        type: "text",
        text: `You are a utility distribution engineer inspecting a photograph of an
existing pole in order to recreate it as a 3D model. Identify the pole type, the
crossarm type and size, any dead-end brackets, the insulator arrangement and the
conductor count. Report ONE assembly (the pole in the foreground).
${data.heightHint_ft ? `The operator states the pole is approximately ${data.heightHint_ft} ft tall.` : ""}
${SCHEMA_PROMPT}`,
      },
      { type: "image_url", image_url: { url: data.imageDataUrl } },
    ]);
  });

// ---------------------------------------------------------------------------

function clamp01(n: number) { return Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0)); }

function safeJson(s: string): Record<string, unknown> | null {
  if (!s) return null;
  const cleaned = s.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* fallthrough */ }
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as Record<string, unknown>; } catch { return null; }
}

function num(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}
function bool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return undefined;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return allowed.find((a) => a.toLowerCase() === s);
}

const SIDES = ["front", "back", "left", "right"] as const;
const MOUNTS = ["pole-top", "pole-side", "crossarm"] as const;
const DEAD_ENDS = ["none", "left", "right", "double", "corner", "vertical", "horizontal"] as const;
const PHASES = ["single", "two", "three", "three-double"] as const;
const POLE_TYPES = ["wood", "concrete", "steel", "iron"] as const;
const EQUIP = [
  "transformer", "arrester", "fuse", "regulator", "streetlight", "guy",
  "riser", "groundwire", "poletag", "bolt", "ringbolt",
] as const;

function normalizeAssemblies(v: unknown): ExtractedAssembly[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
    .map((a) => ({
      label: str(a.label),
      poleType: oneOf(a.poleType, POLE_TYPES),
      height_ft: num(a.height_ft),
      poleClass: str(a.poleClass),
      species: str(a.species),
      groundEmbed_ft: num(a.groundEmbed_ft),
      buttDiameter_in: num(a.buttDiameter_in),
      topDiameter_in: num(a.topDiameter_in),
      phases: oneOf(a.phases, PHASES),
      neutral: bool(a.neutral),
      deadEnd: oneOf(a.deadEnd, DEAD_ENDS),
      unitCode: str(a.unitCode),
      gpsLat: num(a.gpsLat),
      gpsLng: num(a.gpsLng),
      crossarms: Array.isArray(a.crossarms)
        ? a.crossarms.filter((c): c is Record<string, unknown> => !!c && typeof c === "object").map((c: Record<string, unknown>) => ({
            armType: str(c.armType),
            length_ft: num(c.length_ft),
            thickness_in: num(c.thickness_in),
            material: str(c.material),
            heightFromTop_ft: num(c.heightFromTop_ft),
            mountSide: oneOf(c.mountSide, SIDES),
            rotation_deg: num(c.rotation_deg),
            insulatorQty: num(c.insulatorQty),
            phaseSpacing_in: num(c.phaseSpacing_in),
          }))
        : [],
      insulators: Array.isArray(a.insulators)
        ? a.insulators.filter((i): i is Record<string, unknown> => !!i && typeof i === "object").map((i: Record<string, unknown>) => ({
            type: str(i.type),
            crossarmIndex: num(i.crossarmIndex),
            slot: num(i.slot),
            mount: oneOf(i.mount, MOUNTS),
            mountSide: oneOf(i.mountSide, SIDES),
            heightFromTop_ft: num(i.heightFromTop_ft),
            phase: str(i.phase),
            orientation: oneOf(i.orientation, ["vertical", "horizontal"] as const),
            flipped: bool(i.flipped),
            deadEnd: bool(i.deadEnd),
            height_in: num(i.height_in),
            diameter_in: num(i.diameter_in),
          }))
        : [],
      equipment: Array.isArray(a.equipment)
        ? a.equipment
            .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
            .map((e: Record<string, unknown>) => {
              const kind = oneOf(e.kind, EQUIP);
              if (!kind) return null;
              return {
                kind,
                name: str(e.name),
                heightFromTop_ft: num(e.heightFromTop_ft),
                mountSide: oneOf(e.mountSide, SIDES),
                rotation_deg: num(e.rotation_deg),
                kva: num(e.kva),
                rating_A: num(e.rating_A),
                voltage_kV: num(e.voltage_kV),
                width_in: num(e.width_in),
                height_in: num(e.height_in),
                depth_in: num(e.depth_in),
                notes: str(e.notes),
              } as ExtractedEquipment;
            })
            .filter((e): e is ExtractedEquipment => e !== null)
        : [],
      notes: Array.isArray(a.notes) ? a.notes.map(String) : [],
    }));
}
