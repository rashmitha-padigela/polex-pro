// Local reusable transmission-tower library. Persists user-generated templates
// so a designer can drag them into any project. Backed by localStorage for
// zero-friction MVP; the shape is portable enough to migrate to Supabase later
// without touching callers.

import type { TransmissionParams, TransmissionTemplateId } from "./templates";

export interface LibraryEntry {
  id: string;
  name: string;
  templateId: TransmissionTemplateId;
  params: TransmissionParams;
  thumbnailDataUrl?: string;
  classification?: string;   // "Transmission Tower" | "Distribution Pole" | ...
  createdAt: string;
}

const KEY = "transmission-library:v1";

export function listLibrary(): LibraryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export function saveLibrary(entry: Omit<LibraryEntry, "id" | "createdAt">): LibraryEntry {
  const full: LibraryEntry = {
    ...entry,
    id: `lib-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  const all = [full, ...listLibrary()].slice(0, 100);
  window.localStorage.setItem(KEY, JSON.stringify(all));
  return full;
}

export function deleteLibraryEntry(id: string): void {
  const all = listLibrary().filter((e) => e.id !== id);
  window.localStorage.setItem(KEY, JSON.stringify(all));
}

export function classifyPole(templateId: TransmissionTemplateId, poleType: string): string {
  if (templateId.startsWith("steel-lattice")) return "Transmission Tower · Steel Lattice";
  if (templateId.startsWith("steel-monopole")) return "Transmission Tower · Steel Monopole";
  if (templateId.startsWith("wood-h-frame")) return "Transmission Tower · Wood H-Frame";
  if (templateId.startsWith("improved-appearance")) return "Transmission Tower · Improved Appearance";
  if (templateId.startsWith("distribution")) {
    if (poleType === "concrete") return "Distribution Pole · Concrete";
    if (poleType === "steel") return "Distribution Pole · Steel";
    return "Distribution Pole · Wood";
  }
  return "Utility Pole";
}
