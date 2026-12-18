// POLE X PRO Structure Analysis Report — NESC pass/fail tables in the
// standard structural-report order, rendered in the POLE X PRO style.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { PoleState, Span } from "@/components/pole-designer/types";
import { NESC_CONSTRUCTION_GRADES, NESC_LOADING_DISTRICTS, type Severity } from "@/components/pole-designer/nesc";
import { loadCriteria } from "@/lib/pole-design/load-criteria";
import type { StructuralOptions } from "@/lib/pole-design/structural";
import { analyzeStructure, toDms } from "@/lib/pole-design/analysis-report";
import { usageVerdict } from "@/lib/pole-design/verdict";
import type { StructureImage } from "@/lib/pole-design/viewport-capture";
import { drawStructureVisuals } from "./structure-diagram";

type RGB = [number, number, number];
const INK: RGB = [12, 18, 32], STEEL: RGB = [30, 41, 59], AMBER: RGB = [234, 160, 40], MUTED: RGB = [100, 116, 139];
const SEV: Record<Severity, { t: string; c: RGB }> = {
  pass: { t: "PASS", c: [22, 163, 74] }, warn: { t: "FAIL", c: [220, 38, 38] },
  fail: { t: "FAIL", c: [220, 38, 38] }, needs_review: { t: "FAIL", c: [220, 38, 38] },
};
const f = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const lastY = (doc: jsPDF) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

export interface AnalysisMeta { project?: string; engineer?: string; notes?: string; structureImage?: StructureImage | null }

export function buildStructureAnalysisPdf(pole: PoleState, spans: Span[], opts: StructuralOptions, meta: AnalysisMeta = {}): jsPDF {
  const r = analyzeStructure(pole, spans, opts);
  const g = r.design.geometry;
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const top = 96;

  const header = () => {
    doc.setFillColor(...INK); doc.rect(0, 0, W, 64, "F");
    doc.setFillColor(...AMBER); doc.rect(0, 64, W, 3, "F");
    doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(15).text("POLE X PRO", 36, 28);
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...AMBER).text("STRUCTURE ANALYSIS REPORT · NESC", 36, 44);
    doc.setTextColor(255).setFontSize(9);
    doc.text(doc.splitTextToSize(`Pole ${pole.label}`, 245)[0], W - 36, 26, { align: "right" });
    doc.text(`${NESC_LOADING_DISTRICTS[opts.district].label} · ${NESC_CONSTRUCTION_GRADES[opts.grade].label}`, W - 36, 40, { align: "right" });
    if (meta.project) doc.text(doc.splitTextToSize(meta.project, 245)[0], W - 36, 54, { align: "right" });
  };
  const section = (title: string, y: number) => {
    if (y > H - 140) { doc.addPage(); header(); y = top; }
    doc.setFillColor(...AMBER); doc.rect(36, y - 9, 3, 12, "F");
    doc.setTextColor(...INK).setFont("helvetica", "bold").setFontSize(10.5).text(title.toUpperCase(), 44, y);
    return y + 6;
  };
  const table = (y: number, head: string[], body: (string | number)[][], statusCol?: number) => {
    autoTable(doc, {
      startY: y, head: [head], body: body.map(row => row.map(String)), margin: { left: 36, right: 36, top, bottom: 44 },
      pageBreak: 'auto', rowPageBreak: 'avoid',
      columnStyles: Object.fromEntries(head.map((_, i) => [i, { cellWidth: (W - 72) / head.length }])),
      theme: "grid", styles: { fontSize: 7.5, cellPadding: 3, overflow: 'linebreak', lineColor: [203, 213, 225], lineWidth: 0.4, textColor: INK },
      headStyles: { fillColor: STEEL, textColor: 255, fontStyle: "bold", fontSize: 7 },
      alternateRowStyles: { fillColor: [246, 248, 251] },
      didParseCell: d => {
        if (statusCol === undefined || d.section !== "body" || d.column.index !== statusCol) return;
        const s = Object.values(SEV).find(x => x.t === d.cell.raw);
        if (s) { d.cell.styles.textColor = s.c; d.cell.styles.fontStyle = "bold"; }
      },
      willDrawPage: header,
    });
    return lastY(doc) + 22;
  };

  header();
  // Overall verdict banner
  const ov = SEV[r.overall];
  doc.setFillColor(...ov.c); doc.roundedRect(36, 80, W - 72, 34, 4, 4, "F");
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(16).text(`NESC ${ov.t}`, 50, 102);
  doc.setFontSize(9).setFont("helvetica", "normal");
  const govPole = r.components[0];
  doc.text(`Pole usage ${f(govPole.usage_pct, 1)}%`, W - 50, 101, { align: "right" });

  let y = section("Location", 138);
  y = table(y, ["Pole Number", "Type", "Latitude (DMS)", "Longitude (DMS)", "Ground Elev. (ft)", "Notes"],
    [[pole.label, pole.type, toDms(pole.gpsLat, "N", "S"), toDms(pole.gpsLng, "E", "W"), f(pole.groundElevation_ft, 1), meta.notes ?? pole.inspectionNotes ?? ""]]);

  doc.addPage(); header();
  y = section('Structure Geometry & 3D Framing', top);
  y = drawStructureVisuals(doc, pole, r.design, y, meta.structureImage);

  y = section("Analysis Results — Maximum Usage", y);
  y = table(y, ["Type", "Usage %", "Label", "Load Case", "Result"],
    r.maxByGroup.map(c => [c.group, f(c.usage_pct), c.label, c.loadCase, SEV[c.status].t]), 4);

  y = section("Pole Properties and Embedment", y);
  y = table(y, ["Label", "Class", "Species", "Length (ft)", "Cut T/B (ft)", "Embed (ft)", "AGL (ft)", "Tip Dia (in)", "GL Dia (in)", "GL Circ (in)", "Tilt (°)"],
    [[pole.label, pole.poleClass, pole.species ?? "—", f(g.total_ft, 1), `${f(g.topCut_ft, 1)} / ${f(g.bottomCut_ft, 1)}`, f(g.embed_ft, 2), f(g.above_ft, 2), f(g.tipDia_in, 1), f(g.groundDia_in, 1), f(g.groundDia_in == null ? null : g.groundDia_in * Math.PI, 1), f(g.tilt_deg, 2)]]);

  for (const grp of ["Pole", "Insulator", "Crossarm", "Guy", "Equipment"] as const) {
    const list = r.components.filter(c => c.group === grp);
    if (!list.length) continue;
    y = section(`Summary of ${grp} Usages`, y);
    y = table(y, ["Label", "Type", "Max Usage %", "Load Case", "Height AGL (ft)", "Weight (lbs)", "Result", "Notes"],
      list.map(c => [c.label, c.type, f(c.usage_pct), c.loadCase, f(c.heightAgl_ft, 1), f(c.weight_lb, 1), SEV[c.status].t, c.note ?? ""]), 6);
  }

  y = section("Pole Strength by Load Case", y);
  y = table(y, ["Load Case", "Wind (psf)", "Ice (in)", "Wind Load (lbs)", "Vertical (lbs)", "Moment (ft-lb)", "P-Delta (ft-lb)", "Factored (ft-lb)", "Usage %", "Result"],
    r.design.cases.filter(c => !c.insulatorsOnly).map(c => {
      return [c.label, f(c.wind_psf, 1), f(c.ice_in, 2), f(c.windPole_lb + c.windWires_lb + c.windEquip_lb, 0), f(c.vertical_lb, 0), f(c.moment_lbft, 0), f(c.pDelta_lbft, 0), f(c.factoredMoment_lbft, 0), f(c.utilization_pct), SEV[usageVerdict(c.utilization_pct)].t]; }), 9);

  y = section("Foundation Design Forces", y);
  y = table(y, ["Load Case", "Foundation", "Axial (kips)", "Shear (kips)", "Resultant (kips)", "Bending Moment (ft-k)"],
    r.foundation.map(x => [x.loadCase, x.element, f(x.axial_kips), f(x.shear_kips), f(x.resultant_kips), f(x.moment_ftk)]));

  if (r.cables.length) {
    y = section("Summarized Cable Loading", y);
    y = table(y, ["Load Case", "Span", "Height (ft)", "Cable", "Dia (in)", "Span (ft)", "H. Tension (lbs)", "Vertical (lbs)", "Transverse (lbs)", "Longit. (lbs)"],
      r.cables.map(c => [c.loadCase, c.label, f(c.height_ft, 1), c.cable, f(c.diameter_in), f(c.span_ft, 0), f(c.tension_lb, 0), f(c.vertical_lb, 0), f(c.transverse_lb, 0), f(c.longitudinal_lb, 0)]));
  }

  const a = pole.attributes ?? {};
  y = section("Material Properties", y);
  y = table(y, ["Material", "Modulus of Elasticity (ksi)", "Design Stress MOR (ksi)", "Weight Density (lbs/ft³)", "Ultimate Load (kips)", "Drag Coef."],
    [[pole.species ?? pole.type, String(a.modulus_ksi ?? "—"), String(a.mor_ksi ?? "—"), String(a.density_lb_ft3 ?? "—"), String(a.ultimateLoad_kips ?? "—"), String(a.dragCoefficient ?? "1.0 (default)")]]);

  const crit = loadCriteria({ district: opts.district, grade: opts.grade, extremeWind_mph: opts.extremeWind_mph, crossing: opts.crossing, aboveGround_ft: r.design.geometry.above_ft });
  const wcs = [...new Map(crit.map(c => [c.weather.id, c.weather])).values()];
  y = section("Weather Cases", y);
  y = table(y, ["WC", "Description", "Wind Vel. (mph)", "Wind Pres. (psf)", "Wire Ice (in)", "Temp (°F)", "NESC Constant (lbs/ft)"],
    wcs.map(w => [w.id, w.label, f(w.wind_mph, 0), f(w.wind_psf, 1), f(w.ice_in, 2), f(w.temp_F, 0), f(w.kConstant_lbft)]));
  y = section("Structure Loads Criteria", y);
  y = table(y, ["Load Case", "WC", "Wind Dir.", "Vertical LF", "Wind LF", "Wire Tension LF"],
    crit.map(c => [c.label, c.weather.id, c.windDir === 0 ? "Max" : c.windDir > 0 ? "NA+" : "NA-", f(c.vertical), f(c.wind), f(c.tension)]));
  y = section("Strength Factors for each Load Case", y);
  y = table(y, ["Load Case", "Wood Poles", "Guys", "Arms", "Insulators", "Hardware", "Foundation"],
    crit.map(c => c.insulatorsOnly ? [c.label, "—", "—", "—", f(c.strength.insulator), f(c.strength.hardware), "—"]
      : [c.label, f(c.strength.woodPole), f(c.strength.guy), f(c.strength.arm), f(c.strength.insulator), f(c.strength.hardware), f(c.strength.foundation)]));

  y = section("Design Checks", y);
  y = table(y, ["Check", "Rule", "Result", "Detail"], r.design.checks.map(c => [c.title, c.rule, SEV[c.status].t, c.message]), 2);
  y = section('Validation & Scope', y);
  table(y, ['Detail'], [
    ['PASS applies only to calculated checks, not complete NESC certification. Missing inputs fail validation with no invented rating or numeric overload.'],
    ['Guys use conservative independent directional demand; no equal sharing or pole relief. Anchor holding capacity, pretension, crossarm bolt/shear/torsion and weather-dependent conductor tension are not evaluated.'],
    ...r.design.missing.map(s => [`Missing: ${s}`]),
  ]);

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...AMBER).setLineWidth(0.6).line(36, H - 34, W - 36, H - 34);
    doc.setFontSize(7.5).setTextColor(...MUTED).setFont("helvetica", "normal");
    doc.text(`Prepared by ${meta.engineer ?? "—"} · ${new Date().toLocaleString()}`, 36, H - 22);
    doc.text(`Page ${i} of ${n}`, W - 36, H - 22, { align: "right" });
  }
  return doc;
}
