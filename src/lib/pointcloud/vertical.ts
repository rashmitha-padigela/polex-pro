// Vertical reference handling for point-cloud ground vs pole elevations.
// Supported conversion: NAD83 ellipsoid heights ↔ NAVD88 via GEOID18 (H = h − N).
// Anything else is reported, never silently converted.

export type VerticalRef = "navd88" | "ellipsoid" | "other" | "unknown";

export function cloudVerticalRef(declared: string | null, userText: string): { ref: VerticalRef; label: string } {
  const t = (declared ?? userText ?? "").trim();
  if (!t) return { ref: "unknown", label: "not declared" };
  if (/NAVD\s?_?88|North American Vertical Datum 1988/i.test(t)) return { ref: "navd88", label: `NAVD88 (${t.slice(0, 40)})` };
  if (/ellips|NAD\s?83.*h\b|^h$|GRS\s?80/i.test(t)) return { ref: "ellipsoid", label: `Ellipsoid heights (${t.slice(0, 40)})` };
  return { ref: "other", label: t.slice(0, 60) };
}

/** Pole elevation's stated reference, from its source. */
export function poleVerticalLabel(source: string | undefined, datum: string | undefined) {
  if (datum) return datum;
  if (source === "google") return "EGM96 mean sea level (Google)";
  if (source === "manual") return "as entered (datum not stated)";
  return "unknown";
}

/** Convert a cloud ground height (metres) to NAVD88 metres. Null when it cannot be done exactly. */
export function toNavd88_m(z_m: number, ref: VerticalRef, N_m: number | null): number | null {
  if (ref === "navd88") return z_m;
  if (ref === "ellipsoid") return N_m == null ? null : z_m - N_m;
  return null;
}
