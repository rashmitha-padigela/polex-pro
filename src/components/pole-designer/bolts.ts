// Bolt classification for conductor attachment points.
//
// Every bolt on a pole has a `boltClass` that determines which conductor
// network it may carry. A Secondary conductor must land on a Secondary Bolt,
// a Neutral conductor on a Neutral Bolt, and so on. This mirrors real utility
// hardware practice and keeps Auto Fix from crossing networks.

import type { Attachment, ConductorClass } from "./types";
import type { NetworkKind } from "./autoWire";

export type BoltClass = "primary" | "secondary" | "neutral" | "communication";

export const BOLT_CLASSES: BoltClass[] = [
  "primary",
  "secondary",
  "neutral",
  "communication",
];

// Unique, non-overlapping color per bolt / conductor network.
// Neutral is cyan — deliberately distinct from every entry in
// src/lib/conductors.ts and from the other three networks.
export const BOLT_COLORS: Record<BoltClass, string> = {
  primary:       "#16a34a", // green
  secondary:     "#f97316", // orange
  neutral:       "#06b6d4", // cyan  — reserved, never reused
  communication: "#a855f7", // purple
};

export const BOLT_LABELS: Record<BoltClass, string> = {
  primary:       "Primary Bolt",
  secondary:     "Secondary Bolt",
  neutral:       "Neutral Bolt",
  communication: "Communication Bolt",
};

export const BOLT_DEFAULT_PHASE: Record<BoltClass, string> = {
  primary: "A",
  secondary: "S",
  neutral: "N",
  communication: "C",
};

// Map a network (used by AutoFix) to the bolt class that must carry it.
export const NETWORK_TO_BOLT: Record<NetworkKind, BoltClass> = {
  primary:       "primary",
  secondary:     "secondary",
  neutral:       "neutral",
  communication: "communication",
  groundwire:    "neutral", // ground wires bond to neutral hardware
};

// Map a conductor class stored on a span to the required bolt class.
export function boltClassForConductor(c: ConductorClass): BoltClass {
  if (c === "secondary") return "secondary";
  if (c === "neutral") return "neutral";
  if (c === "communication") return "communication";
  return "primary"; // primary & transmission both land on primary hardware
}

// Read the boltClass from a bolt/ringbolt attachment (undefined if not a bolt).
export function getBoltClass(a: Attachment): BoltClass | undefined {
  if (a.kind !== "bolt" && a.kind !== "ringbolt") return undefined;
  const raw = String(a.props.boltClass || "").toLowerCase();
  if ((BOLT_CLASSES as string[]).includes(raw)) return raw as BoltClass;
  // Back-compat: pre-existing ring bolts had no boltClass — infer from phase.
  const ph = String(a.props.phase || "").toUpperCase();
  if (ph === "N") return "neutral";
  if (ph === "S") return "secondary";
  if (ph === "C") return "communication";
  return "primary";
}

// Validate a proposed connection: returns null if OK, otherwise an error string.
export function validateBoltForConductor(
  bolt: Attachment | undefined,
  conductor: ConductorClass,
): string | null {
  if (!bolt) return null; // not a bolt endpoint — nothing to validate here
  const bc = getBoltClass(bolt);
  if (!bc) return null;
  const need = boltClassForConductor(conductor);
  if (bc !== need) {
    return `${BOLT_LABELS[bc]} cannot carry a ${conductor} conductor — expected ${BOLT_LABELS[need]}.`;
  }
  return null;
}
