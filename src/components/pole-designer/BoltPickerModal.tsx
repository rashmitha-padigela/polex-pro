// Modal that asks the user which bolt class to place. Shown whenever a
// user drops a Bolt or Ring Bolt onto a pole so every bolt is typed at
// creation time — Auto Fix then trusts these classes when routing.

import { X } from "lucide-react";
import { BOLT_CLASSES, BOLT_COLORS, BOLT_LABELS, type BoltClass } from "./bolts";

interface Props {
  open: boolean;
  kindLabel: string; // "Bolt" or "Ring Bolt"
  onSelect: (c: BoltClass) => void;
  onCancel: () => void;
}

export function BoltPickerModal({ open, kindLabel, onSelect, onCancel }: Props) {
  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-surface border border-border shadow-elevation-3 overflow-hidden">
        <header className="flex items-center justify-between px-5 py-3 border-b border-border">
          <h2 className="font-semibold text-sm">Select {kindLabel} Type</h2>
          <button onClick={onCancel} className="p-1 rounded hover:bg-accent">
            <X className="w-4 h-4" />
          </button>
        </header>
        <div className="p-4 grid grid-cols-2 gap-2">
          {BOLT_CLASSES.map((c) => (
            <button
              key={c}
              onClick={() => onSelect(c)}
              className="flex items-center gap-3 rounded-md border border-border p-3 text-left hover:border-primary hover:bg-primary/5 transition"
            >
              <span
                className="w-4 h-4 rounded-full border border-border flex-none"
                style={{ background: BOLT_COLORS[c] }}
              />
              <div className="min-w-0">
                <div className="text-sm font-medium">{BOLT_LABELS[c]}</div>
                <div className="text-[11px] text-muted-foreground capitalize">Carries {c} conductors only</div>
              </div>
            </button>
          ))}
        </div>
        <footer className="px-5 py-2 border-t border-border bg-muted/30 text-[11px] text-muted-foreground">
          Each bolt only accepts its matching conductor type. Auto Fix uses this to route networks correctly.
        </footer>
      </div>
    </div>
  );
}
