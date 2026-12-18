// Span-by-span ground clearance against the point-cloud terrain.
// Vertical clearance = cable elevation − ground elevation at the same XY,
// sampled along the whole span. Pole bases sit on the local terrain.

import type { PoleState, Span } from "@/components/pole-designer/types";
import { aboveGroundHeight } from "@/components/pole-designer/types";
import { spanAttach, measureWireToGround } from "@/lib/clearance";
import type { ClearanceSurface } from "@/components/pole-designer/nesc";
import { groundAt, type Terrain } from "./terrain";
import { tinSpanFractions } from "./tin";
import { CAT } from "./types";
import type { Dataset, Settings } from "./store";
import { designToCloud, unitToFt, unitToM } from "./store";

export type PcStatus = "pass" | "warn" | "fail" | "needs_review";

export interface PoleGround {
  poleId: string; label: string;
  ground_m: number | null; designHeight_ft: number;
  cloudHeight_ft: number | null; cloudPolePoints: number;
}

export interface SpanClearance {
  spanId: string; fromLabel: string; toLabel: string; conductor: string;
  span_ft: number;
  groundA_m: number | null; groundB_m: number | null;
  minClearance_ft: number | null; maxClearance_ft: number | null;
  minAt: { X: number; Y: number; station_ft: number; cable_m: number; ground_m: number } | null;
  required_ft: number | null; status: PcStatus;
  gapSamples: number; samples: number; uncertainty_ft: number | null;
  cloudCablePoints: number; cloudMinClearance_ft: number | null;
  cloudMinAt: { X: number; Y: number; Z: number } | null;
  issues: string[];
  /** Sampled profile in cloud coords for drawing. */
  profile: { X: number; Y: number; cable: number; ground: number | null }[];
}

export function analyzeSpans(
  poles: PoleState[], spans: Span[], terrain: Terrain | null, datasets: Dataset[],
  settings: Settings, origin: import("./store").Frame, surface: ClearanceSurface,
): { poles: PoleGround[]; spans: SpanClearance[] } {
  const u = unitToFt(settings);   // cloud units → ft
  const toM = unitToM(settings);  // cloud units → m
  const gAt = (X: number, Y: number) => (terrain ? groundAt(terrain, X, Y) : null);
  const byId = new Map(poles.map((p) => [p.id, p]));

  const poleCloudPts = (X: number, Y: number) => {
    let top = -Infinity, n = 0;
    for (const d of datasets) for (let i = 0; i < d.count; i++) {
      if (d.cat[i] !== CAT.pole) continue;
      const px = d.origin[0] + d.pos[i * 3], py = d.origin[1] + d.pos[i * 3 + 1];
      if (Math.hypot(px - X, py - Y) > settings.corridor) continue;
      n++; const z = d.origin[2] + d.pos[i * 3 + 2]; if (z > top) top = z;
    }
    return { top: n ? top : null, n };
  };

  const poleOut: PoleGround[] = poles.map((p) => {
    const { X, Y } = designToCloud(origin, u, p.layoutX_ft, p.layoutZ_ft ?? 0);
    const g = gAt(X, Y);
    const pc = poleCloudPts(X, Y);
    return {
      poleId: p.id, label: p.label, ground_m: g ? g.z * toM : null,
      designHeight_ft: aboveGroundHeight(p),
      cloudHeight_ft: g && pc.top != null ? (pc.top - g.z) * u : null, cloudPolePoints: pc.n,
    };
  });

  const out: SpanClearance[] = [];
  for (const s of spans) {
    const pA = byId.get(s.fromPoleId), pB = byId.get(s.toPoleId);
    if (!pA || !pB) continue;
    const issues: string[] = [];
    const a = spanAttach(pA, s.fromRef), b = spanAttach(pB, s.toRef);
    const hA = a.y - (pA.groundElevation_ft ?? 0), hB = b.y - (pB.groundElevation_ft ?? 0); // ft above own base
    const cA = designToCloud(origin, u, a.x, a.z), cB = designToCloud(origin, u, b.x, b.z);
    const baseA = designToCloud(origin, u, pA.layoutX_ft, pA.layoutZ_ft ?? 0), baseB = designToCloud(origin, u, pB.layoutX_ft, pB.layoutZ_ft ?? 0);
    const snappedGround = (p: PoleState) => (p.elevationSource === "pointcloud" && p.groundElevation_ft != null && Number.isFinite(p.groundElevation_ft)
      ? { z: p.groundElevation_ft / u, uncertainty: null, interpolated: false }
      : null);
    const gA = gAt(baseA.X, baseA.Y) ?? snappedGround(pA);
    const gB = gAt(baseB.X, baseB.Y) ?? snappedGround(pB);
    const horiz_ft = Math.hypot(b.x - a.x, b.z - a.z);
    const req = measureWireToGround({ poles, spans, surface }, s)?.required_ft ?? settings.minClearance_ft;
    const base: SpanClearance = {
      spanId: s.id, fromLabel: pA.label, toLabel: pB.label, conductor: `${s.conductorType} ${s.size}`,
      span_ft: horiz_ft, groundA_m: gA ? gA.z * toM : null, groundB_m: gB ? gB.z * toM : null,
      minClearance_ft: null, maxClearance_ft: null, minAt: null, required_ft: req ?? null, status: "needs_review",
      gapSamples: 0, samples: 0, uncertainty_ft: null, cloudCablePoints: 0, cloudMinClearance_ft: null, cloudMinAt: null, issues, profile: [],
    };
    if (!terrain) { issues.push("No ground surface loaded."); out.push(base); continue; }
    if (!gA || !gB) { issues.push(`No ground data at ${!gA ? pA.label : ""}${!gA && !gB ? " and " : ""}${!gB ? pB.label : ""} — cable height cannot be placed.`); out.push(base); continue; }
    const cabA = gA.z * u + hA, cabB = gB.z * u + hB; // ft
    const fractions = tinSpanFractions(terrain.tin, cA, cB, 1 / toM);
    let min = Infinity, max = -Infinity, gaps = 0, unc = 0;
    for (const t of fractions) {
      const X = cA.X + (cB.X - cA.X) * t, Y = cA.Y + (cB.Y - cA.Y) * t;
      const cable = cabA + (cabB - cabA) * t - 4 * s.sag_ft * t * (1 - t);
      const g = gAt(X, Y);
      base.profile.push({ X, Y, cable: cable / u, ground: g ? g.z : null });
      if (!g) { gaps++; continue; }
      const c = cable - g.z * u;
      if (g.uncertainty != null) unc = Math.max(unc, g.uncertainty * u);
      if (c < min) { min = c; base.minAt = { X, Y, station_ft: horiz_ft * t, cable_m: (cable / u) * toM, ground_m: g.z * toM }; }
      if (c > max) max = c;
    }
    base.samples = fractions.length; base.gapSamples = gaps;
    if (gaps) issues.push(`${gaps} of ${fractions.length} samples fall over gaps in the ground data; minimum may be missed there.`);
    if (Number.isFinite(min)) { base.minClearance_ft = min; base.maxClearance_ft = max; base.uncertainty_ft = unc || null; }
    if (base.minClearance_ft == null || req == null) base.status = "needs_review";
    else if (base.minClearance_ft < req) base.status = "fail";
    else if (base.minClearance_ft < req + settings.warnMargin_ft || gaps > 0) base.status = gaps > 0 && base.minClearance_ft >= req + settings.warnMargin_ft ? "needs_review" : "warn";
    else base.status = "pass";
    if (req == null) issues.push("No codified NESC minimum for this conductor — set a minimum clearance threshold.");
    if (datasets.some(d => d.meta?.source.includes("DEM"))) {
      issues.push("Preliminary: verify with survey before final design. DEM vertical datum and accuracy are not verified.");
      if (base.status !== "fail") base.status = "needs_review";
    }

    // Measured cable points from the cloud along the span corridor.
    const dx = cB.X - cA.X, dy = cB.Y - cA.Y, L2 = dx * dx + dy * dy || 1;
    let cmin = Infinity;
    for (const d of datasets) for (let i = 0; i < d.count; i++) {
      if (d.cat[i] !== CAT.cable) continue;
      const X = d.origin[0] + d.pos[i * 3], Y = d.origin[1] + d.pos[i * 3 + 1];
      const t = ((X - cA.X) * dx + (Y - cA.Y) * dy) / L2;
      if (t < 0 || t > 1) continue;
      if (Math.hypot(X - (cA.X + dx * t), Y - (cA.Y + dy * t)) > settings.corridor) continue;
      const g = gAt(X, Y); if (!g) continue;
      const Z = d.origin[2] + d.pos[i * 3 + 2];
      base.cloudCablePoints++;
      const c = (Z - g.z) * u;
      if (c < cmin) { cmin = c; base.cloudMinAt = { X, Y, Z }; }
    }
    if (base.cloudCablePoints) base.cloudMinClearance_ft = cmin;
    out.push(base);
  }
  return { poles: poleOut, spans: out };
}

export function clearanceCsv(r: { poles: PoleGround[]; spans: SpanClearance[] }, s: Settings): string {
  const q = (v: unknown) => (v == null ? "" : typeof v === "number" ? (Number.isFinite(v) ? v.toFixed(3) : "") : `"${String(v).replace(/"/g, '""')}"`);
  const lines = [
    `# CRS: ${s.crs || "not declared"}; vertical datum: ${s.verticalDatum || "not declared"}; cloud units: ${s.units}`,
    "pole_a,pole_b,conductor,span_ft,ground_a_m,ground_b_m,min_clearance_ft,max_clearance_ft,required_ft,status,min_x,min_y,min_station_ft,min_cable_elev_m,min_ground_elev_m,uncertainty_ft,gap_samples,samples,cloud_cable_points,cloud_min_clearance_ft,issues",
    ...r.spans.map((x) => [x.fromLabel, x.toLabel, x.conductor, x.span_ft, x.groundA_m, x.groundB_m, x.minClearance_ft, x.maxClearance_ft, x.required_ft, x.status.toUpperCase(), x.minAt?.X, x.minAt?.Y, x.minAt?.station_ft, x.minAt?.cable_m, x.minAt?.ground_m, x.uncertainty_ft, x.gapSamples, x.samples, x.cloudCablePoints, x.cloudMinClearance_ft, x.issues.join("; ")].map(q).join(",")),
    "",
    "pole,ground_m,design_above_ground_ft,cloud_measured_height_ft,cloud_pole_points",
    ...r.poles.map((p) => [p.label, p.ground_m, p.designHeight_ft, p.cloudHeight_ft, p.cloudPolePoints].map(q).join(",")),
  ];
  return lines.join("\n");
}
