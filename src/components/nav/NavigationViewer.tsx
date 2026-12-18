import { useEffect, useRef, useState } from "react";
import { Crosshair, Home, Maximize2, RotateCcw, RotateCw, Terminal } from "lucide-react";
import { cn } from "@/lib/utils";
import { UtilityViewerEngine, type DebugSnapshot } from "@/nav/viewer-engine";
import type { NetworkPickTarget } from "@/nav/network-scene-builder";
import { VIEWCUBE_MARGIN_PX, VIEWCUBE_SIZE_PX } from "@/nav/view-cube";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";
import type { PoleState, Span } from "@/components/pole-designer/types";

export interface NavigationViewerProps {
  poles: PoleState[];
  spans: Span[];
  activePoleId: string | null;
  selectedPoleIds: string[];
  selectedAttachmentId: string | null;
  selectedSpanId: string | null;
  bgColor?: string;
  onPickPole: (poleId: string, additive: boolean) => void;
  onPickAttachment: (poleId: string, attachmentId: string) => void;
  onPickSpan: (spanId: string, additive: boolean) => void;
  onClearSelection?: () => void;
  focusRequest?: { poleId: string; seq: number } | null;
}

function isColorDark(hex?: string): boolean {
  if (!hex || !/^#?[0-9a-f]{6}$/i.test(hex)) {
    return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  }
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) < 120;
}

/**
 * Embedded 3D Network Viewer inside Design View.
 * The 3D scene, camera, ViewCube and single rAF loop live in UtilityViewerEngine.
 * All debug telemetry writes straight into DOM refs at ~30 Hz (no React state in render path).
 */
export function NavigationViewer({
  poles,
  spans,
  activePoleId,
  selectedPoleIds,
  selectedAttachmentId,
  selectedSpanId,
  bgColor,
  onPickPole,
  onPickAttachment,
  onPickSpan,
  onClearSelection,
  focusRequest,
}: NavigationViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<UtilityViewerEngine | null>(null);
  const [debugOpen, setDebugOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [hovered, setHovered] = useState<NetworkPickTarget | null>(null);
  const prevPoleCountRef = useRef<number>(poles.length);

  // Keep latest callbacks in refs so the WebGL engine never re-mounts on React re-renders
  const callbacksRef = useRef({ onPickPole, onPickAttachment, onPickSpan, onClearSelection });
  callbacksRef.current = { onPickPole, onPickAttachment, onPickSpan, onClearSelection };

  // Direct DOM refs for 30 Hz debug values (zero React re-renders)
  const headingRef = useRef<HTMLSpanElement | null>(null);
  const pitchRef = useRef<HTMLSpanElement | null>(null);
  const rollRef = useRef<HTMLSpanElement | null>(null);
  const quatRef = useRef<HTMLSpanElement | null>(null);
  const targetRef = useRef<HTMLSpanElement | null>(null);
  const distRef = useRef<HTMLSpanElement | null>(null);
  const fpsRef = useRef<HTMLSpanElement | null>(null);
  const callsRef = useRef<HTMLSpanElement | null>(null);
  const syncRef = useRef<HTMLSpanElement | null>(null);
  const zoneRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const writeDebug = (s: DebugSnapshot) => {
      if (headingRef.current) headingRef.current.textContent = s.heading;
      if (pitchRef.current) pitchRef.current.textContent = s.pitch;
      if (rollRef.current) rollRef.current.textContent = s.roll;
      if (quatRef.current) quatRef.current.textContent = `${s.qx}, ${s.qy}, ${s.qz}, ${s.qw}`;
      if (targetRef.current) targetRef.current.textContent = s.target;
      if (distRef.current) distRef.current.textContent = s.distance;
      if (fpsRef.current) fpsRef.current.textContent = s.fps;
      if (callsRef.current) callsRef.current.textContent = s.drawCalls;
      if (syncRef.current) syncRef.current.textContent = s.syncError;
      if (zoneRef.current) zoneRef.current.textContent = s.hoveredZone;
    };

    const engine = new UtilityViewerEngine(
      container,
      {
        onDebugSample: writeDebug,
        onReady: () => setReady(true),
        onHover: (target) => setHovered(target),
        onPick: (target, { additive }) => {
          if (!target) {
            callbacksRef.current.onClearSelection?.();
            return;
          }
          if (target.kind === "pole") {
            callbacksRef.current.onPickPole(target.poleId, additive);
          } else if (target.kind === "attachment") {
            callbacksRef.current.onPickAttachment(target.poleId, target.attachmentId);
          } else if (target.kind === "span") {
            callbacksRef.current.onPickSpan(target.spanId, additive);
          }
        },
      },
      { poles, spans, activePoleId, selectedPoleIds, selectedAttachmentId, selectedSpanId },
    );
    engineRef.current = engine;
    engine.setTheme({ bgColor, dark: isColorDark(bgColor) });

    const observer = new MutationObserver(() => {
      engine.setTheme({ bgColor, dark: isColorDark(bgColor) });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    return () => {
      observer.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live real-time topology & selection sync without resetting user camera
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const hadNone = prevPoleCountRef.current === 0 && poles.length > 0;
    prevPoleCountRef.current = poles.length;
    engine.setNetworkData(
      { poles, spans, activePoleId, selectedPoleIds, selectedAttachmentId, selectedSpanId },
      { refit: hadNone },
    );
  }, [poles, spans, activePoleId, selectedPoleIds, selectedAttachmentId, selectedSpanId]);

  // Live theme / background sync with Design View appearance
  useEffect(() => {
    engineRef.current?.setTheme({ bgColor, dark: isColorDark(bgColor) });
  }, [bgColor]);

  // Respond to external "Go to Pole Location" focus requests
  useEffect(() => {
    if (!focusRequest?.poleId) return;
    engineRef.current?.focusPole(focusRequest.poleId);
  }, [focusRequest]);

  // Toggle Debug Panel with the D key (ignore when typing in an input)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;
      const target = ev.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (ev.key === "d" || ev.key === "D") {
        ev.preventDefault();
        setDebugOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEscapeHandler(
    ESCAPE_PRIORITY.TOOL_STEP,
    () => (engineRef.current?.rig.cancelAnimation() ? "View transition cancelled" : false),
    true,
  );

  const cubeRight = VIEWCUBE_MARGIN_PX;
  const cubeTop = VIEWCUBE_MARGIN_PX;

  return (
    <div className="relative h-full w-full overflow-hidden bg-background select-none" data-scene-ready={ready ? "true" : undefined}>
      {/* Imperative Three.js WebGL canvas mount */}
      <div ref={containerRef} className="h-full w-full" aria-label="3D Utility-Network Viewport" />

      {/* Subtle hover identification pill */}
      {hovered && (
        <div className="pointer-events-none absolute bottom-12 left-1/2 z-10 -translate-x-1/2 rounded-md border border-border bg-surface/92 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-elevation-2 backdrop-blur-md">
          <span className="mr-1.5 font-mono text-[10px] uppercase tracking-wider text-primary">
            {hovered.kind === "pole" ? "Pole" : hovered.kind === "span" ? "Span" : hovered.attachmentKind}
          </span>
          <span>{hovered.label}</span>
        </div>
      )}

      {/* Bottom-left compact CAD navigation toolbar (never collides with top-left selection actions) */}
      <div className="pointer-events-auto absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-1 rounded-md border border-border/80 bg-surface/90 px-1.5 py-1 shadow-elevation-2 backdrop-blur-md">
        <button
          type="button"
          onClick={() => engineRef.current?.fitNetwork()}
          title="Fit entire network topology"
          className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Maximize2 className="h-3 w-3" />
          Fit Network
        </button>
        {activePoleId && (
          <button
            type="button"
            onClick={() => engineRef.current?.focusPole(activePoleId)}
            title="Focus camera on selected pole"
            className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            <Crosshair className="h-3 w-3" />
            Focus Pole
          </button>
        )}
        <button
          type="button"
          onClick={() => engineRef.current?.goHome()}
          title="Home view (SW ISO)"
          className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Home className="h-3 w-3" />
          Home
        </button>
        <div className="h-4 w-px bg-border" />
        <button
          type="button"
          onClick={() => setDebugOpen((v) => !v)}
          aria-pressed={debugOpen}
          title="Toggle navigation debug panel (D)"
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded px-2 font-mono text-[10px] font-medium transition-colors",
            debugOpen
              ? "bg-primary text-primary-foreground"
              : "text-foreground/80 hover:bg-accent hover:text-accent-foreground",
          )}
        >
          <Terminal className="h-3 w-3" />
          HUD (D)
        </button>
      </div>

      {/* ViewCube satellite buttons positioned tightly around the 140x140 top-right viewport */}
      <div
        className="pointer-events-none absolute z-10"
        style={{ top: cubeTop, right: cubeRight, width: VIEWCUBE_SIZE_PX, height: VIEWCUBE_SIZE_PX }}
      >
        {/* Home (SW ISO) — top-left of ViewCube */}
        <button
          type="button"
          onClick={() => engineRef.current?.goHome()}
          title="Home (SW ISO)"
          aria-label="Home view (SW ISO)"
          className="pointer-events-auto absolute -left-2 -top-2 grid h-7 w-7 place-items-center rounded-full border border-border bg-surface/90 text-foreground shadow-elevation-1 backdrop-blur-sm transition-colors hover:border-primary hover:bg-accent"
        >
          <Home className="h-3.5 w-3.5" />
        </button>

        {/* Rotate -90° / +90° about World Z — top-right of ViewCube */}
        <div className="pointer-events-auto absolute -right-2 -top-2 flex items-center gap-1">
          <button
            type="button"
            onClick={() => engineRef.current?.rotateZ(Math.PI / 2)}
            title="Rotate -90° around Z"
            aria-label="Rotate counter-clockwise 90 degrees"
            className="grid h-7 w-7 place-items-center rounded-full border border-border bg-surface/90 text-foreground shadow-elevation-1 backdrop-blur-sm transition-colors hover:border-primary hover:bg-accent"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => engineRef.current?.rotateZ(-Math.PI / 2)}
            title="Rotate +90° around Z"
            aria-label="Rotate clockwise 90 degrees"
            className="grid h-7 w-7 place-items-center rounded-full border border-border bg-surface/90 text-foreground shadow-elevation-1 backdrop-blur-sm transition-colors hover:border-primary hover:bg-accent"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible Monospace Glass Telemetry Panel stacked above toolbar (toggled via D key) */}
      <aside
        aria-label="Navigation Debug Telemetry"
        className={cn(
          "pointer-events-auto absolute bottom-12 left-3 z-10 w-[296px] max-w-[calc(100%-1.5rem)] rounded-lg border border-border/75 bg-sidebar/90 p-3 font-mono text-[11px] leading-5 text-sidebar-foreground shadow-elevation-3 backdrop-blur-md transition-opacity duration-150",
          debugOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div className="mb-2 flex items-center justify-between border-b border-sidebar-border pb-1.5 text-[10px] uppercase tracking-[0.14em] text-sidebar-foreground/65">
          <span>NAV TELEMETRY · 30 Hz</span>
          <span className="text-sidebar-primary">Z-UP ENU</span>
        </div>
        <dl className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-0.5 tabular-nums">
          <dt className="text-sidebar-foreground/60">Heading</dt>
          <dd className="text-right font-semibold"><span ref={headingRef}>45.00°</span></dd>
          <dt className="text-sidebar-foreground/60">Pitch</dt>
          <dd className="text-right font-semibold"><span ref={pitchRef}>-35.26°</span></dd>
          <dt className="text-sidebar-foreground/60">Roll</dt>
          <dd className="text-right font-semibold"><span ref={rollRef}>0.00°</span></dd>
          <dt className="text-sidebar-foreground/60">Quat xyzw</dt>
          <dd className="truncate text-right text-[10px]"><span ref={quatRef}>0, 0, 0, 1</span></dd>
          <dt className="text-sidebar-foreground/60">Target</dt>
          <dd className="text-right"><span ref={targetRef}>0.00, 0.00, 6.00 m</span></dd>
          <dt className="text-sidebar-foreground/60">Distance</dt>
          <dd className="text-right"><span ref={distRef}>76.00 m</span></dd>
          <dt className="text-sidebar-foreground/60">FPS / Calls</dt>
          <dd className="text-right">
            <span ref={fpsRef}>60</span> fps · <span ref={callsRef}>0</span> draws
          </dd>
          <dt className="text-sidebar-foreground/60">Cube Zone</dt>
          <dd className="text-right text-sidebar-foreground/85"><span ref={zoneRef}>—</span></dd>
          <dt className="mt-1 border-t border-sidebar-border pt-1 font-semibold text-sidebar-foreground/85">SYNC ERROR</dt>
          <dd className="mt-1 border-t border-sidebar-border pt-1 text-right font-bold text-sidebar-primary">
            <span ref={syncRef}>0.00°</span>
          </dd>
        </dl>
      </aside>
    </div>
  );
}