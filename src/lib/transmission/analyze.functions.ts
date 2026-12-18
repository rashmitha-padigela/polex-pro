// Vision-driven classifier for uploaded transmission-pole reference images.
// Runs Gemini through the Lovable AI gateway and returns a best-guess template
// id + parametric defaults the client can drop straight into `buildTransmissionPole`.
// Fails soft: on any error returns a low-confidence generic default.

import { createServerFn } from "@tanstack/react-start";
import type { TransmissionParams, TransmissionTemplateId } from "./templates";

export interface TransmissionAnalysis {
  templateId: TransmissionTemplateId;
  classification: string;   // human-readable label
  params: TransmissionParams;
  confidence: number;
  notes?: string;
  raw?: string;
}

const TEMPLATE_IDS: TransmissionTemplateId[] = [
  "wood-h-frame-115",
  "steel-lattice-single-115",
  "steel-lattice-double-230",
  "steel-lattice-double-500",
  "steel-monopole-230",
  "improved-appearance-230",
  "distribution-tangent",
  "distribution-dead-end",
];

function fallback(): TransmissionAnalysis {
  return {
    templateId: "steel-lattice-single-115",
    classification: "Transmission Tower · Steel Lattice",
    confidence: 0,
    params: {
      height_ft: 75, baseWidth_ft: 14, foundationHeight_ft: 8, circuits: 1,
      voltage_kV: 115, poleType: "steel",
      crossArmLength_ft: 20, crossArmElevation_ft: 68, crossArmSpacing_ft: 10,
      insulatorKind: "suspension", insulatorLength_ft: 4,
      conductorsPerPhase: 1, bundleSpacing_in: 18, conductorSize: "336 ACSR",
      shieldWire: true, shieldWirePosition_ft: 75,
      opgw: false, opgwPosition_ft: 73,
      vibrationDampers: false, aviationMarkers: false,
    },
  };
}

export const analyzeTransmissionImage = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { imageDataUrl?: string };
    if (!v || typeof v.imageDataUrl !== "string" || !v.imageDataUrl.startsWith("data:image/")) {
      throw new Error("imageDataUrl must be a data:image/... base64 URL");
    }
    return { imageDataUrl: v.imageDataUrl };
  })
  .handler(async ({ data }): Promise<TransmissionAnalysis> => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) return fallback();

    const prompt = `You are a certified transmission-line engineer. Look at the uploaded
reference image of a transmission pole/tower and return STRICT JSON matching:

{
  "templateId": one of ${JSON.stringify(TEMPLATE_IDS)},
  "classification": "Transmission Tower · Steel Lattice" | "Distribution Pole · Wood" | etc,
  "params": {
    "height_ft": number,           "baseWidth_ft": number,
    "foundationHeight_ft": number, "circuits": 1 | 2,
    "voltage_kV": number,          "poleType": "wood"|"concrete"|"steel",
    "crossArmLength_ft": number,   "crossArmElevation_ft": number,
    "crossArmSpacing_ft": number,
    "insulatorKind": "suspension"|"strain"|"pin"|"post",
    "insulatorLength_ft": number,
    "conductorsPerPhase": 1|2|3|4, "bundleSpacing_in": number,
    "conductorSize": string,       "shieldWire": boolean,
    "shieldWirePosition_ft": number,
    "opgw": boolean,               "opgwPosition_ft": number,
    "vibrationDampers": boolean,   "aviationMarkers": boolean
  },
  "confidence": 0..1,
  "notes": string
}

Rules:
- Choose the template that best matches the silhouette. Wood H-Frame = two poles + horizontal arm.
- Steel lattice single circuit = triangular lattice, one arm level. Double circuit = vertical stacked arms.
- Monopole = slim tapered single pole. Improved appearance = shaped/artistic pole.
- Distribution tangent = short wood pole + single crossarm with 3 pin insulators.
- Distribution dead-end = wood pole with strain insulators (angled/horizontal).
- Estimate voltage from geometry: 12–35 kV distribution, 69–138 kV small transmission, 230+ kV large, 500 kV extra-high with bundled conductors and taller towers.
- If bundle conductors are visible (multiple wires per phase), set conductorsPerPhase and bundleSpacing_in accordingly (~18 in typical).
- Shield wire is the topmost thin single wire. OPGW replaces shield with a marker/comm ball.
- Prefer overestimating attachments to underestimating.
`;

    try {
      const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Lovable-API-Key": key },
        body: JSON.stringify({
          model: "google/gemini-3-pro-preview",
          response_format: { type: "json_object" },
          messages: [
            { role: "user", content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: data.imageDataUrl } },
            ] },
          ],
        }),
      });
      if (!resp.ok) return { ...fallback(), notes: `HTTP ${resp.status}` };
      const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const parsed = safeJson(raw);
      if (!parsed) return { ...fallback(), raw };

      const templateId = (TEMPLATE_IDS as string[]).includes(String(parsed.templateId))
        ? (parsed.templateId as TransmissionTemplateId)
        : fallback().templateId;
      const fb = fallback().params;
      const p = (parsed.params ?? {}) as Record<string, unknown>;
      const params: TransmissionParams = {
        height_ft: num(p.height_ft, fb.height_ft),
        baseWidth_ft: num(p.baseWidth_ft, fb.baseWidth_ft),
        foundationHeight_ft: num(p.foundationHeight_ft, fb.foundationHeight_ft),
        circuits: (Number(p.circuits) === 2 ? 2 : 1),
        voltage_kV: num(p.voltage_kV, fb.voltage_kV),
        poleType: (["wood", "concrete", "steel"] as const).find((x) => x === p.poleType) ?? fb.poleType,
        crossArmLength_ft: num(p.crossArmLength_ft, fb.crossArmLength_ft),
        crossArmElevation_ft: num(p.crossArmElevation_ft, fb.crossArmElevation_ft),
        crossArmSpacing_ft: num(p.crossArmSpacing_ft, fb.crossArmSpacing_ft),
        insulatorKind: (["suspension", "strain", "pin", "post"] as const).find((x) => x === p.insulatorKind) ?? fb.insulatorKind,
        insulatorLength_ft: num(p.insulatorLength_ft, fb.insulatorLength_ft),
        conductorsPerPhase: (Math.min(4, Math.max(1, Math.round(Number(p.conductorsPerPhase) || 1))) as 1 | 2 | 3 | 4),
        bundleSpacing_in: num(p.bundleSpacing_in, fb.bundleSpacing_in),
        conductorSize: typeof p.conductorSize === "string" ? p.conductorSize : fb.conductorSize,
        shieldWire: Boolean(p.shieldWire ?? fb.shieldWire),
        shieldWirePosition_ft: num(p.shieldWirePosition_ft, fb.shieldWirePosition_ft),
        opgw: Boolean(p.opgw ?? fb.opgw),
        opgwPosition_ft: num(p.opgwPosition_ft, fb.opgwPosition_ft),
        vibrationDampers: Boolean(p.vibrationDampers ?? fb.vibrationDampers),
        aviationMarkers: Boolean(p.aviationMarkers ?? fb.aviationMarkers),
      };

      return {
        templateId,
        classification: typeof parsed.classification === "string" ? parsed.classification : "Transmission Tower",
        params,
        confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.5))),
        notes: typeof parsed.notes === "string" ? parsed.notes : undefined,
      };
    } catch (e) {
      return { ...fallback(), notes: (e as Error).message };
    }
  });

function num(v: unknown, def: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function safeJson(s: string): Record<string, unknown> | null {
  if (!s) return null;
  const cleaned = s.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* noop */ }
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as Record<string, unknown>; } catch { return null; }
}
