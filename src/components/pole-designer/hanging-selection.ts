import { useSyncExternalStore } from "react";

// Display-only selection shared by the 3D wire and the Attachments panel.
let current: string | null = null;
const subs = new Set<() => void>();
export const getSelectedHangingCable = () => current;
export const selectHangingCable = (id: string | null) => { current = id; subs.forEach(f => f()); };
export const useSelectedHangingCable = () =>
  useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, () => current, () => null);
