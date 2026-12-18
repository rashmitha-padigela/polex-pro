// Web-grounded manufacturer spec lookup. Returns raw cited values only;
// validation and acceptance happen client-side in auto-resolve.ts.
import { createServerFn } from "@tanstack/react-start";

export interface LookupField { key: string; label: string; unit?: string }
export interface LookupItem { key: string; value: string | number; unit: string; sourceUrl: string; sourceTitle: string; confidence: number }
export interface LookupResult { items: LookupItem[]; manufacturer: string; partNumber: string; notes: string[]; error?: string }

export const lookupManufacturerSpecs = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => {
    const v = input as { category?: string; query?: string; known?: Record<string, unknown>; fields?: LookupField[] };
    if (!v?.query || typeof v.query !== "string" || v.query.trim().length < 2) throw new Error("Enter a part number, property set or model first.");
    if (!Array.isArray(v.fields) || !v.fields.length) throw new Error("No fields to resolve.");
    return {
      category: String(v.category ?? "component").slice(0, 40),
      query: v.query.trim().slice(0, 200),
      known: Object.fromEntries(Object.entries(v.known ?? {}).slice(0, 40).map(([k, x]) => [k.slice(0, 60), String(x).slice(0, 120)])),
      fields: v.fields.slice(0, 60).map(f => ({ key: String(f.key).slice(0, 60), label: String(f.label).slice(0, 80), unit: f.unit ? String(f.unit).slice(0, 20) : undefined })),
    };
  })
  .handler(async ({ data }): Promise<LookupResult> => {
    const empty = (error: string): LookupResult => ({ items: [], manufacturer: "", partNumber: "", notes: [], error });
    const key = process.env.LOVABLE_API_KEY;
    if (!key) return empty("Web lookup is not configured.");
    const prompt = `Find official specifications for this utility ${data.category}: "${data.query}".
Known attributes: ${JSON.stringify(data.known)}.
Search the web. Prefer official manufacturer catalog pages or datasheets (e.g. Hubbell, MacLean, Hughes Brothers, PUPI, Southwire, Eaton), then ANSI/ASTM/IEEE standards. Never estimate, derive or guess.
Fields wanted (key: label): ${data.fields.map(f => `${f.key}: ${f.label}`).join("; ")}.
Return ONLY json: {"manufacturer":string,"partNumber":string,"notes":[string],"items":[{"key":string,"value":number|string,"unit":string,"sourceUrl":string,"sourceTitle":string,"confidence":number}]}
Rules: include an item only when a published source states that value; sourceUrl must be the page you read; confidence 0..1 reflects how exactly the source matches this exact part; report the value in the unit printed by the source; if sources disagree add each as separate items. Omit unknown fields.`;
    let resp: Response;
    try {
      resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Lovable-API-Key": key, "X-Lovable-AIG-SDK": "fetch" },
        body: JSON.stringify({ model: "google/gemini-3.1-pro-preview", stream: true, tools: [{ type: "google_search" }], messages: [{ role: "user", content: prompt }] }),
      });
    } catch (e) { console.error("lookup fetch", e); return empty("Web lookup service unreachable."); }
    if (!resp.ok || !resp.body) {
      const body = await resp.text().catch(() => "");
      console.error("lookup status", resp.status, body.slice(0, 500));
      let msg = ""; try { msg = JSON.parse(body)?.error?.message ?? JSON.parse(body)?.message ?? ""; } catch { /* plain */ }
      return empty(resp.status === 429 ? "Too many lookups right now — try again shortly." : resp.status === 402 ? (msg || "AI credits are exhausted.") : msg || `Web lookup failed (${resp.status}).`);
    }
    const reader = resp.body.getReader(); const dec = new TextDecoder(); let buf = ""; let text = "";
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop() ?? "";
      for (const line of lines) {
        const l = line.trim(); if (!l.startsWith("data:")) continue;
        const p = l.slice(5).trim(); if (p === "[DONE]") continue;
        try { text += JSON.parse(p)?.choices?.[0]?.delta?.content ?? ""; } catch { /* partial */ }
      }
    }
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return empty("No published specifications were found for this item.");
    try {
      const j = JSON.parse(m[0]);
      const allowed = new Set(data.fields.map(f => f.key));
      const items: LookupItem[] = (Array.isArray(j.items) ? j.items : []).filter((i: LookupItem) => i && allowed.has(i.key) && i.value !== "" && i.value != null)
        .map((i: LookupItem) => ({ key: i.key, value: i.value, unit: String(i.unit ?? ""), sourceUrl: String(i.sourceUrl ?? ""), sourceTitle: String(i.sourceTitle ?? ""), confidence: Math.max(0, Math.min(1, Number(i.confidence) || 0)) }));
      return { items, manufacturer: String(j.manufacturer ?? ""), partNumber: String(j.partNumber ?? ""), notes: Array.isArray(j.notes) ? j.notes.map(String).slice(0, 10) : [] };
    } catch { return empty("Lookup returned unreadable data."); }
  });
