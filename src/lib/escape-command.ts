import { useEffect, useRef } from "react";
import { toast } from "sonner";

/**
 * CAD-style Escape (ESC) command priority tiers.
 * Higher numbers run first; only the single highest-priority active handler
 * consumes each Escape press so nested operations unwind one step at a time.
 */
export const ESCAPE_PRIORITY = {
  INLINE_EDIT: 110,
  TOOL_STEP: 95,
  MODAL: 80,
  TOOL_MODE: 60,
  SELECTION: 40,
  WORKSPACE: 20,
} as const;

export type EscapeResult = boolean | string | void;

export type EscapeHandler = (event: KeyboardEvent) => EscapeResult;

interface RegisteredEscape {
  id: number;
  priority: number;
  handler: EscapeHandler;
}

let nextId = 1;
const registry: RegisteredEscape[] = [];
let listenerAttached = false;

function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el || typeof HTMLElement === "undefined" || !(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type?.toLowerCase();
    return type !== "button" && type !== "submit" && type !== "reset" && type !== "checkbox" && type !== "radio";
  }
  return false;
}

function isInsideDialogOrMenu(el: Element | null): boolean {
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper], [data-escape-modal="true"]'));
}

function sortedHandlers(): RegisteredEscape[] {
  return [...registry].sort((a, b) => (b.priority - a.priority) || (b.id - a.id));
}

function runHandlers(event: KeyboardEvent, minPriority: number): string | boolean {
  for (const entry of sortedHandlers()) {
    if (entry.priority < minPriority) break;
    const res = entry.handler(event);
    if (res === true || (typeof res === "string" && res.length > 0)) {
      event.preventDefault();
      event.stopPropagation();
      return res;
    }
  }
  return false;
}

/**
 * Resolve a single Escape key event against the registered priority stack.
 * Returns `false` if nothing handled it, `true` if handled silently, or a
 * short status message when the handler provides user feedback.
 */
export function dispatchEscapeEvent(event: KeyboardEvent): string | boolean {
  if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;

  const activeEl =
    (typeof document !== "undefined" && document.activeElement) ||
    (typeof Element !== "undefined" && event.target instanceof Element ? event.target : null);

  if (isEditableElement(activeEl)) {
    const inlineHandled = runHandlers(event, ESCAPE_PRIORITY.INLINE_EDIT);
    if (inlineHandled) return inlineHandled;
    if (!isInsideDialogOrMenu(activeEl)) {
      activeEl.blur();
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
  }

  return runHandlers(event, -Infinity);
}

function onGlobalKeyDown(event: KeyboardEvent) {
  const result = dispatchEscapeEvent(event);
  if (typeof result === "string" && result.length > 0) {
    toast.info(result, { id: "esc-command", duration: 1500 });
  }
}

function syncGlobalListener() {
  if (typeof window === "undefined") return;
  if (registry.length > 0 && !listenerAttached) {
    window.addEventListener("keydown", onGlobalKeyDown);
    listenerAttached = true;
  } else if (registry.length === 0 && listenerAttached) {
    window.removeEventListener("keydown", onGlobalKeyDown);
    listenerAttached = false;
  }
}

export function registerEscapeHandler(priority: number, handler: EscapeHandler): () => void {
  const entry: RegisteredEscape = { id: nextId++, priority, handler };
  registry.push(entry);
  syncGlobalListener();
  return () => {
    const idx = registry.indexOf(entry);
    if (idx >= 0) registry.splice(idx, 1);
    syncGlobalListener();
  };
}

/** Clear all registered Escape handlers (intended for unit tests). */
export function resetEscapeHandlers() {
  registry.length = 0;
  syncGlobalListener();
}

export function useEscapeHandler(priority: number, handler: EscapeHandler, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    return registerEscapeHandler(priority, (e) => ref.current(e));
  }, [priority, enabled]);
}