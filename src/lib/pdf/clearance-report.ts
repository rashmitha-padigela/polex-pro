// Clearance report — PDF (via jsPDF) and CSV/Excel-compatible export.
//
// Produces a construction-quality clearance report with project header, per
// measurement rows, NESC required values, measured values, PASS/FAIL status,
// and a summary strip. CSV output opens directly in Excel.

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { Measurement } from "@/lib/clearance";
import { CLEARANCE_KIND_LABEL } from "@/lib/clearance";

export interface ClearanceReportMeta {
  project: string;
  drawingNumber: string;
  engineer: string;
  date: string;
  scope?: string;
}

const PALETTE = {
  header: [15, 23, 42] as [number, number, number],
  ok: [22, 163, 74] as [number, number, number],
  warn: [217, 119, 6] as [number, number, number],
  fail: [220, 38, 38] as [number, number, number],
};

function statusColor(s: Measurement["status"]) {
  return s === "fail" ? PALETTE.fail
    : s === "warn" || s === "needs_review" ? PALETTE.warn
    : PALETTE.ok;
}

export function exportClearancePdf(measurements: Measurement[], meta: ClearanceReportMeta): Blob {
  const doc = new jsPDF({ unit: "pt", format: "letter", orientation: "portrait" });
  const W = doc.internal.pageSize.getWidth();

  // Header
  doc.setFillColor(...PALETTE.header).rect(0, 0, W, 60, "F");
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(16);
  doc.text("Clearance Report", 36, 26);
  doc.setFont("helvetica", "normal").setFontSize(10);
  doc.text("NESC 2017/2023 · Engineering Analysis", 36, 44);

  doc.setTextColor(15, 23, 42).setFontSize(9);
  const rx = W - 36;
  doc.text(`Project: ${meta.project}`, rx, 20, { align: "right" });
  doc.text(`Drawing: ${meta.drawingNumber}`, rx, 34, { align: "right" });
  doc.text(`Engineer: ${meta.engineer} · ${meta.date}`, rx, 48, { align: "right" });

  // Summary strip
  const fails = measurements.filter((m) => m.status === "fail").length;
  const warns = measurements.filter((m) => m.status === "warn").length;
  const review = measurements.filter((m) => m.status === "needs_review").length;
  const pass = measurements.filter((m) => m.status === "pass").length;
  doc.setFillColor(241, 245, 249).rect(0, 60, W, 26, "F");
  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(15, 23, 42);
  doc.text(`Total: ${measurements.length}`, 36, 78);
  doc.setTextColor(...PALETTE.ok);   doc.text(`Pass: ${pass}`, 140, 78);
  doc.setTextColor(...PALETTE.warn); doc.text(`Warn: ${warns}`, 220, 78);
  doc.setTextColor(...PALETTE.warn); doc.text(`Review: ${review}`, 300, 78);
  doc.setTextColor(...PALETTE.fail); doc.text(`Fail: ${fails}`, 385, 78);
  doc.setTextColor(15, 23, 42);

  autoTable(doc, {
    startY: 100,
    theme: "grid",
    styles: { fontSize: 8, cellPadding: 4, valign: "middle" },
    headStyles: { fillColor: PALETTE.header, textColor: 255 },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 90 },
      2: { cellWidth: 140 },
      3: { cellWidth: 110 },
      4: { cellWidth: 42, halign: "right" },
      5: { cellWidth: 42, halign: "right" },
      6: { cellWidth: 42, halign: "right" },
      7: { cellWidth: 46, halign: "center", fontStyle: "bold" },
    },
    head: [["#", "Type", "Conductor / Span", "Target", "Required (ft)", "Measured (ft)", "Δ (ft)", "Status"]],
    body: measurements.map((m, i) => [
      String(i + 1),
      CLEARANCE_KIND_LABEL[m.kind],
      m.primaryLabel,
      m.targetLabel,
      m.required_ft != null ? m.required_ft.toFixed(2) : "—",
      m.measured_ft.toFixed(2),
      m.required_ft != null ? (m.measured_ft - m.required_ft).toFixed(2) : "—",
      m.status === "needs_review" ? "NEEDS REVIEW" : m.status.toUpperCase(),
    ]),
    didParseCell: (data) => {
      if (data.section === "body" && data.column.index === 7) {
        const v = String(data.cell.raw);
        const c = v === "FAIL" ? [254, 226, 226] : v === "WARN" ? [254, 243, 199] : [220, 252, 231];
        data.cell.styles.fillColor = c as [number, number, number];
        data.cell.styles.textColor = v === "FAIL" ? PALETTE.fail : v === "WARN" ? PALETTE.warn : PALETTE.ok;
      }
    },
  });

  // NESC rules footer per measurement (compact)
  const y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 16;
  doc.setFont("helvetica", "bold").setFontSize(9).text("Applied NESC References", 36, y);
  doc.setFont("helvetica", "normal").setFontSize(8);
  const rules = Array.from(new Set(measurements.map((m) => m.nescRule)));
  rules.forEach((r, i) => doc.text(`• ${r}`, 36, y + 14 + i * 12));

  // Page footer
  const H = doc.internal.pageSize.getHeight();
  doc.setDrawColor(200).line(36, H - 30, W - 36, H - 30);
  doc.setFontSize(8).setTextColor(90);
  doc.text(`Generated ${new Date().toLocaleString()}`, 36, H - 16);
  doc.text("Clearance Measurement System · NESC 2017/2023", W - 36, H - 16, { align: "right" });
  void statusColor;
  return doc.output("blob");
}

export function exportClearanceCsv(measurements: Measurement[], meta: ClearanceReportMeta): Blob {
  const header = [
    "#", "Type", "Primary", "Target", "Required (ft)", "Measured (ft)", "Difference (ft)",
    "Status", "NESC Rule", "Station (ft)", "Span ID",
  ];
  const rows = measurements.map((m, i) => [
    String(i + 1),
    CLEARANCE_KIND_LABEL[m.kind],
    m.primaryLabel,
    m.targetLabel,
    m.required_ft != null ? m.required_ft.toFixed(3) : "",
    m.measured_ft.toFixed(3),
    m.required_ft != null ? (m.measured_ft - m.required_ft).toFixed(3) : "",
    m.status === "needs_review" ? "NEEDS REVIEW" : m.status.toUpperCase(),
    m.nescRule,
    m.station_ft != null ? m.station_ft.toFixed(2) : "",
    m.spanId ?? "",
  ]);
  const meta_rows = [
    ["Project", meta.project],
    ["Drawing", meta.drawingNumber],
    ["Engineer", meta.engineer],
    ["Date", meta.date],
    [],
  ];
  const csv = [...meta_rows, header, ...rows]
    .map((row) => row.map((c) => {
      const s = String(c ?? "");
      return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(","))
    .join("\r\n");
  return new Blob([csv], { type: "text/csv;charset=utf-8;" });
}
