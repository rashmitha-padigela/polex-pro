import type { Attachment, PoleMediaAsset, PoleState, Span } from "@/components/pole-designer/types";
import type { HangingCable } from "@/lib/pole-design/hanging-cable";

export const CLIPBOARD_KEY = "polex:asset-clipboard:v1";

export type AssetClipboardPayload =
  | {
      version: 1;
      kind: "poles";
      sourceProjectId: string | null;
      copiedAt: number;
      poles: PoleState[];
      spans: Span[];
    }
  | {
      version: 1;
      kind: "equipment";
      sourceProjectId: string | null;
      sourcePoleId: string;
      sourcePoleLabel: string;
      copiedAt: number;
      attachments: Attachment[];
      hangingCables: HangingCable[];
      assets: PoleMediaAsset[];
    };

export function copyPolesToClipboard(
  poles: PoleState[],
  spans: Span[],
  selectedIds: string[],
  sourceProjectId: string | null,
): AssetClipboardPayload {
  const set = new Set(selectedIds);
  const picked = poles.filter((p) => set.has(p.id));
  if (!picked.length) throw new Error("Select at least one pole to copy.");
  const intraSpans = spans.filter((s) => set.has(s.fromPoleId) && set.has(s.toPoleId));
  const payload: AssetClipboardPayload = {
    version: 1,
    kind: "poles",
    sourceProjectId,
    copiedAt: Date.now(),
    poles: structuredClone(picked),
    spans: structuredClone(intraSpans),
  };
  saveClipboard(payload);
  return payload;
}

export function copyEquipmentToClipboard(
  pole: PoleState,
  attachmentIds: string[],
  sourceProjectId: string | null,
): AssetClipboardPayload {
  const expanded = new Set(attachmentIds);
  for (const a of pole.attachments) {
    if (a.kind === "insulator" && typeof a.props.crossarmId === "string" && expanded.has(a.props.crossarmId)) {
      expanded.add(a.id);
    }
  }
  const attachments = pole.attachments.filter((a) => expanded.has(a.id));
  if (!attachments.length) throw new Error("Select at least one equipment item to copy.");
  const hangingCables = (pole.hangingCables ?? []).filter((c) => {
    const [, refId] = (c.mountRef ?? "").split(":");
    return Boolean(refId && expanded.has(refId));
  });
  const assets = (pole.assets ?? []).filter((a) => a.attachmentId && expanded.has(a.attachmentId));
  const payload: AssetClipboardPayload = {
    version: 1,
    kind: "equipment",
    sourceProjectId,
    sourcePoleId: pole.id,
    sourcePoleLabel: pole.label,
    copiedAt: Date.now(),
    attachments: structuredClone(attachments),
    hangingCables: structuredClone(hangingCables),
    assets: structuredClone(assets),
  };
  saveClipboard(payload);
  return payload;
}

export function saveClipboard(payload: AssetClipboardPayload): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(payload));
  } catch {
    throw new Error("Could not store copied items in browser storage (quota exceeded).");
  }
}

export function readClipboard(): AssetClipboardPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AssetClipboardPayload>;
    if (parsed.version !== 1) return null;
    if (parsed.kind === "poles" && Array.isArray(parsed.poles) && Array.isArray(parsed.spans)) {
      return parsed as AssetClipboardPayload;
    }
    if (parsed.kind === "equipment" && Array.isArray(parsed.attachments)) {
      return parsed as AssetClipboardPayload;
    }
    return null;
  } catch {
    return null;
  }
}