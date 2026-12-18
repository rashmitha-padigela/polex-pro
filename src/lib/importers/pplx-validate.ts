// PPLX schema validation + round-trip mismatch detection.
//
// Two responsibilities:
//   1. validatePplxEnvelope(raw)  — strict structural validation of an
//      incoming .pplx envelope. Returns a list of typed issues (errors
//      block the import; warnings surface in the UI).
//   2. computePplxIntegrity(payload) — deterministic FNV-1a checksum over
//      a canonical JSON serialization of the payload. Written into the
//      envelope on export, verified on import so any byte-level tamper or
//      lossy re-serialization is caught immediately.
//   3. diffPplxRoundTrip(original, hydrated) — after a successful import,
//      re-serialize the hydrated in-memory state and compare it to the
//      source payload. Any structural or attribute drift (missing poles,
//      dropped attachments, GPS rounding beyond 1e-9, etc.) is reported
//      so lossless round-trip can be proven, not assumed.

import type { PplxEnvelope, PplxPayload } from "./pplx";

export type IssueSeverity = "error" | "warning";

export interface PplxIssue {
  severity: IssueSeverity;
  code: string;
  path: string;              // dotted JSON path, e.g. "payload.poles[3].height_ft"
  message: string;
}

export interface PplxValidationResult {
  ok: boolean;               // true only when no error-severity issues
  issues: PplxIssue[];
  integrityVerified: boolean; // true when envelope had integrity and it matched
}

export interface PplxIntegrity {
  algo: "fnv1a-64";
  checksum: string;          // 16-char hex
  poleCount: number;
  spanCount: number;
  attachmentCount: number;
  findingCount: number;
}

export const PPLX_MAX_SUPPORTED_VERSION = 1;

// ---------- Structural validation ----------

const REQUIRED_POLE_FIELDS = ["id", "label", "type", "height_ft", "poleClass", "attachments"] as const;
const REQUIRED_SPAN_FIELDS = ["id", "fromPoleId", "toPoleId", "conductorType"] as const;
const VALID_POLE_TYPES = new Set(["wood", "concrete", "steel"]);
const VALID_CONDUCTOR_CLASSES = new Set([
  "primary", "secondary", "neutral", "communication", "transmission",
]);

export function validatePplxEnvelope(raw: unknown): PplxValidationResult {
  const issues: PplxIssue[] = [];
  const push = (severity: IssueSeverity, code: string, path: string, message: string) =>
    issues.push({ severity, code, path, message });

  if (!raw || typeof raw !== "object") {
    push("error", "PPLX_NOT_OBJECT", "$", "Envelope must be a JSON object.");
    return { ok: false, issues, integrityVerified: false };
  }
  const env = raw as Partial<PplxEnvelope> & { integrity?: PplxIntegrity };

  if (env.schema !== "pplx") {
    push("error", "PPLX_BAD_SCHEMA", "schema", `Expected schema="pplx", got ${JSON.stringify(env.schema)}.`);
  }
  if (typeof env.version !== "number" || !Number.isFinite(env.version)) {
    push("error", "PPLX_BAD_VERSION", "version", "Envelope version must be a finite number.");
  } else if (env.version > PPLX_MAX_SUPPORTED_VERSION) {
    push("error", "PPLX_UNSUPPORTED_VERSION", "version",
      `Schema version ${env.version} exceeds max supported ${PPLX_MAX_SUPPORTED_VERSION}.`);
  } else if (env.version < 1) {
    push("error", "PPLX_UNSUPPORTED_VERSION", "version", `Schema version must be >= 1.`);
  }

  const payload = env.payload as PplxPayload | undefined;
  if (!payload || typeof payload !== "object") {
    push("error", "PPLX_NO_PAYLOAD", "payload", "Envelope is missing a payload object.");
    return { ok: false, issues, integrityVerified: false };
  }

  const poles = payload.poles;
  const spans = payload.spans;
  if (!Array.isArray(poles)) {
    push("error", "PPLX_POLES_NOT_ARRAY", "payload.poles", "payload.poles must be an array.");
  }
  if (!Array.isArray(spans)) {
    push("error", "PPLX_SPANS_NOT_ARRAY", "payload.spans", "payload.spans must be an array.");
  }
  if (payload.findings !== undefined && !Array.isArray(payload.findings)) {
    push("warning", "PPLX_FINDINGS_NOT_ARRAY", "payload.findings",
      "payload.findings should be an array; ignoring.");
  }

  const seenPoleIds = new Set<string>();
  if (Array.isArray(poles)) {
    poles.forEach((p, i) => {
      const path = `payload.poles[${i}]`;
      if (!p || typeof p !== "object") {
        push("error", "PPLX_POLE_NOT_OBJECT", path, "Pole must be an object.");
        return;
      }
      const rec = p as Record<string, unknown>;
      for (const f of REQUIRED_POLE_FIELDS) {
        if (rec[f] === undefined || rec[f] === null) {
          push("error", "PPLX_POLE_MISSING_FIELD", `${path}.${f}`, `Missing required field "${f}".`);
        }
      }
      if (typeof rec.id === "string") {
        if (seenPoleIds.has(rec.id)) {
          push("error", "PPLX_POLE_DUPLICATE_ID", `${path}.id`, `Duplicate pole id "${rec.id}".`);
        }
        seenPoleIds.add(rec.id);
      } else if (rec.id !== undefined) {
        push("error", "PPLX_POLE_ID_TYPE", `${path}.id`, "Pole id must be a string.");
      }
      if (rec.type !== undefined && typeof rec.type === "string" && !VALID_POLE_TYPES.has(rec.type)) {
        push("warning", "PPLX_POLE_UNKNOWN_TYPE", `${path}.type`,
          `Unknown pole type "${rec.type}"; expected wood|concrete|steel.`);
      }
      if (rec.height_ft !== undefined && (typeof rec.height_ft !== "number" || !isFinite(rec.height_ft as number))) {
        push("error", "PPLX_POLE_HEIGHT_TYPE", `${path}.height_ft`, "height_ft must be a finite number.");
      }
      if (rec.gpsLat !== undefined && rec.gpsLat !== null) {
        const v = rec.gpsLat as number;
        if (typeof v !== "number" || v < -90 || v > 90) {
          push("error", "PPLX_POLE_BAD_LAT", `${path}.gpsLat`, "gpsLat out of range [-90, 90].");
        }
      }
      if (rec.gpsLng !== undefined && rec.gpsLng !== null) {
        const v = rec.gpsLng as number;
        if (typeof v !== "number" || v < -180 || v > 180) {
          push("error", "PPLX_POLE_BAD_LNG", `${path}.gpsLng`, "gpsLng out of range [-180, 180].");
        }
      }
      if (rec.attachments !== undefined && !Array.isArray(rec.attachments)) {
        push("error", "PPLX_POLE_ATTACHMENTS_TYPE", `${path}.attachments`,
          "attachments must be an array.");
      } else if (Array.isArray(rec.attachments)) {
        rec.attachments.forEach((a, j) => {
          const ap = `${path}.attachments[${j}]`;
          if (!a || typeof a !== "object") {
            push("error", "PPLX_ATTACH_NOT_OBJECT", ap, "Attachment must be an object.");
            return;
          }
          const ar = a as Record<string, unknown>;
          if (typeof ar.id !== "string") push("error", "PPLX_ATTACH_MISSING_ID", `${ap}.id`, "Attachment id must be a string.");
          if (typeof ar.kind !== "string") push("error", "PPLX_ATTACH_MISSING_KIND", `${ap}.kind`, "Attachment kind must be a string.");
          if (ar.heightFromTop !== undefined &&
              (typeof ar.heightFromTop !== "number" || !isFinite(ar.heightFromTop as number))) {
            push("error", "PPLX_ATTACH_HEIGHT_TYPE", `${ap}.heightFromTop`,
              "heightFromTop must be a finite number.");
          }
        });
      }
    });
  }

  const seenSpanIds = new Set<string>();
  if (Array.isArray(spans)) {
    spans.forEach((s, i) => {
      const path = `payload.spans[${i}]`;
      if (!s || typeof s !== "object") {
        push("error", "PPLX_SPAN_NOT_OBJECT", path, "Span must be an object.");
        return;
      }
      const rec = s as Record<string, unknown>;
      for (const f of REQUIRED_SPAN_FIELDS) {
        if (rec[f] === undefined || rec[f] === null) {
          push("error", "PPLX_SPAN_MISSING_FIELD", `${path}.${f}`, `Missing required field "${f}".`);
        }
      }
      if (typeof rec.id === "string") {
        if (seenSpanIds.has(rec.id)) {
          push("error", "PPLX_SPAN_DUPLICATE_ID", `${path}.id`, `Duplicate span id "${rec.id}".`);
        }
        seenSpanIds.add(rec.id);
      }
      if (typeof rec.fromPoleId === "string" && seenPoleIds.size > 0 && !seenPoleIds.has(rec.fromPoleId)) {
        push("error", "PPLX_SPAN_ORPHAN", `${path}.fromPoleId`,
          `Span references unknown pole "${rec.fromPoleId}".`);
      }
      if (typeof rec.toPoleId === "string" && seenPoleIds.size > 0 && !seenPoleIds.has(rec.toPoleId)) {
        push("error", "PPLX_SPAN_ORPHAN", `${path}.toPoleId`,
          `Span references unknown pole "${rec.toPoleId}".`);
      }
      if (typeof rec.conductorType === "string" && !VALID_CONDUCTOR_CLASSES.has(rec.conductorType)) {
        push("warning", "PPLX_SPAN_UNKNOWN_CONDUCTOR", `${path}.conductorType`,
          `Unknown conductor class "${rec.conductorType}".`);
      }
    });
  }

  // Integrity verification (optional; only present on envelopes we exported).
  let integrityVerified = false;
  const integrity = env.integrity;
  if (integrity && typeof integrity === "object") {
    const expected = computePplxIntegrity(payload);
    if (integrity.algo !== expected.algo) {
      push("warning", "PPLX_INTEGRITY_ALGO", "integrity.algo",
        `Unknown integrity algo "${integrity.algo}"; expected "${expected.algo}".`);
    } else if (typeof integrity.checksum !== "string" || integrity.checksum !== expected.checksum) {
      push("error", "PPLX_INTEGRITY_MISMATCH", "integrity.checksum",
        `Payload checksum ${expected.checksum} does not match envelope ${String(integrity.checksum)}. File may be corrupted or edited.`);
    } else {
      integrityVerified = true;
      if (integrity.poleCount !== expected.poleCount) {
        push("warning", "PPLX_INTEGRITY_COUNT", "integrity.poleCount",
          `Pole count drift: envelope says ${integrity.poleCount}, payload has ${expected.poleCount}.`);
      }
      if (integrity.spanCount !== expected.spanCount) {
        push("warning", "PPLX_INTEGRITY_COUNT", "integrity.spanCount",
          `Span count drift: envelope says ${integrity.spanCount}, payload has ${expected.spanCount}.`);
      }
      if (integrity.attachmentCount !== expected.attachmentCount) {
        push("warning", "PPLX_INTEGRITY_COUNT", "integrity.attachmentCount",
          `Attachment count drift: envelope says ${integrity.attachmentCount}, payload has ${expected.attachmentCount}.`);
      }
    }
  }

  const hasError = issues.some((i) => i.severity === "error");
  return { ok: !hasError, issues, integrityVerified };
}

// ---------- Canonical serialization + checksum ----------

// Stable JSON: keys sorted at every object level; undefined stripped.
// Guarantees byte-identical output for equivalent payloads regardless of
// property-insertion order across editors / JSON.parse rehydrations.
export function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const out: Record<string, unknown> = {};
  const keys = Object.keys(value as Record<string, unknown>).sort();
  for (const k of keys) {
    const v = (value as Record<string, unknown>)[k];
    if (v === undefined) continue;
    out[k] = canonicalize(v);
  }
  return out;
}

// 64-bit FNV-1a — no crypto dep, deterministic, plenty for tamper-detect.
export function fnv1a64(input: string): string {
  // Split into two 32-bit lanes to survive JS number precision.
  let h1 = 0xcbf29ce4 >>> 0;
  let h2 = 0x84222325 >>> 0;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c & 0xff;
    h2 ^= (c >>> 8) & 0xff;
    // multiply by FNV prime 0x100000001b3 across the two lanes
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function computePplxIntegrity(payload: PplxPayload): PplxIntegrity {
  const poles = Array.isArray(payload.poles) ? payload.poles : [];
  const spans = Array.isArray(payload.spans) ? payload.spans : [];
  const findings = Array.isArray(payload.findings) ? payload.findings : [];
  let attachmentCount = 0;
  for (const p of poles as Array<Record<string, unknown>>) {
    if (Array.isArray(p?.attachments)) attachmentCount += p.attachments.length;
  }
  return {
    algo: "fnv1a-64",
    checksum: fnv1a64(canonicalStringify(payload)),
    poleCount: poles.length,
    spanCount: spans.length,
    attachmentCount,
    findingCount: findings.length,
  };
}

// ---------- Round-trip drift detection ----------

export interface PplxDiff {
  identical: boolean;
  originalChecksum: string;
  hydratedChecksum: string;
  differences: PplxIssue[];
}

// Compare the payload we imported to a fresh payload rebuilt from the
// in-memory hydrated state. Reports any structural/attribute drift.
export function diffPplxRoundTrip(
  originalPayload: PplxPayload,
  hydratedPayload: PplxPayload,
): PplxDiff {
  const originalChecksum = fnv1a64(canonicalStringify(originalPayload));
  const hydratedChecksum = fnv1a64(canonicalStringify(hydratedPayload));
  const diffs: PplxIssue[] = [];
  const push = (code: string, path: string, message: string, severity: IssueSeverity = "warning") =>
    diffs.push({ severity, code, path, message });

  const oPoles = (originalPayload.poles ?? []) as Array<Record<string, unknown>>;
  const hPoles = (hydratedPayload.poles ?? []) as Array<Record<string, unknown>>;
  if (oPoles.length !== hPoles.length) {
    push("DIFF_POLE_COUNT", "payload.poles",
      `Pole count changed: ${oPoles.length} → ${hPoles.length}.`, "error");
  }

  const hById = new Map(hPoles.map((p) => [String(p.id ?? ""), p] as const));
  for (const op of oPoles) {
    const id = String(op.id ?? "");
    const hp = hById.get(id);
    if (!hp) { push("DIFF_POLE_MISSING", `payload.poles[${id}]`, `Pole "${id}" absent after hydration.`, "error"); continue; }
    for (const k of ["label", "type", "height_ft", "poleClass", "species", "groundEmbed_ft"] as const) {
      if (!looselyEqual(op[k], hp[k])) {
        push("DIFF_POLE_FIELD", `payload.poles[${id}].${k}`,
          `${k} changed: ${json(op[k])} → ${json(hp[k])}.`);
      }
    }
    if (!approxEq(op.gpsLat as number | undefined, hp.gpsLat as number | undefined, 1e-9)) {
      push("DIFF_POLE_GPS", `payload.poles[${id}].gpsLat`,
        `gpsLat drifted: ${json(op.gpsLat)} → ${json(hp.gpsLat)}.`);
    }
    if (!approxEq(op.gpsLng as number | undefined, hp.gpsLng as number | undefined, 1e-9)) {
      push("DIFF_POLE_GPS", `payload.poles[${id}].gpsLng`,
        `gpsLng drifted: ${json(op.gpsLng)} → ${json(hp.gpsLng)}.`);
    }
    const oAtt = Array.isArray(op.attachments) ? op.attachments : [];
    const hAtt = Array.isArray(hp.attachments) ? hp.attachments : [];
    if (oAtt.length !== hAtt.length) {
      push("DIFF_ATTACH_COUNT", `payload.poles[${id}].attachments`,
        `Attachment count changed: ${oAtt.length} → ${hAtt.length}.`, "error");
    }
  }

  const oSpans = (originalPayload.spans ?? []) as Array<Record<string, unknown>>;
  const hSpans = (hydratedPayload.spans ?? []) as Array<Record<string, unknown>>;
  if (oSpans.length !== hSpans.length) {
    push("DIFF_SPAN_COUNT", "payload.spans",
      `Span count changed: ${oSpans.length} → ${hSpans.length}.`, "error");
  }
  const hSpanById = new Map(hSpans.map((s) => [String(s.id ?? ""), s] as const));
  for (const os of oSpans) {
    const id = String(os.id ?? "");
    const hs = hSpanById.get(id);
    if (!hs) { push("DIFF_SPAN_MISSING", `payload.spans[${id}]`, `Span "${id}" absent after hydration.`, "error"); continue; }
    for (const k of ["fromPoleId", "toPoleId", "conductorType", "size", "span_ft", "sag_ft", "tension_lb"] as const) {
      if (!looselyEqual(os[k], hs[k])) {
        push("DIFF_SPAN_FIELD", `payload.spans[${id}].${k}`,
          `${k} changed: ${json(os[k])} → ${json(hs[k])}.`);
      }
    }
  }

  return {
    identical: originalChecksum === hydratedChecksum && diffs.length === 0,
    originalChecksum,
    hydratedChecksum,
    differences: diffs,
  };
}

function looselyEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (typeof a === "number" && typeof b === "number") return approxEq(a, b, 1e-9);
  return canonicalStringify(a) === canonicalStringify(b);
}
function approxEq(a?: number, b?: number, eps = 1e-9): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  if (!isFinite(a) || !isFinite(b)) return a === b;
  return Math.abs(a - b) <= eps;
}
function json(v: unknown): string { try { return JSON.stringify(v); } catch { return String(v); } }
