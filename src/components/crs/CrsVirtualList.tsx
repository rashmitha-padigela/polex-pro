import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { List, type ListImperativeAPI } from "react-window";
import type { CrsSummary } from "@/lib/crs/api";
import { cn } from "@/lib/utils";

interface RowData {
  items: CrsSummary[];
  selectedId: string | null;
  activeIndex: number;
  onSelect: (item: CrsSummary, index: number) => void;
}

function CrsRow({
  index,
  style,
  items,
  selectedId,
  activeIndex,
  onSelect,
}: {
  ariaAttributes: { "aria-posinset": number; "aria-setsize": number; role: "listitem" };
  index: number;
  style: CSSProperties;
} & RowData) {
  const item = items[index];
  if (!item) return null;
  const isSelected = item.id === selectedId;
  const isActive = index === activeIndex;

  return (
    <div style={style} role="option" aria-selected={isSelected}>
      <button
        type="button"
        onClick={() => onSelect(item, index)}
        className={cn(
          "w-full h-full px-2.5 py-1 text-left flex flex-col justify-center border-b border-border/50 transition-colors",
          isSelected
            ? "bg-blue-900 text-white"
            : isActive
              ? "bg-blue-900/15 text-foreground"
              : "hover:bg-accent text-foreground",
        )}
      >
        <div className="flex items-center gap-1.5 text-xs font-medium leading-tight truncate">
          <span className="font-mono shrink-0">{item.id}:</span>
          <span className="truncate">{item.name}</span>
          {item.deprecated && (
            <span className="ml-auto shrink-0 rounded px-1 py-0.5 text-[9px] uppercase bg-amber-500/20 text-amber-700 dark:text-amber-300">
              Deprecated
            </span>
          )}
        </div>
        <div
          className={cn(
            "text-[10px] leading-tight truncate mt-0.5",
            isSelected ? "text-blue-100" : "text-muted-foreground",
          )}
        >
          {item.area_of_use || item.type}
        </div>
      </button>
    </div>
  );
}

interface Props {
  items: CrsSummary[];
  selectedId: string | null;
  loading: boolean;
  emptyMessage?: string;
  height?: number;
  onSelect: (item: CrsSummary) => void;
}

export function CrsVirtualList({
  items,
  selectedId,
  loading,
  emptyMessage = "No coordinate systems match the current filter.",
  height = 220,
  onSelect,
}: Props) {
  const listRef = useRef<ListImperativeAPI | null>(null);
  const selectedIndex = items.findIndex((i) => i.id === selectedId);
  const activeIndex = selectedIndex >= 0 ? selectedIndex : 0;

  useEffect(() => {
    if (selectedIndex >= 0) {
      listRef.current?.scrollToRow({ index: selectedIndex, align: "smart" });
    }
  }, [selectedIndex]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!items.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = Math.min(items.length - 1, selectedIndex < 0 ? 0 : selectedIndex + 1);
      const item = items[next];
      if (item) onSelect(item);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = Math.max(0, selectedIndex <= 0 ? 0 : selectedIndex - 1);
      const item = items[prev];
      if (item) onSelect(item);
    } else if (e.key === "Home") {
      e.preventDefault();
      if (items[0]) onSelect(items[0]);
    } else if (e.key === "End") {
      e.preventDefault();
      const last = items[items.length - 1];
      if (last) onSelect(last);
    }
  };

  if (loading) {
    return (
      <div
        className="rounded border border-border bg-background p-2 space-y-2 overflow-hidden"
        style={{ height }}
        aria-busy="true"
      >
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="space-y-1 animate-pulse">
            <div className="h-3 w-3/4 rounded bg-muted" />
            <div className="h-2.5 w-1/2 rounded bg-muted/70" />
          </div>
        ))}
      </div>
    );
  }

  if (!items.length) {
    return (
      <div
        className="rounded border border-border bg-background grid place-items-center text-xs text-muted-foreground px-3 text-center"
        style={{ height: Math.min(height, 140) }}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div
      tabIndex={0}
      role="listbox"
      aria-label="Coordinate systems"
      onKeyDown={handleKeyDown}
      className="rounded border border-border bg-background overflow-hidden focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
      style={{ height }}
    >
      <List<RowData>
        listRef={listRef}
        rowComponent={CrsRow}
        rowCount={items.length}
        rowHeight={44}
        defaultHeight={height}
        style={{ height, width: "100%" }}
        rowProps={{
          items,
          selectedId,
          activeIndex,
          onSelect: (item) => onSelect(item),
        }}
      />
    </div>
  );
}