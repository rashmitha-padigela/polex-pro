// Server function that runs an uploaded pole photo through Lovable AI
// Gemini vision to extract structured attachment/pole information. Returns a
// best-effort structured payload; callers fall back to heuristic placement
// if the model is unavailable or returns nothing usable.

import { createServerFn } from "@tanstack/react-start";

export interface PhotoAnalysisResult {
  height_ft?: number;
  material?: "wood" | "concrete" | "steel";
  poleClass?: string;
  orientation_deg?: number;
  attachments: Array<{
    kind:
      | "crossarm" | "insulator" | "conductor" | "transformer" | "guy"
      | "arrester" | "fuse" | "streetlight" | "groundwire" | "riser" | "poletag";
    name: string;
    heightFromTop_ft: number;
    heightRatio?: number;
    mountSide?: "front" | "back" | "left" | "right";
    phase?: "A" | "B" | "C" | "N" | "";
    notes?: string;
    confidence?: number;
  }>;
  confidence: number;
  raw?: string;
  error?: string;
}

export const analyzePolePhoto = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { imageDataUrl?: string; heightHint_ft?: number };
    if (!v || typeof v.imageDataUrl !== "string" || !v.imageDataUrl.startsWith("data:image/")) {
      throw new Error("imageDataUrl must be a data:image/... base64 URL");
    }
    return { imageDataUrl: v.imageDataUrl, heightHint_ft: v.heightHint_ft };
  })
  .handler(async ({ data }): Promise<PhotoAnalysisResult> => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) return { attachments: [], confidence: 0 };

    const prompt = `You are a certified utility distribution engineer performing a
detailed inspection of a single utility pole photograph. Return a strict JSON
object describing the pole and EVERY visible attachment with maximum accuracy.

Return JSON of exactly this shape (no prose, no markdown fences):
{
  "height_ft": number,          // estimated total pole length
  "material": "wood"|"concrete"|"steel",
  "poleClass": string,          // ANSI class (Class 1..7); best estimate
  "orientation_deg": number,    // pole visual rotation from camera N (0..359), 0=north
  "attachments": [
    { "kind": "crossarm"|"insulator"|"conductor"|"transformer"|"guy"|"arrester"|"fuse"|"streetlight"|"groundwire"|"riser"|"poletag",
      "name": string,           // human label incl. size/qty where visible
      "heightFromTop_ft": number,   // distance below the pole top in feet
      "heightRatio": number,        // 0..1 = position from top (0=top,1=butt); primary anchor
      "mountSide": "front"|"back"|"left"|"right",
      "phase": "A"|"B"|"C"|"N"|"",  // for insulators / conductors
      "notes": string }
  ],
  "confidence": 0..1
}

Detection rules (follow strictly):
- Detect EVERY visible object: pole body, crossarms (count arms and span length), each insulator on each crossarm slot,
  every conductor (primary/secondary/neutral/comm), ground wire from ground line up to bond, cable riser, transformer bank,
  arresters, fuse cutouts, street light, pole tag/number, guy wires with anchor.
- For heightRatio, measure the object's pixel position vs the visible pole. Use this as the primary height signal;
  heightFromTop_ft = heightRatio * total_pole_height.
- Crossarm insulators: create one "insulator" entry per visible bell, assigning phases A,B,C from left to right on
  the top arm, then N for a lower neutral spool.
- Ground wire: always at heightFromTop_ft = pole_height (base of pole) with mountSide=back and full-length notes.
- Each attachment MUST include "confidence": 0..1 for that single object. Only report objects you can actually see;
  never invent hidden equipment. Partially occluded objects are allowed with lower confidence.
- Identification cues: transformers = grey cylindrical/box tanks with bushings; fuse cutouts = angled porcelain/polymer
  tubes on brackets; arresters = short ribbed vertical bodies near equipment; streetlights = cantilever arm with luminaire;
  risers = vertical conduit/U-guard along the pole; guys = diagonal steel wire to ground; comm = lowest black bundled cables.
- Do not count the same physical object twice (e.g. one transformer viewed with its bracket is ONE entry).
- If the pole top or ground line is not visible, set heightRatio only for objects you can locate relative to the
  visible pole and lower the overall confidence.
${data.heightHint_ft ? `- Operator says pole is approximately ${data.heightHint_ft} ft tall — use as the total.` : ""}
`;

    try {
      const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Lovable-API-Key": key,
        },
        body: JSON.stringify({
          model: "google/gemini-3-pro-preview",
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "image_url", image_url: { url: data.imageDataUrl } },
              ],
            },
          ],
        }),
      });

      if (!resp.ok) {
        const error = resp.status === 429 ? "Too many requests — try again shortly."
          : resp.status === 402 ? "AI credits exhausted."
          : `Image analysis unavailable (HTTP ${resp.status}).`;
        return { attachments: [], confidence: 0, raw: `HTTP ${resp.status}`, error };
      }

      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const parsed = safeJson(raw);
      if (!parsed || !Array.isArray(parsed.attachments)) {
        return { attachments: [], confidence: 0, raw, error: "No readable result from image analysis." };
      }
      const hEst = numOrUndef(parsed.height_ft) ?? data.heightHint_ft;
      return {
        height_ft: numOrUndef(parsed.height_ft),
        material: (["wood", "concrete", "steel"] as const).find((m) => m === parsed.material),
        poleClass: typeof parsed.poleClass === "string" ? parsed.poleClass : undefined,
        orientation_deg: numOrUndef(parsed.orientation_deg),
        attachments: dedupe(parsed.attachments
          .filter((a: unknown) => a && typeof a === "object")
          .filter((a: Record<string, unknown>) => KINDS.includes(String(a.kind) as Kind))
          .filter((a: Record<string, unknown>) => {
            const c = Number(a.confidence);
            return !Number.isFinite(c) || c >= MIN_CONF;
          })
          .map((a: Record<string, unknown>) => {
            const ratio = Number(a.heightRatio);
            const hFromTop = Number(a.heightFromTop_ft);
            const resolvedHeight =
              Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 && hEst
                ? ratio * hEst
                : Number.isFinite(hFromTop) && hFromTop >= 0 ? (hEst ? Math.min(hFromTop, hEst) : hFromTop) : 0;
            const ac = Number(a.confidence);
            const ph = String(a.phase ?? "").toUpperCase();
            return {
              kind: String(a.kind ?? "insulator") as PhotoAnalysisResult["attachments"][number]["kind"],
              name: String(a.name ?? "Attachment"),
              heightFromTop_ft: resolvedHeight,
              heightRatio: Number.isFinite(ratio) ? ratio : undefined,
              mountSide: (["front", "back", "left", "right"] as const).find((s) => s === a.mountSide),
              phase: (["A", "B", "C", "N"] as const).find((p) => p === ph),
              notes: typeof a.notes === "string" ? a.notes : undefined,
              confidence: Number.isFinite(ac) ? Math.max(0, Math.min(1, ac)) : undefined,
            };
          })),
        confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.5))),
      };
    } catch (e) {
      return { attachments: [], confidence: 0, raw: (e as Error).message, error: "Image analysis failed." };
    }
  });

function safeJson(s: string): Record<string, unknown> | null {
  if (!s) return null;
  const cleaned = s.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try { return JSON.parse(cleaned) as Record<string, unknown>; } catch { /* noop */ }
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as Record<string, unknown>; } catch { return null; }
}

function numOrUndef(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

type Kind = PhotoAnalysisResult["attachments"][number]["kind"];
const KINDS: Kind[] = ["crossarm", "insulator", "conductor", "transformer", "guy", "arrester", "fuse", "streetlight", "groundwire", "riser", "poletag"];
const MIN_CONF = 0.35;

// Drop near-duplicate detections: same kind, side and phase within 0.5 ft.
function dedupe<T extends { kind: string; heightFromTop_ft: number; mountSide?: string; phase?: string; confidence?: number }>(list: T[]): T[] {
  const out: T[] = [];
  for (const a of list) {
    const i = out.findIndex((b) => b.kind === a.kind && b.mountSide === a.mountSide && (b.phase ?? "") === (a.phase ?? "")
      && Math.abs(b.heightFromTop_ft - a.heightFromTop_ft) < 0.5 && a.kind !== "insulator" && a.kind !== "conductor");
    if (i < 0) out.push(a);
    else if ((a.confidence ?? 0) > (out[i].confidence ?? 0)) out[i] = a;
  }
  return out;
}
