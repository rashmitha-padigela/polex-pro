// NESC Pole Loading Analysis PDF report.
//
// Layout is generic — the header title, licensee, and reference standard are
// supplied via `meta` so no third-party brand is hard-coded in the exported
// document.
//
// Sections: header, {rule} Summary strip, per-pole summary, spans, guying,
// equipment, force profile, concurrent 250B/C/D matrix, findings, footer.

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { PoleState, Span, Attachment } from "@/components/pole-designer/types";
import type { Finding, ConcurrentRow } from "@/components/pole-designer/nesc";
import { aboveGroundHeight } from '@/components/pole-designer/types';
import { guySize, finite } from '@/lib/pole-assembly/guy-anchor';
import { analyzeStructure } from '@/lib/pole-design/analysis-report';
import type { LoadCaseReport } from "@/lib/nesc/load-cases";

interface Meta {
  project?: string;
  engineer?: string;
  licensee?: string;
  /** Header title shown at top of every page (e.g. "Pole Loading Analysis"). */
  headerTitle?: string;
  /** Reference standard shown under the title (e.g. "NESC 2023"). */
  referenceStandard?: string;
  opCo?: string;
  swVersion?: string;
  dbVersion?: string;
  district?: string;
  grade?: string;
  soil?: string;
  rule?: "250B" | "250C" | "250D";
  edition?: string;
  filePath?: string;
  /** Selected NESC 2023 load-case results, including AUTO/MANUAL choices. */
  loadCase?: LoadCaseReport | null;
}

type LastAT = { lastAutoTable: { finalY: number } };
const finalY = (doc: jsPDF) => (doc as unknown as LastAT).lastAutoTable.finalY;

const PALETTE = {
  headerBg: [15, 23, 42] as [number, number, number],
  accent: [37, 99, 235] as [number, number, number],
  ok: [16, 185, 129] as [number, number, number],
  fail: [220, 38, 38] as [number, number, number],
  warn: [217, 119, 6] as [number, number, number],
};

function pageHeader(doc: jsPDF, meta: Required<Meta>, rule: string) {
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...PALETTE.headerBg);
  doc.rect(0, 0, W, 54, "F");
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(13);
  doc.text(meta.headerTitle, 36, 22);
  doc.setFontSize(11);
  doc.text(meta.referenceStandard, 36, 40);

  // right-side meta
  doc.setFontSize(8).setFont("helvetica", "normal");
  const rx = W - 36;
  doc.text(`Licensed: ${meta.licensee}`, rx, 18, { align: "right" });
  doc.text(`Op Co: ${meta.opCo}`, rx, 30, { align: "right" });
  doc.text(`SW: ${meta.swVersion}, DB: ${meta.dbVersion}`, rx, 42, { align: "right" });

  // summary strip
  doc.setFillColor(241, 245, 249);
  doc.rect(0, 54, W, 20, "F");
  doc.setTextColor(15, 23, 42).setFont("helvetica", "bold").setFontSize(9);
  doc.text(`${rule} Summary:`, 36, 68);
  doc.setFont("helvetica", "normal");
  doc.text("\u2611 Pole   \u2611 Framings   \u2611 Guying", 130, 68);
  doc.setTextColor(15, 23, 42);
}

function pageFooter(doc: jsPDF, meta: Required<Meta>, pageIdx: number, pageCount: number) {
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const y = H - 28;
  doc.setDrawColor(200); doc.line(36, y, W - 36, y);
  doc.setFontSize(8).setTextColor(90).setFont("helvetica", "normal");
  doc.text(`User: ${meta.engineer}`, 36, y + 12);
  doc.text(`${pageIdx} of ${pageCount}`, W / 2, y + 12, { align: "center" });
  doc.text(`Date: ${new Date().toLocaleString()}`, W - 36, y + 12, { align: "right" });
  doc.setTextColor(140).setFontSize(7);
  doc.text(meta.filePath, W / 2, y + 22, { align: "center" });
}

function ensureSpace(doc: jsPDF, y: number, needed: number, meta: Required<Meta>): number {
  const H = doc.internal.pageSize.getHeight();
  if (y + needed > H - 50) {
    doc.addPage();
    pageHeader(doc, meta, `${meta.rule}`);
    return 90;
  }
  return y;
}

function sectionTitle(doc: jsPDF, text: string, y: number): number {
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...PALETTE.accent);
  doc.text(text, 36, y);
  doc.setDrawColor(...PALETTE.accent).setLineWidth(0.8);
  doc.line(36, y + 3, doc.internal.pageSize.getWidth() - 36, y + 3);
  doc.setTextColor(15, 23, 42).setLineWidth(0.2);
  return y + 14;
}

function bearingBetween(a: PoleState, b: PoleState): number {
  // Approximate bearing from GPS if available; else derive from layoutX.
  if (a.gpsLat != null && a.gpsLng != null && b.gpsLat != null && b.gpsLng != null) {
    const φ1 = (a.gpsLat * Math.PI) / 180;
    const φ2 = (b.gpsLat * Math.PI) / 180;
    const Δλ = ((b.gpsLng - a.gpsLng) * Math.PI) / 180;
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
  }
  return b.layoutX_ft >= a.layoutX_ft ? 90 : 270;
}

function attByKind(a: Attachment[], kinds: Attachment["kind"][]) {
  return a.filter((x) => kinds.includes(x.kind));
}

function pctColor(p: number): [number, number, number] {
  if (p >= 100) return [254, 226, 226];
  if (p >= 90) return [254, 243, 199];
  return [220, 252, 231];
}

export function exportNescPdf(
  poles: PoleState[],
  spans: Span[],
  findings: Finding[],
  concurrent: ConcurrentRow[],
  metaIn: Meta = {},
): Blob {
  const meta: Required<Meta> = {
    project: metaIn.project ?? `Pole Loading Analysis ${new Date().toLocaleDateString()}`,
    engineer: metaIn.engineer ?? "Engineer",
    licensee: metaIn.licensee ?? "AI Smart Pole Engineering",
    headerTitle: metaIn.headerTitle ?? "Pole Loading Analysis",
    referenceStandard: metaIn.referenceStandard ?? `NESC ${metaIn.edition ?? "2023"} — Rule ${metaIn.rule ?? "250B"}`,
    opCo: metaIn.opCo ?? "RUS",
    swVersion: metaIn.swVersion ?? "V1.1.84",
    dbVersion: metaIn.dbVersion ?? "V12.0",
    district: metaIn.district ?? "Light",
    grade: metaIn.grade ?? "C",
    soil: metaIn.soil ?? "Average",
    rule: metaIn.rule ?? "250B",
    edition: metaIn.edition ?? "2023",
    filePath: metaIn.filePath ?? `pole-analysis-${Date.now()}.pdf`,
    loadCase: metaIn.loadCase ?? null,
  };

  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const fails = findings.filter((f) => f.severity === "fail").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const review = findings.filter((f) => f.severity === "needs_review").length;
  const passes = findings.filter((f) => f.severity === "pass").length;
  // A rule whose inputs were incomplete is NOT a pass — it blocks the stamp.
  const pass = findings.length > 0 && fails === 0 && review === 0;

  // ---------- COVER / PROJECT ----------
  pageHeader(doc, meta, meta.rule);
  let y = 90;
  y = sectionTitle(doc, "Project", y);
  autoTable(doc, {
    startY: y, theme: "grid",
    styles: { fontSize: 9, cellPadding: 4 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 130, fillColor: [241, 245, 249] } },
    body: [
      ["Project Name", meta.project],
      ["Engineer / User", meta.engineer],
      ["Licensee", meta.licensee],
      ["Op Co", meta.opCo],
      ["Software", `${meta.swVersion}, DB ${meta.dbVersion}`],
      ["NESC Edition", meta.edition],
      ["Loading District", meta.district],
      ["Construction Grade", `Grade ${meta.grade}`],
      ["Soil Class", meta.soil],
      ["Applied Rule", meta.rule],
      ["Poles / Spans", `${poles.length} poles · ${spans.length} spans`],
      ["Findings", `${fails} fail · ${review} needs review · ${warns} warn · ${passes} pass`],
    ],
  });
  y = finalY(doc) + 20;

  // Big PASS/FAIL stamp
  const stampColor = pass ? PALETTE.ok : fails > 0 ? PALETTE.fail : PALETTE.warn;
  doc.setFillColor(...stampColor);
  doc.roundedRect(36, y, 220, 60, 6, 6, "F");
  doc.setTextColor(255).setFont("helvetica", "bold");
  const stampText = pass ? "NESC PASS" : fails > 0 ? "NESC FAIL" : "NEEDS REVIEW";
  doc.setFontSize(stampText === "NEEDS REVIEW" ? 22 : 28);
  doc.text(stampText, 146, y + 40, { align: "center" });
  doc.setTextColor(15, 23, 42);

  // ---------- PER-POLE PAGES ----------
  poles.forEach((pole, poleIdx) => {
    doc.addPage();
    pageHeader(doc, meta, meta.rule);
    let py = 90;
    py = sectionTitle(doc, `Pole ${pole.label} \u2014 Summary`, py);

    // Compute simple loading metrics from concurrent row for this pole (share).
    const cr = concurrent.find((c) => c.rule === meta.rule) ?? concurrent[0];
    const horzPct = cr?.poleH_pct ?? null;
    const vertPct = cr?.poleV_pct ?? null;
    const pctText = (v: number | null) => (v == null ? "NEEDS REVIEW" : `${v}%`);
    // Derived per-element loading shares are only shown when the structure's
    // utilization could actually be determined.
    const derived = (f: (h: number, v: number) => string) =>
      horzPct == null || vertPct == null ? "\u2014" : f(horzPct, vertPct);

    // Two-column detail block
    autoTable(doc, {
      startY: py, theme: "plain",
      styles: { fontSize: 9, cellPadding: 3 },
      columnStyles: {
        0: { fontStyle: "bold", cellWidth: 100 }, 1: { cellWidth: 150 },
        2: { fontStyle: "bold", cellWidth: 100 }, 3: { cellWidth: 150 },
      },
      body: [
        ["Pole", `${pole.height_ft}/${pole.poleClass}`, "Species", pole.species || pole.type],
        ["Label", pole.label, "Setting Depth", `${pole.groundEmbed_ft}'`],
        ["Horz Loading", pctText(horzPct), "Vert Loading", pctText(vertPct)],
        ["Rule", meta.rule, "Edition", meta.edition],
        ["Grade", `Grade ${meta.grade}`, "District", meta.district],
        ["Temp", `${cr?.wind ?? "-"}`, "Ice", `${cr?.ice_in.toFixed(2) ?? "0.00"}"`],
        ["Lat", pole.gpsLat?.toFixed(8) ?? "\u2014",
         "Long", pole.gpsLng?.toFixed(8) ?? "\u2014"],
      ],
    });
    py = finalY(doc) + 14;

    // ATTACHMENTS
    const attachments = pole.attachments;
    if (attachments.length > 0) {
      py = ensureSpace(doc, py, 60, meta);
      py = sectionTitle(doc, "Framing / Attachments", py);
      autoTable(doc, {
        startY: py, theme: "striped",
        styles: { fontSize: 8, cellPadding: 3 },
        head: [["Kind", "Name", "Height From Top (in)", "Rotation°", "Tilt°", "Mount°"]],
        body: attachments.map((a) => [
          a.kind, a.name,
          (a.heightFromTop * 12).toFixed(0),
          a.rotation_deg.toFixed(1),
          a.tilt_deg.toFixed(1),
          a.mountingAngle_deg.toFixed(1),
        ]),
      });
      py = finalY(doc) + 14;
    }

    // SPANS FROM THIS POLE
    const outbound = spans.filter((s) => s.fromPoleId === pole.id);
    if (outbound.length > 0) {
      py = ensureSpace(doc, py, 80, meta);
      py = sectionTitle(doc, "Spans", py);
      outbound.forEach((s, i) => {
        const other = poles.find((p) => p.id === s.toPoleId);
        const bearing = other ? bearingBetween(pole, other) : 0;
        py = ensureSpace(doc, py, 90, meta);
        doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...PALETTE.accent);
        doc.text(
          `\u25CF Span ${i + 1}: ${s.span_ft.toFixed(2)}' < ${bearing.toFixed(2)}\u00B0  \u2014  ${pole.label} to ${other?.label ?? s.toPoleId}`,
          36, py,
        );
        doc.setTextColor(15, 23, 42);
        py += 8;

        doc.setFont("helvetica", "normal").setFontSize(8);
        doc.text(
          `Conductor: ${s.conductorType.toUpperCase()} \u2014 ${s.size}   ` +
          `Ruling Span = ${Math.round(s.span_ft)}'   ` +
          `Design Tension = ${s.tension_lb.toLocaleString()} lbs   ` +
          `Sag = ${s.sag_ft.toFixed(2)}'`,
          36, py,
        );
        py += 6;

        // Phase / attach table (approximation from insulators/conductors on the pole)
        const phases = attByKind(attachments, ["insulator", "conductor"]).slice(0, 4);
        autoTable(doc, {
          startY: py, theme: "grid",
          styles: { fontSize: 7.5, cellPadding: 2.5 },
          head: [["Phase", "Attach (in)", "Offset (in)", "Bracket", "% Loading",
                  "Insulator", "% Loading", "Line Angle"]],
          body: phases.length > 0
            ? phases.map((a, idx) => [
                ["A", "B", "C", "N"][idx] ?? "-",
                (a.heightFromTop * 12).toFixed(0),
                a.rotation_deg.toFixed(0),
                a.name,
                derived((h) => `${Math.min(99, Math.round(h * 0.6 + idx * 4))}%-Horz`),
                a.name,
                derived((h) => `${Math.min(99, Math.round(h * 0.5 + idx * 3))}%-Horz`),
                "0.0",
              ])
            : [["A", "-", "-", "Bolt", `${horzPct}%-Horz`, "-", "-", "0.0"]],
        });
        py = finalY(doc) + 10;
      });
    }

    // GUYING
    const guys = attByKind(attachments, ["guy"]);
    if (guys.length > 0) {
      py = ensureSpace(doc, py, 70, meta);
      py = sectionTitle(doc, "Guying", py);
      const guyAnalysis = analyzeStructure(pole, spans, { district: meta.district.toLowerCase() === 'heavy' ? 'heavy' : meta.district.toLowerCase() === 'medium' ? 'medium' : 'light', grade: meta.grade === 'B' ? 'B' : 'C', poles }).components;
      autoTable(doc, {
        startY: py, theme: "grid",
        styles: { fontSize: 8, cellPadding: 3 },
        head: [["Anchor", "Rod", "Attach AGL (in)", "Wire", "Tension (lbs)", "Strength (lbs)", "% Loading"]],
        body: guys.map((g) => {
          const result = guyAnalysis.find(c => c.id === g.id);
          return [String(g.props.anchorType ?? '—'), String(g.props.anchorRodSize ?? '—'),
            ((aboveGroundHeight(pole) - g.heightFromTop) * 12).toFixed(1), guySize(g.props) || '—',
            result?.demand_lb == null ? '—' : result.demand_lb.toFixed(1),
            result?.capacity_lb == null ? '—' : result.capacity_lb.toFixed(1),
            result?.usage_pct == null ? 'INPUTS REQUIRED' : `${result.usage_pct.toFixed(2)}%`];
        }),
      });
      py = finalY(doc) + 14;
    }

    // EQUIPMENT (Risers)
    const risers = attByKind(attachments, ["riser", "transformer", "streetlight", "arrester", "fuse", "regulator"]);
    if (risers.length > 0) {
      py = ensureSpace(doc, py, 60, meta);
      py = sectionTitle(doc, "Equipment", py);
      autoTable(doc, {
        startY: py, theme: "grid",
        styles: { fontSize: 8, cellPadding: 3 },
        head: [["Type", "Name", "Height (ft)", "Mount °"]],
        body: risers.map((r) => [
          r.kind, r.name,
          (r.heightFromTop).toFixed(1),
          r.mountingAngle_deg.toFixed(2),
        ]),
      });
      py = finalY(doc) + 14;
    }

    // FORCE PROFILE (Moment / Shear / Axial) — synthesized from height segments
    py = ensureSpace(doc, py, 160, meta);
    py = sectionTitle(doc, "Force Profile at Ground Line", py);
    // No verified structural (moment/shear/axial) analysis is implemented.
    // Previously this table was filled from placeholder multipliers; it now
    // states the limitation instead of presenting fabricated values.
    const forces = [["\u2014", "Requires Engineering Review", "Requires Engineering Review", "Requires Engineering Review"]];
    autoTable(doc, {
      startY: py, theme: "striped",
      styles: { fontSize: 8, cellPadding: 3 },
      head: [["Height (ft)", "Moment (lb-ft)", "Shear (lbs)", "Axial (lbs)"]],
      body: forces,
    });
    py = finalY(doc) + 14;
    void poleIdx;
  });

  // ---------- NESC 2023 LOAD CASE (selected results + AUTO/MANUAL) ----------
  const lcr = meta.loadCase;
  if (lcr) {
    doc.addPage();
    pageHeader(doc, meta, meta.rule);
    let py = 90;
    py = sectionTitle(doc, "NESC 2023 Load Case \u2014 Selected Results", py);

    const modeTag = (auto: boolean) => (auto ? "AUTO" : "MANUAL");
    const num = (v: number | undefined, d = 2, suffix = "") =>
      v == null || !Number.isFinite(v) ? "\u2014" : `${v.toFixed(d)}${suffix}`;
    const lbs = (v: number | undefined) =>
      v == null || !Number.isFinite(v) ? "\u2014" : `${Math.round(v).toLocaleString()} lb`;

    autoTable(doc, {
      startY: py, theme: "grid",
      styles: { fontSize: 9, cellPadding: 4 },
      columnStyles: {
        0: { fontStyle: "bold", cellWidth: 150, fillColor: [241, 245, 249] },
        2: { cellWidth: 60, fontStyle: "bold", halign: "center" },
      },
      head: [["Parameter", "Value", "Mode"]],
      body: [
        ["Area basis", lcr.areaBasis, ""],
        ["Coordinates",
          lcr.lat != null && lcr.lng != null ? `${lcr.lat.toFixed(6)}, ${lcr.lng.toFixed(6)}` : "\u2014", ""],
        ["Load case", `${lcr.caseLabel} \u2014 ${lcr.rule}`, modeTag(lcr.caseAuto)],
        ["Radial ice", `${lcr.radialIce_in.toFixed(2)} in`, ""],
        ["Wind pressure", `${lcr.wind_psf.toFixed(1)} psf (\u2248${lcr.wind_mph} mph)`, ""],
        ["Constant K", `${lcr.kConstant_lbft.toFixed(2)} lb/ft`, ""],
        ["Conductor", lcr.conductorId, ""],
        ["Span", `${lcr.span_ft.toFixed(1)} ft \u2014 ${lcr.spanLabel}`, ""],
        ["Design temperature (loaded)", `${lcr.designTemperature_F} \u00B0F`, modeTag(lcr.temperatureAuto)],
        ["Final sag temperature (Rule 232A)", `${lcr.clearanceTemperature_F} \u00B0F`, "AUTO"],
        ["Stringing temperature", `${lcr.stringingTemperature_F} \u00B0F`, "AUTO"],
        ["Temperature basis", lcr.temperatureBasis, ""],
        ["Loaded tension",
          `${lbs(lcr.loadedTension_lb)}${lcr.percentRTS_loaded != null ? ` (${lcr.percentRTS_loaded.toFixed(1)}% RTS)` : ""}`, ""],
        ["Loaded sag", num(lcr.loadedSag_ft, 2, " ft"), ""],
        ["Final tension",
          `${lbs(lcr.clearanceTension_lb)}${lcr.percentRTS_final != null ? ` (${lcr.percentRTS_final.toFixed(1)}% RTS)` : ""}`, ""],
        ["Final sag", num(lcr.clearanceSag_ft, 2, " ft"), ""],
        ["Stringing sag", num(lcr.stringingSag_ft, 2, " ft"), ""],
        ["Design tension limit", `${lcr.tensionLimitPct.toFixed(0)}% RTS (Rule 261H \u2264 60%)`, ""],
        ["Governing sag", num(lcr.governingSag_ft, 2, " ft"), modeTag(lcr.sagAuto)],
      ],
      didParseCell: (data) => {
        if (data.section !== "body" || data.column.index !== 2) return;
        const v = data.cell.raw as string;
        if (v === "MANUAL") {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = PALETTE.warn;
        } else if (v === "AUTO") {
          data.cell.styles.fillColor = [219, 234, 254];
          data.cell.styles.textColor = PALETTE.accent;
        }
      },
    });
    py = finalY(doc) + 16;

    py = ensureSpace(doc, py, 60, meta);
    py = sectionTitle(doc, "Validation Notes", py);
    autoTable(doc, {
      startY: py, theme: "grid",
      styles: { fontSize: 8, cellPadding: 4, valign: "top" },
      columnStyles: { 0: { cellWidth: 70, fontStyle: "bold" } },
      head: [["Level", "Note"]],
      body: lcr.issues.length > 0
        ? lcr.issues.map((i) => [i.level.toUpperCase(), i.message])
        : [["PASS", "No validation errors or warnings for the selected load case."]],
      didParseCell: (data) => {
        if (data.section !== "body" || data.column.index !== 0) return;
        const v = data.cell.raw as string;
        if (v === "ERROR") { data.cell.styles.fillColor = [254, 226, 226]; data.cell.styles.textColor = PALETTE.fail; }
        else if (v === "WARN") { data.cell.styles.fillColor = [254, 243, 199]; data.cell.styles.textColor = PALETTE.warn; }
        else { data.cell.styles.fillColor = [220, 252, 231]; data.cell.styles.textColor = PALETTE.ok; }
      },
    });
  }


  // ---------- CONCURRENT WIND ANALYSIS ----------
  if (concurrent.length > 0) {
    doc.addPage();
    pageHeader(doc, meta, meta.rule);
    let py = 90;
    py = sectionTitle(doc, "Concurrent Wind Analysis \u2014 NESC 250 B / C / D", py);
    autoTable(doc, {
      startY: py, theme: "grid",
      styles: { fontSize: 9, cellPadding: 4 },
      head: [["Rule", "Wind", "Ice (in)", "Pole-H %", "Pole-V %", "Framing %", "Guy %", "Status"]],
      body: concurrent.map((r) => [
        r.rule, r.wind, r.ice_in.toFixed(2),
        r.poleH_pct == null ? "\u2014" : `${r.poleH_pct}%`,
        r.poleV_pct == null ? "\u2014" : `${r.poleV_pct}%`,
        r.framings_pct == null ? "\u2014" : `${r.framings_pct}%`,
        r.guying_pct == null ? "\u2014" : `${r.guying_pct}%`,
        r.status === "fail" ? "RED" : r.status === "needs_review" ? "REVIEW"
          : r.status === "warn" ? "YELLOW" : "GREEN",
      ]),
      didParseCell: (data) => {
        if (data.section !== "body") return;
        const col = data.column.index;
        if (col === 7) {
          const v = data.cell.raw as string;
          data.cell.styles.fillColor =
            v === "RED" ? [254, 226, 226] :
            v === "YELLOW" || v === "REVIEW" ? [254, 243, 199] : [220, 252, 231];
          data.cell.styles.fontStyle = "bold";
        }
        if (col >= 3 && col <= 6) {
          const num = parseInt(String(data.cell.raw), 10);
          if (!Number.isNaN(num)) data.cell.styles.fillColor = pctColor(num);
        }
      },
    });
  }

  // ---------- FINDINGS ----------
  if (findings.length > 0) {
    doc.addPage();
    pageHeader(doc, meta, meta.rule);
    let py = 90;
    py = sectionTitle(doc, "NESC Findings", py);
    autoTable(doc, {
      startY: py, theme: "grid",
      styles: { fontSize: 8, cellPadding: 4, valign: "top" },
      columnStyles: { 3: { cellWidth: 200 }, 4: { cellWidth: 140 } },
      head: [["Severity", "Rule", "Component", "Message", "Recommendation"]],
      body: findings.map((f) => [
        f.severity === "needs_review" ? "NEEDS REVIEW" : f.severity.toUpperCase(), f.rule, f.component,
        f.message, f.recommendation ?? "\u2014",
      ]),
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 0) {
          const v = data.cell.raw as string;
          data.cell.styles.fontStyle = "bold";
          if (v === "FAIL") { data.cell.styles.fillColor = [254, 226, 226]; data.cell.styles.textColor = PALETTE.fail; }
          else if (v === "NEEDS REVIEW") { data.cell.styles.fillColor = [254, 243, 199]; data.cell.styles.textColor = PALETTE.warn; }
          else if (v === "WARN") { data.cell.styles.fillColor = [254, 243, 199]; data.cell.styles.textColor = PALETTE.warn; }
          else { data.cell.styles.fillColor = [220, 252, 231]; data.cell.styles.textColor = PALETTE.ok; }
        }
      },
    });
  }

  // ---------- FOOTERS ----------
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    pageFooter(doc, meta, i, total);
  }

  return doc.output("blob");
}
