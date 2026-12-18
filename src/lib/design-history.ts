// Undo / redo history for editable designer content.
//
// The designer keeps its editable data in several React states (poles, spans,
// plan features). Rather than refactoring every setter, we snapshot the
// serialisable slice of state whenever it settles and keep a bounded stack.
// Undo/redo simply re-applies an older snapshot through `apply`.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const LIMIT = 100;
const SETTLE_MS = 350;

export interface HistoryApi {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /** Number of snapshots behind the current position. */
  depth: number;
  /** Reset the stack to the given snapshot (e.g. after loading a project). */
  reset: (snapshot: unknown) => void;
}

export function useHistory<T>(
  snapshot: T,
  apply: (s: T) => void,
  opts?: { enabled?: boolean },
): HistoryApi {
  const enabled = opts?.enabled ?? true;
  const stack = useRef<string[]>([]);
  const index = useRef(-1);
  const applying = useRef(false);
  const [, force] = useState(0);
  const rerender = useCallback(() => force((n) => n + 1), []);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  const serialized = useMemo(() => {
    try { return JSON.stringify(snapshot); } catch { return ""; }
  }, [snapshot]);

  // Seed the very first snapshot immediately.
  if (stack.current.length === 0 && serialized) {
    stack.current = [serialized];
    index.current = 0;
  }

  useEffect(() => {
    if (!enabled || !serialized) return;
    if (applying.current) { applying.current = false; return; }
    if (stack.current[index.current] === serialized) return;
    const t = setTimeout(() => {
      if (stack.current[index.current] === serialized) return;
      const next = stack.current.slice(0, index.current + 1);
      next.push(serialized);
      while (next.length > LIMIT) next.shift();
      stack.current = next;
      index.current = next.length - 1;
      rerender();
    }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [serialized, enabled, rerender]);

  const goto = useCallback((i: number) => {
    const raw = stack.current[i];
    if (raw == null) return;
    applying.current = true;
    index.current = i;
    try { applyRef.current(JSON.parse(raw) as T); } catch { /* corrupt entry — ignore */ }
    rerender();
  }, [rerender]);

  const undo = useCallback(() => { if (index.current > 0) goto(index.current - 1); }, [goto]);
  const redo = useCallback(() => {
    if (index.current < stack.current.length - 1) goto(index.current + 1);
  }, [goto]);

  const reset = useCallback((s: unknown) => {
    try {
      stack.current = [JSON.stringify(s)];
      index.current = 0;
      applying.current = true;
      rerender();
    } catch { /* ignore */ }
  }, [rerender]);

  // Keyboard shortcuts: Ctrl/Cmd+Z, Ctrl+Y, Ctrl+Shift+Z.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || el?.isContentEditable) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, enabled]);

  return {
    canUndo: index.current > 0,
    canRedo: index.current < stack.current.length - 1,
    undo,
    redo,
    depth: index.current,
    reset,
  };
}
