import { useEffect, useState, type CSSProperties } from "react";

export type AppearanceColor = "workspace" | "selection" | "pole" | "highlight" | "panel";
export interface CadAppearance {
  preset: "adaptive" | "graphite" | "paper";
  colors: Partial<Record<AppearanceColor, string>>;
  thickness: number;
  opacity: number;
  appearance: "solid" | "dashed" | "filled";
  compasses: boolean;
}
export const DEFAULT_CAD_APPEARANCE: CadAppearance = { preset: "adaptive", colors: {}, thickness: 2, opacity: 0.85, appearance: "solid", compasses: true };
const key = "polex:cad-appearance:v1";
export function useCadAppearance() {
  const [settings, setSettings] = useState<CadAppearance>(DEFAULT_CAD_APPEARANCE);
  const [loaded, setLoaded] = useState(false);
  const [colors, setColors] = useState<Record<AppearanceColor, string>>({ workspace: "", selection: "", pole: "", highlight: "", panel: "" });
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "null");
      if (raw && typeof raw === "object") setSettings({ ...DEFAULT_CAD_APPEARANCE, ...raw, preset: ["adaptive", "graphite", "paper"].includes(raw.preset) ? raw.preset : "adaptive", colors: Object.fromEntries(Object.entries(raw.colors ?? {}).filter(([, v]) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v))), thickness: Math.max(1, Math.min(6, Number(raw.thickness) || 2)), opacity: Math.max(0, Math.min(1, Number.isFinite(raw.opacity) ? raw.opacity : 0.85)), appearance: ["solid", "dashed", "filled"].includes(raw.appearance) ? raw.appearance : "solid" });
    } catch { /* defaults recover malformed preferences */ }
    setLoaded(true);
  }, []);
  useEffect(() => { if (loaded) try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* private mode */ } }, [settings, loaded]);
  useEffect(() => {
    const resolve = () => {
      const css = getComputedStyle(document.documentElement);
      const prefix = settings.preset === "adaptive" ? "--cad" : `--cad-${settings.preset}`;
      setColors(Object.fromEntries((["workspace", "selection", "pole", "highlight", "panel"] as const).map(role => [role, settings.colors[role] ?? css.getPropertyValue(`${prefix}-${role}`).trim()])) as Record<AppearanceColor, string>);
    };
    resolve();
    const observer = new MutationObserver(resolve);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [settings]);
  const panel = colors.panel;
  const rgb = /^#[0-9a-f]{6}$/i.test(panel) ? [1, 3, 5].map(i => parseInt(panel.slice(i, i + 2), 16)) : [];
  const darkPanel = rgb.length === 3 && (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) < 140;
  const style = (panel ? { "--surface": panel, "--color-surface": panel, "--card": panel, "--popover": panel, ...(settings.preset !== "adaptive" || settings.colors.panel ? {
    "--foreground": `var(--cad-${darkPanel ? "dark" : "light"}-ink)`, "--color-foreground": `var(--cad-${darkPanel ? "dark" : "light"}-ink)`,
    "--muted-foreground": `var(--cad-${darkPanel ? "dark" : "light"}-muted-ink)`, "--color-muted-foreground": `var(--cad-${darkPanel ? "dark" : "light"}-muted-ink)`,
    "--background": `var(--cad-${darkPanel ? "dark" : "light"}-input)`, "--color-background": `var(--cad-${darkPanel ? "dark" : "light"}-input)`,
    "--border": `var(--cad-${darkPanel ? "dark" : "light"}-border)`, "--color-border": `var(--cad-${darkPanel ? "dark" : "light"}-border)`,
    "--primary": colors.highlight, "--color-primary": colors.highlight,
    "--primary-foreground": `var(--cad-${darkPanel ? "light" : "dark"}-ink)`, "--color-primary-foreground": `var(--cad-${darkPanel ? "light" : "dark"}-ink)`,
  } : {}) } : {}) as CSSProperties;
  return { settings, setSettings, colors, style };
}