export const WORKSPACE_LAYOUT_KEY = "polex:cad-layout:v1";
export type WorkspacePanelId = "viewport" | "poles" | "pole-properties" | "coordinates" | "palette" | "map" | "attachments" | "point-cloud" | "street-view" | "analysis" | "load-cases" | "properties" | "camera" | "downloads";
export const WORKSPACE_PANELS: { id: WorkspacePanelId; title: string; edge: "left" | "right" | "bottom" }[] = [
  { id: "viewport", title: "Design Space", edge: "left" },
  { id: "poles", title: "Poles", edge: "left" },
  { id: "pole-properties", title: "Pole configuration", edge: "left" },
  { id: "palette", title: "Attachment palette", edge: "left" },
  { id: "attachments", title: "Attachments & spans", edge: "left" },
  { id: "properties", title: "Selection properties", edge: "right" },
  { id: "load-cases", title: "Load cases", edge: "right" },
  { id: "analysis", title: "NESC analysis", edge: "right" },
  { id: "coordinates", title: "Coordinates", edge: "right" },
  { id: "map", title: "Google Maps", edge: "right" },
  { id: "point-cloud", title: "Point clouds", edge: "right" },
  { id: "street-view", title: "Street View", edge: "right" },
  { id: "camera", title: "Camera & background", edge: "bottom" },
  { id: "downloads", title: "LiDAR downloads", edge: "bottom" },
];

export function workspaceShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, editing: boolean): "focus" | "reset" | null {
  if (editing) return null;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "r") return "reset";
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") return "focus";
  return null;
}

export function readWorkspaceLayout(raw: string | null): object | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || !data.grid || !data.panels || !data.panels.viewport) return null;
    const allowed = new Set(WORKSPACE_PANELS.map((p) => p.id));
    if (Object.keys(data.panels).some((id) => !allowed.has(id as WorkspacePanelId))) return null;
    return data;
  } catch { return null; }
}