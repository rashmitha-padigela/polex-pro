// Server function that ingests a PDF (base64) and asks Lovable AI to
// extract a pole design payload (poles + spans + attachments) suitable for
// hydrating the pole designer. Uses the OpenAI-compatible file part shape.

import { createServerFn } from "@tanstack/react-start";

export interface PdfExtractedPole {
  label: string;
  height_ft?: number;
  poleClass?: string;
  material?: "wood" | "concrete" | "steel";
  gpsLat?: number;
  gpsLng?: number;
  attachments: Array<{ kind: string; name: string; heightFromTop_ft: number }>;
}

export interface PdfExtractedSpan {
  fromLabel: string;
  toLabel: string;
  conductorType?: "primary" | "secondary" | "neutral" | "communication" | "transmission";
  size?: string;
  span_ft?: number;
  sag_ft?: number;
  tension_lb?: number;
}

export interface PdfExtractionResult {
  poles: PdfExtractedPole[];
  spans: PdfExtractedSpan[];
  warnings: string[];
  confidence: number;
  raw?: string;
}

export const extractFromPdf = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { filename?: string; base64?: string };
    if (!v || typeof v.base64 !== "string" || v.base64.length === 0) {
      throw new Error("base64 PDF content required");
    }
    return { filename: String(v.filename ?? "document.pdf"), base64: v.base64 };
  })
  .handler(async ({ data }): Promise<PdfExtractionResult> => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) {
      return { poles: [], spans: [], warnings: ["LOVABLE_API_KEY missing — PDF extraction disabled"], confidence: 0 };
    }

    const prompt = `You are extracting pole engineering data from a PDF. Return strict JSON:
{
  "poles": [
    { "label": string, "height_ft": number, "poleClass": string,
      "material": "wood"|"concrete"|"steel",
      "gpsLat": number, "gpsLng": number,
      "attachments": [ { "kind": string, "name": string, "heightFromTop_ft": number } ] }
  ],
  "spans": [
    { "fromLabel": string, "toLabel": string,
      "conductorType": "primary"|"secondary"|"neutral"|"communication"|"transmission",
      "size": string, "span_ft": number, "sag_ft": number, "tension_lb": number }
  ],
  "warnings": [ string ],
  "confidence": 0..1
}

Rules:
- Return only JSON, no prose or markdown.
- If a value cannot be found, omit that key (do not invent).
- Attachments kinds must be one of:
  crossarm, insulator, conductor, transformer, guy, arrester, fuse,
  regulator, streetlight, groundwire, riser, poletag, bolt, ringbolt.
`;

    const fileDataUrl = `data:application/pdf;base64,${data.base64}`;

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
                { type: "file", file: { filename: data.filename, file_data: fileDataUrl } },
              ],
            },
          ],
        }),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        return { poles: [], spans: [], warnings: [`AI HTTP ${resp.status}: ${text.slice(0, 200)}`], confidence: 0 };
      }
      const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = json.choices?.[0]?.message?.content ?? "";
      const parsed = safeJson(raw);
      if (!parsed) return { poles: [], spans: [], warnings: ["Model returned unparseable JSON"], confidence: 0, raw };
      return {
        poles: normalizePoles(parsed.poles),
        spans: normalizeSpans(parsed.spans),
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String) : [],
        confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.5))),
      };
    } catch (e) {
      return { poles: [], spans: [], warnings: [(e as Error).message], confidence: 0 };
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

function normalizePoles(v: unknown): PdfExtractedPole[] {
  if (!Array.isArray(v)) return [];
  return v.filter((p): p is Record<string, unknown> => !!p && typeof p === "object").map((p, i) => ({
    label: String(p.label ?? `Pole ${String.fromCharCode(65 + i)}`),
    height_ft: numOrUndef(p.height_ft),
    poleClass: p.poleClass != null ? String(p.poleClass) : undefined,
    material: (["wood", "concrete", "steel"] as const).find((m) => m === p.material),
    gpsLat: numOrUndef(p.gpsLat),
    gpsLng: numOrUndef(p.gpsLng),
    attachments: Array.isArray(p.attachments)
      ? p.attachments.filter((a: unknown) => a && typeof a === "object").map((a: Record<string, unknown>) => ({
          kind: String(a.kind ?? "insulator"),
          name: String(a.name ?? "Attachment"),
          heightFromTop_ft: Number(a.heightFromTop_ft ?? 0) || 0,
        }))
      : [],
  }));
}

function normalizeSpans(v: unknown): PdfExtractedSpan[] {
  if (!Array.isArray(v)) return [];
  return v.filter((s): s is Record<string, unknown> => !!s && typeof s === "object").map((s) => ({
    fromLabel: String(s.fromLabel ?? ""),
    toLabel: String(s.toLabel ?? ""),
    conductorType: (["primary", "secondary", "neutral", "communication", "transmission"] as const)
      .find((c) => c === s.conductorType),
    size: s.size != null ? String(s.size) : undefined,
    span_ft: numOrUndef(s.span_ft),
    sag_ft: numOrUndef(s.sag_ft),
    tension_lb: numOrUndef(s.tension_lb),
  }));
}

function numOrUndef(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
