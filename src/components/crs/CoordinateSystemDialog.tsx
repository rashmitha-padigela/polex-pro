import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FileUp, Loader2, ShieldCheck, Sparkles, Upload, X } from "lucide-react";
import { toast } from "sonner";
import {
  fetchCrsDetails,
  fetchCrsHealth,
  fetchStatePlaneCrs,
  fetchUtmCrs,
  identifyPrj,
  searchCrs,
  suggestCrsFromData,
  type Bbox,
  type CrsDetails,
  type CrsHealth,
  type CrsSummary,
  type PrjIdentifyResponse,
} from "@/lib/crs/api";
import { ensureCrsRegistered } from "@/lib/crs/built-in-catalog";
import { isUsSurveyFootUnit } from "@/lib/crs/units";
import { uploadGridShiftFile, type ProjectCrsConfig } from "@/lib/crs/persistence";
import { CrsDetailsPanel } from "./CrsDetailsPanel";
import { VerifyAccuracyPanel } from "./VerifyAccuracyPanel";
import { cn } from "@/lib/utils";
import type { KeyboardEvent } from "react";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";

export type CrsCategory =
  | "Unknown or Unavailable"
  | "State Plane NAD83"
  | "State Plane NAD27"
  | "Custom"
  | "UTM"
  | "EPSG"
  | "ESRI"
  | "World"
  | "PRJ";

const CATEGORIES: CrsCategory[] = [
  "Unknown or Unavailable",
  "State Plane NAD83",
  "State Plane NAD27",
  "Custom",
  "UTM",
  "EPSG",
  "ESRI",
  "World",
  "PRJ",
];

interface Props {
  open: boolean;
  initialCrs?: ProjectCrsConfig | null;
  projectCrsId?: string;
  /** Optional imported coordinates for "Suggest from my data" (suggestions only, never auto-selected). */
  sampleCoords?: { x: number[]; y: number[] } | null;
  onClose: () => void;
  onConfirm: (crs: ProjectCrsConfig, details: CrsDetails | null) => void;
}

function downloadText(filename: string, content: string, mime = "text/plain") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function CoordinateSystemDialog({
  open,
  initialCrs,
  projectCrsId,
  sampleCoords,
  onClose,
  onConfirm,
}: Props) {
  const [tab, setTab] = useState<"select" | "verify">("select");
  const [health, setHealth] = useState<CrsHealth | null>(null);

  const [category, setCategory] = useState<CrsCategory>(
    (initialCrs?.category as CrsCategory | undefined) ?? "State Plane NAD83",
  );
  const [filterText, setFilterText] = useState("");
  const [debouncedFilter, setDebouncedFilter] = useState("");
  const [items, setItems] = useState<CrsSummary[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [zoneDropdownOpen, setZoneDropdownOpen] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialCrs?.id ?? null);
  const [details, setDetails] = useState<CrsDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  const [usSurveyFoot, setUsSurveyFoot] = useState<boolean>(initialCrs?.us_survey_foot ?? false);
  const [gridFileId, setGridFileId] = useState<string | null>(initialCrs?.grid_file_id ?? null);
  const [gridFileName, setGridFileName] = useState<string | null>(null);
  const [uploadingGrid, setUploadingGrid] = useState(false);

  const [prjResult, setPrjResult] = useState<PrjIdentifyResponse | null>(null);
  const [customText, setCustomText] = useState("");
  const [identifying, setIdentifying] = useState(false);

  const [pickMode, setPickMode] = useState(false);
  const [pickedBbox, setPickedBbox] = useState<Bbox | null>(null);

  const [suggestions, setSuggestions] = useState<CrsSummary[] | null>(null);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const gridInputRef = useRef<HTMLInputElement | null>(null);
  const prjInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const activeOptionRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  // Sync dialog selection from current project CRS whenever it opens.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const nextId = initialCrs?.id ?? projectCrsId ?? null;
      if (initialCrs?.category && CATEGORIES.includes(initialCrs.category as CrsCategory)) {
        setCategory(initialCrs.category as CrsCategory);
      }
      if (nextId) setSelectedId(nextId);
      setUsSurveyFoot(initialCrs?.us_survey_foot ?? false);
      setGridFileId(initialCrs?.grid_file_id ?? null);
      setTab("select");
      setZoneDropdownOpen(false);
      setExportMenuOpen(false);
    }
    wasOpenRef.current = open;
  }, [open, initialCrs, projectCrsId]);

  // Close zone dropdown on outside click
  useEffect(() => {
    if (!zoneDropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setZoneDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [zoneDropdownOpen]);

  useEffect(() => {
    if (zoneDropdownOpen) {
      activeOptionRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [zoneDropdownOpen, selectedId]);

  // Debounce text filter at 250ms
  useEffect(() => {
    const t = setTimeout(() => setDebouncedFilter(filterText.trim()), 200);
    return () => clearTimeout(t);
  }, [filterText]);

  // Load registry status on open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchCrsHealth()
      .then((h) => { if (!cancelled) setHealth(h); })
      .catch(() => { /* ignore health errors */ });
    return () => { cancelled = true; };
  }, [open]);

  // Fetch CRS list for active category, filter, and map bbox
  const loadList = useCallback(async () => {
    if (!open) return;
    if (category === "Unknown or Unavailable" || category === "Custom" || category === "PRJ") {
      setItems([]);
      return;
    }
    setListLoading(true);
    try {
      let rows: CrsSummary[] = [];
      if (pickedBbox) {
        const [west, south, east, north] = pickedBbox;
        rows = await searchCrs({
          q: debouncedFilter || undefined,
          auth: category === "EPSG" ? "EPSG" : category === "ESRI" ? "ESRI" : undefined,
          west,
          south,
          east,
          north,
          limit: 500,
        });
      } else if (category === "State Plane NAD83") {
        rows = await fetchStatePlaneCrs("NAD83");
      } else if (category === "State Plane NAD27") {
        rows = await fetchStatePlaneCrs("NAD27");
      } else if (category === "UTM") {
        rows = await fetchUtmCrs();
      } else if (category === "EPSG") {
        rows = await searchCrs({ auth: "EPSG", q: debouncedFilter || undefined, limit: 500 });
      } else if (category === "ESRI") {
        rows = await searchCrs({ auth: "ESRI", q: debouncedFilter || undefined, limit: 500 });
      } else if (category === "World") {
        rows = await searchCrs({ q: debouncedFilter || undefined, limit: 250 });
      }

      if (debouncedFilter && (category === "State Plane NAD83" || category === "State Plane NAD27" || category === "UTM")) {
        const q = debouncedFilter.toLowerCase();
        rows = rows.filter(
          (r) =>
            r.id.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            (r.area_of_use ?? "").toLowerCase().includes(q),
        );
      }
      setItems(rows);
      setSelectedId((prev) => {
        if (prev && rows.some((r) => r.id === prev)) return prev;
        if (category === "State Plane NAD83" && !debouncedFilter && !pickedBbox) {
          const tx = rows.find((r) => r.id === "EPSG:32140");
          if (tx) return tx.id;
        }
        return rows[0]?.id ?? prev;
      });
    } catch (err) {
      toast.error((err as Error).message);
      setItems([]);
    } finally {
      setListLoading(false);
    }
  }, [open, category, debouncedFilter, pickedBbox]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Fetch /crs/details when a CRS is selected and auto-set US Survey foot checkbox from axes[0].unit
  useEffect(() => {
    if (!open || !selectedId || selectedId === "UNKNOWN") {
      setDetails(null);
      return;
    }
    let cancelled = false;
    setDetailsLoading(true);
    fetchCrsDetails(selectedId)
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        if (d.axes?.[0]?.unit) {
          setUsSurveyFoot(isUsSurveyFootUnit(d.axes[0].unit));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetails(null);
          toast.error((err as Error).message);
        }
      })
      .finally(() => { if (!cancelled) setDetailsLoading(false); });
    return () => { cancelled = true; };
  }, [open, selectedId]);

  const handleGridUpload = async (file: File) => {
    setUploadingGrid(true);
    try {
      const uploaded = await uploadGridShiftFile(file);
      setGridFileId(uploaded.id);
      setGridFileName(uploaded.filename);
      toast.success(`Uploaded grid shift file: ${uploaded.filename}`);
    } catch (err) {
      setGridFileId(`local:${file.name}`);
      setGridFileName(file.name);
      toast.info(`Attached local grid shift file: ${file.name} (${(err as Error).message})`);
    } finally {
      setUploadingGrid(false);
    }
  };

  const runIdentify = async (text: string) => {
    if (!text.trim()) return;
    setIdentifying(true);
    try {
      const res = await identifyPrj(text);
      setPrjResult(res);
      if (res.best_epsg) setSelectedId(res.best_epsg);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setIdentifying(false);
    }
  };

  const handlePrjFile = async (file: File) => {
    const text = await file.text();
    await runIdentify(text);
  };

  const runSuggestFromData = async () => {
    if (!sampleCoords?.x.length || !sampleCoords?.y.length) {
      toast.error("No imported coordinates available to suggest a CRS.");
      return;
    }
    setSuggestLoading(true);
    try {
      const res = await suggestCrsFromData({ x: sampleCoords.x, y: sampleCoords.y, limit: 25 });
      setSuggestions(res);
      if (!res.length) toast.info("No candidate CRS matched the coordinate range.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSuggestLoading(false);
    }
  };

  const handleExport = (fmt: "wkt2" | "projjson" | "proj" | "prj" | "json") => {
    setExportMenuOpen(false);
    if (!details) { toast.error("Select a coordinate system first."); return; }
    const slug = (details.id || selectedId || "crs").replace(/[^a-zA-Z0-9_-]/g, "_");
    if (fmt === "wkt2") downloadText(`${slug}.wkt2`, details.wkt2);
    else if (fmt === "proj") downloadText(`${slug}.proj.txt`, details.proj_string);
    else if (fmt === "prj") downloadText(`${slug}.prj`, details.wkt1_esri);
    else if (fmt === "projjson") {
      const txt = typeof details.projjson === "string" ? details.projjson : JSON.stringify(details.projjson, null, 2);
      downloadText(`${slug}.proj.json`, txt, "application/json");
    } else {
      downloadText(`${slug}.json`, JSON.stringify(details, null, 2), "application/json");
    }
  };

  const handleConfirm = () => {
    if (category === "Unknown or Unavailable") {
      onConfirm(
        {
          id: "UNKNOWN",
          name: "Unknown or Unavailable",
          units: usSurveyFoot ? "ftUS" : "m",
          us_survey_foot: usSurveyFoot,
          grid_file_id: gridFileId,
          wkt2: null,
          category,
        },
        null,
      );
      onClose();
      return;
    }
    if (detailsLoading) {
      toast.info("Wait for coordinate system details to finish loading.");
      return;
    }
    if (category === "Custom" && !selectedId && customText.trim()) {
      void runIdentify(customText);
      toast.info("Parsing custom coordinate system — press OK again once identified.");
      return;
    }
    if (!selectedId) {
      toast.error("Pick a coordinate system before pressing OK.");
      return;
    }
    const rawDef = details?.proj_string || details?.wkt1_esri || details?.wkt2 || null;
    const registered = ensureCrsRegistered(selectedId, rawDef, usSurveyFoot);
    if (!registered) {
      toast.error(`Could not validate or register "${selectedId}". Choose a supported CRS or provide a valid WKT/PROJ definition.`);
      return;
    }
    onConfirm(
      {
        id: selectedId,
        name: details?.name ?? items.find((i) => i.id === selectedId)?.name ?? selectedId,
        units: details?.axes?.[0]?.unit ?? (usSurveyFoot ? "ftUS" : "m"),
        us_survey_foot: usSurveyFoot,
        grid_file_id: gridFileId,
        wkt2: details?.wkt2 ?? null,
        proj4: details?.proj_string ?? null,
        category,
      },
      details,
    );
    onClose();
  };

  useEscapeHandler(ESCAPE_PRIORITY.MODAL, () => {
    if (!open) return false;
    if (zoneDropdownOpen) { setZoneDropdownOpen(false); return true; }
    onClose();
    return "Closed coordinate system selection";
  }, open);

  if (!open) return null;

  const selectedSummary = items.find((i) => i.id === selectedId) ?? null;
  const selectedLabel =
    selectedSummary?.name ??
    details?.name ??
    (selectedId ? selectedId : listLoading ? "Loading coordinate systems…" : "Select a coordinate system…");

  const handleDropdownKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!items.length) return;
    const idx = items.findIndex((i) => i.id === selectedId);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = items[Math.min(items.length - 1, idx < 0 ? 0 : idx + 1)];
      if (next) setSelectedId(next.id);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = items[Math.max(0, idx <= 0 ? 0 : idx - 1)];
      if (prev) setSelectedId(prev.id);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setZoneDropdownOpen((v) => !v);
    } else if (e.key === "Escape") {
      if (zoneDropdownOpen) {
        e.preventDefault();
        e.stopPropagation();
        setZoneDropdownOpen(false);
      }
    }
  };

  const focusFieldClass =
    "w-full rounded border border-input bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary";

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-background/70 backdrop-blur-xs grid place-items-center p-3">
      <div className="w-full max-w-5xl rounded-lg border border-border bg-card shadow-2xl max-h-[92vh] flex flex-col text-card-foreground">
        <header className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-muted/60 rounded-t-lg">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">Coordinate System Selection</h2>
            <div className="inline-flex rounded border border-border bg-background p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTab("select")}
                className={cn("px-2 py-0.5 rounded", tab === "select" ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground")}
              >
                Selection
              </button>
              <button
                type="button"
                onClick={() => setTab("verify")}
                className={cn("px-2 py-0.5 rounded inline-flex items-center gap-1", tab === "verify" ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground")}
              >
                <ShieldCheck className="w-3 h-3" /> Verify Accuracy
              </button>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-accent">
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-4 overflow-auto flex-1 space-y-3">
          {tab === "verify" ? (
            <VerifyAccuracyPanel
              defaultSourceCrs={selectedId ?? ""}
              defaultTargetCrs={projectCrsId ?? ""}
              usSurveyFoot={usSurveyFoot}
              health={health}
            />
          ) : (
            <>
              <div className="space-y-1 text-xs text-muted-foreground leading-relaxed">
                <p>Select coordinate system for this file or project to have it projected into the project coordinate system.</p>
                <p>If your system is not listed, choose Custom to paste WKT/PROJ details or choose PRJ to load a .prj file.</p>
              </div>

              <div className="grid lg:grid-cols-[1.15fr_1fr] gap-4">
                {/* Left column: classic engineering selection controls */}
                <div className="space-y-3">
                  <label className="block space-y-1 text-xs">
                    <span className="font-medium text-foreground">Coordinate system category</span>
                    <select
                      aria-label="Coordinate system category"
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value as CrsCategory);
                        setSuggestions(null);
                        setZoneDropdownOpen(false);
                      }}
                      className={focusFieldClass}
                    >
                      {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </label>

                  <p className="text-xs text-muted-foreground">
                    Now pick a coordinate system or a zone from the category selected above.
                  </p>

                  {category !== "Unknown or Unavailable" && category !== "Custom" && category !== "PRJ" && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label htmlFor="crs-filter-input" className="font-medium text-foreground">
                          Show only systems containing (this filters the coordinate systems listed):
                        </label>
                        <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                          {items.length} system{items.length === 1 ? "" : "s"}
                        </span>
                      </div>
                      <input
                        id="crs-filter-input"
                        value={filterText}
                        onChange={(e) => setFilterText(e.target.value)}
                        placeholder="Type code, state, or zone name (e.g. 4204, Texas, UTM 14N)…"
                        className={focusFieldClass}
                      />

                      {/* Classic Coordinate System / Zone Dropdown */}
                      <div className="relative" ref={dropdownRef}>
                        <button
                          type="button"
                          role="combobox"
                          aria-expanded={zoneDropdownOpen}
                          aria-label="Coordinate system or zone"
                          onClick={() => setZoneDropdownOpen((v) => !v)}
                          onKeyDown={handleDropdownKeyDown}
                          className={cn(
                            focusFieldClass,
                            "flex items-center justify-between gap-2 text-left font-medium",
                          )}
                        >
                          <span className="truncate">{selectedLabel}</span>
                          {listLoading ? (
                            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-muted-foreground" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                          )}
                        </button>

                        {zoneDropdownOpen && (
                          <div
                            role="listbox"
                            aria-label="Coordinate systems"
                            className="absolute left-0 right-0 top-full mt-1 z-30 max-h-64 overflow-y-auto rounded border border-border bg-popover text-popover-foreground shadow-xl"
                          >
                            {items.length === 0 ? (
                              <div className="px-3 py-3 text-xs text-muted-foreground text-center">
                                {listLoading ? "Loading coordinate systems…" : "No coordinate systems match the current filter."}
                              </div>
                            ) : (
                              items.map((item) => {
                                const isSelected = item.id === selectedId;
                                return (
                                  <button
                                    key={item.id}
                                    ref={isSelected ? activeOptionRef : undefined}
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    onClick={() => {
                                      setSelectedId(item.id);
                                      setZoneDropdownOpen(false);
                                    }}
                                    className={cn(
                                      "w-full text-left px-2.5 py-1 text-xs flex items-center justify-between gap-2 transition-colors",
                                      isSelected
                                        ? "bg-primary text-primary-foreground font-medium"
                                        : "hover:bg-accent hover:text-accent-foreground",
                                    )}
                                  >
                                    <span className="truncate">{item.name}</span>
                                    <span className={cn("font-mono text-[10px] shrink-0", isSelected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                                      {item.id}
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>

                      {sampleCoords && sampleCoords.x.length > 0 && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => void runSuggestFromData()}
                            disabled={suggestLoading}
                            className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-accent"
                          >
                            {suggestLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                            Suggest from my data
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {category === "PRJ" && (
                    <div className="rounded border border-border bg-background p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">Identify ESRI .prj File</span>
                        <button
                          type="button"
                          onClick={() => prjInputRef.current?.click()}
                          disabled={identifying}
                          className="inline-flex items-center gap-1.5 rounded border border-border bg-muted px-2.5 py-1 text-xs hover:bg-accent"
                        >
                          {identifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                          Select PRJ File
                        </button>
                      </div>
                      {prjResult && (
                        <div className="rounded bg-muted/60 p-2 space-y-1 text-[11px]">
                          <div><span className="text-muted-foreground">Parsed name:</span> {prjResult.parsed_name || "—"}</div>
                          <div><span className="text-muted-foreground">Datum:</span> {prjResult.datum || "—"} · <span className="text-muted-foreground">Units:</span> {prjResult.units.join(", ") || "—"}</div>
                          {prjResult.matches.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setSelectedId(m.id)}
                              className="block w-full text-left rounded px-2 py-1 hover:bg-primary hover:text-primary-foreground font-mono"
                            >
                              Matched {m.id} (confidence {Math.round(m.confidence <= 1 ? m.confidence * 100 : m.confidence)}%)
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {category === "Custom" && (
                    <div className="rounded border border-border bg-background p-3 space-y-2 text-xs">
                      <label className="block space-y-1">
                        <span className="font-medium">Paste WKT / PROJ / PROJJSON definition</span>
                        <textarea
                          rows={4}
                          value={customText}
                          onChange={(e) => setCustomText(e.target.value)}
                          placeholder="Paste WKT2, WKT1, PROJ string, or PROJJSON…"
                          className={focusFieldClass + " font-mono text-[11px]"}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void runIdentify(customText)}
                        disabled={identifying || !customText.trim()}
                        className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                      >
                        {identifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Parse &amp; Identify
                      </button>
                      {prjResult && (
                        <div className="rounded bg-muted/60 p-2 space-y-1 text-[11px]">
                          <div><span className="text-muted-foreground">Parsed name:</span> {prjResult.parsed_name || "—"}</div>
                          <div><span className="text-muted-foreground">Datum:</span> {prjResult.datum || "—"} · <span className="text-muted-foreground">Units:</span> {prjResult.units.join(", ") || "—"}</div>
                          {prjResult.best_epsg && (
                            <div className="font-mono font-medium">Best match: {prjResult.best_epsg}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {suggestions && (
                    <div className="rounded border border-border bg-muted/40 p-2 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between font-medium">
                        <span>SUGGESTIONS ONLY — confirm area of use on the map (never auto-selected)</span>
                        <button type="button" onClick={() => setSuggestions(null)} className="underline">Dismiss</button>
                      </div>
                      <div className="max-h-28 overflow-auto divide-y divide-border/50 rounded border border-border bg-background">
                        {suggestions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSelectedId(s.id)}
                            className={cn(
                              "w-full text-left px-2 py-1 text-[11px] hover:bg-primary hover:text-primary-foreground",
                              selectedId === s.id && "bg-primary text-primary-foreground",
                            )}
                          >
                            <span className="font-mono font-semibold">{s.id}:</span> {s.name} — {s.area_of_use}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Grid Shift File section */}
                  <div className="space-y-1.5 text-xs pt-1">
                    <p className="text-muted-foreground">
                      Finally, pick a grid shift file (this is optional and only required for HARN/HPGN data, NAD27/83 is built in).
                    </p>
                    <button
                      type="button"
                      onClick={() => gridInputRef.current?.click()}
                      disabled={uploadingGrid}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-accent"
                    >
                      {uploadingGrid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      Select Grid Shift File
                    </button>
                    {gridFileName && (
                      <div className="text-[11px] font-mono text-primary truncate">
                        Grid file: {gridFileName}
                      </div>
                    )}
                  </div>

                  {/* PRJ File section */}
                  <div className="space-y-1.5 text-xs">
                    <p className="text-muted-foreground">
                      Alternatively, if the PRJ coordinate system is selected above, choose a PRJ file which defines your coordinate system (must be in WKT or PROJ format).
                    </p>
                    <button
                      type="button"
                      onClick={() => prjInputRef.current?.click()}
                      disabled={category !== "PRJ" || identifying}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-accent disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <FileUp className="w-3.5 h-3.5" /> Select PRJ File
                    </button>
                    <input
                      ref={gridInputRef}
                      type="file"
                      className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleGridUpload(f); e.target.value = ""; }}
                    />
                    <input
                      ref={prjInputRef}
                      type="file"
                      accept=".prj,.wkt,.txt"
                      className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) void handlePrjFile(f); e.target.value = ""; }}
                    />
                  </div>

                  {/* Foot Definition */}
                  <fieldset className="rounded border border-border bg-background p-2.5 space-y-1.5 text-xs">
                    <legend className="px-1 font-semibold text-[11px]">Foot Definition</legend>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={usSurveyFoot}
                        onChange={(e) => setUsSurveyFoot(e.target.checked)}
                        className="focus:ring-2 focus:ring-primary"
                      />
                      <span>Coordinates are in US Survey foot instead of International foot.</span>
                    </label>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      Note: all calculations in POLE X PRO are performed internally in Meters. To convert between Meters and Feet, POLE X PRO uses the International Foot.
                    </p>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      If instead, your input (or output as appropriate) is in US Survey feet then check this box and POLE X PRO will apply the 0.999998 International foot to Survey foot factor as necessary for cartographic calculations.
                    </p>
                  </fieldset>
                </div>

                {/* Right column: Details panel + Leaflet Area of Use map */}
                <CrsDetailsPanel
                  details={details}
                  selectedId={selectedId}
                  loading={detailsLoading}
                  pickMode={pickMode}
                  pickedBbox={pickedBbox}
                  onTogglePickMode={() => setPickMode((v) => !v)}
                  onClearPickedArea={() => { setPickedBbox(null); setPickMode(false); }}
                  onPickArea={(bbox) => { setPickedBbox(bbox); setPickMode(false); }}
                />
              </div>
            </>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-border bg-muted/60 rounded-b-lg text-xs">
          <div className="text-[10px] font-mono text-muted-foreground">
            {health
              ? `Registry: ${health.proj_version} · ${health.epsg_version}`
              : "Built-in EPSG / State Plane / UTM Registry"}
          </div>
          <div className="flex items-center gap-2 relative">
            <div className="relative">
              <button
                type="button"
                onClick={() => setExportMenuOpen((v) => !v)}
                disabled={!details}
                className="inline-flex items-center gap-1 rounded border border-border bg-background px-3 py-1.5 hover:bg-accent disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" /> Export
              </button>
              {exportMenuOpen && details && (
                <div className="absolute bottom-full right-0 mb-1 w-44 rounded border border-border bg-background shadow-lg py-1 z-20">
                  <button type="button" onClick={() => handleExport("wkt2")} className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent">WKT2 (.wkt2)</button>
                  <button type="button" onClick={() => handleExport("projjson")} className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent">PROJJSON (.proj.json)</button>
                  <button type="button" onClick={() => handleExport("proj")} className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent">PROJ string (.txt)</button>
                  <button type="button" onClick={() => handleExport("prj")} className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent">ESRI .prj (.prj)</button>
                  <button type="button" onClick={() => handleExport("json")} className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent">Full Details (.json)</button>
                </div>
              )}
            </div>
            <button type="button" onClick={onClose} className="rounded border border-border bg-background px-3 py-1.5 hover:bg-accent">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="rounded bg-primary px-4 py-1.5 font-medium text-primary-foreground hover:bg-primary/90"
            >
              OK
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}