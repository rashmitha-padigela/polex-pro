// Convert the live pole-designer state into the Plan & Profile sheet model.
// This adapter intentionally refuses to invent elevations, spans, or geometry.

import { niceStep, type Alignment, type Building, type Road, type SheetData, type Structure } from "./model";
import { poleRoute } from "@/lib/pole-route";
import { profileRoutes } from "./routes";
import { enuFromLatLng } from "@/lib/coordinates";
import { aboveGroundHeight, embedDepth, type Attachment, type PoleState, type PoleType } from "@/components/pole-designer/types";
import { resolveEndpointLocal } from "@/lib/exporters/scene-geometry";
import { rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";

interface DesignAttachment {
  id: string;
  kind?: string;
  name?: string;
  heightFromTop: number;
  rotation_deg?: number;
  tilt_deg?: number;
  mountingAngle_deg?: number;
  props?: Record<string, unknown>;
}
interface DesignPole {
  id: string;
  label?: string;
  type?: PoleType;
  height_ft?: number;
  groundEmbed_ft?: number;
  layoutX_ft?: number;
  layoutZ_ft?: number;
  headingDeg?: number;
  groundElevation_ft?: number;
  gpsLat?: number;
  gpsLng?: number;
  attributes?: Record<string, unknown>;
  attachments?: DesignAttachment[];
}
interface DesignSpan {
  id: string;
  fromPoleId: string;
  toPoleId: string;
  fromRef?: string;
  toRef?: string;
  color?: string;
  sag_ft?: number;
  sagBasis?: string;
  size?: string;
  phase?: string;
  label?: string;
  conductorType?: string;
}
interface DesignFeature {
  id: string;
  kind: "road" | "building";
  points: { x: number; z: number }[];
  label?: string;
}
export interface SavedDesign {
  poles?: DesignPole[];
  spans?: DesignSpan[];
  planFeatures?: DesignFeature[];
}

function poleXY(p: DesignPole, origin: { lat: number; lng: number } | null): { x: number; z: number } | null {
  if (Number.isFinite(p.layoutX_ft) && Number.isFinite(p.layoutZ_ft ?? 0)) {
    return { x: p.layoutX_ft as number, z: p.layoutZ_ft ?? 0 };
  }
  if (origin && Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng)) {
    const enu = enuFromLatLng(p.gpsLat as number, p.gpsLng as number, origin);
    return { x: enu.east_ft, z: -enu.north_ft };
  }
  return null;
}

const REF_PREFIXES = new Set(["arm", "ins", "xfmr", "ring", "bolt"]);

function resolveRefAttachment(p: DesignPole, ref: string | undefined): DesignAttachment | undefined {
  if (!ref || !p.attachments?.length) return undefined;
  const direct = p.attachments.find((a) => a.id === ref);
  if (direct) return direct;
  const colonParts = ref.split(":");
  if (colonParts.length >= 2 && REF_PREFIXES.has(colonParts[0] ?? "")) {
    const byPrefix = p.attachments.find((a) => a.id === colonParts[1]);
    if (byPrefix) return byPrefix;
  }
  const hashBase = ref.split("#")[0];
  if (hashBase && hashBase !== ref) {
    const byHash = p.attachments.find((a) => a.id === hashBase);
    if (byHash) return byHash;
  }
  const tail = colonParts[colonParts.length - 1];
  return tail ? p.attachments.find((a) => a.id === tail) : undefined;
}

interface ResolvedEndpoint {
  height_ft: number;
  offsetX_ft?: number;
  offsetZ_ft?: number;
}

function resolveEndpoint(p: DesignPole, ref: string | undefined): ResolvedEndpoint | null {
  if (!ref || !Number.isFinite(p.height_ft)) return null;
  const above = aboveGroundHeight({
    height_ft: p.height_ft as number,
    groundEmbed_ft: Number.isFinite(p.groundEmbed_ft) ? (p.groundEmbed_ft as number) : 0,
  });
  const attachment = resolveRefAttachment(p, ref);
  if (!attachment || !Number.isFinite(attachment.heightFromTop)) return null;

  // When full 3D pole attachment geometry is present, derive exact 3D terminal position
  // (including crossarm slot offsets, insulator pin height, and pole rotation).
  if (p.type && attachment.kind && p.attachments?.every((a) => Boolean(a.kind))) {
    const local = resolveEndpointLocal(
      ref,
      p.attachments as unknown as Attachment[],
      above,
      p.type,
      p as unknown as PoleState,
    );
    if (local && Number.isFinite(local.y)) {
      const rotated = rotatePoleOffset(local, { headingDeg: p.headingDeg ?? 0 });
      const hasOffset = Math.hypot(rotated.x, rotated.z) > 1e-4;
      return {
        height_ft: rotated.y,
        ...(hasOffset ? { offsetX_ft: rotated.x, offsetZ_ft: rotated.z } : {}),
      };
    }
  }
  return { height_ft: above - attachment.heightFromTop };
}

function parsePositiveNumber(raw: unknown): number | null {
  const v = raw === "" || raw == null ? NaN : Number(raw);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function endpointVoltage(p: DesignPole, ref: string | undefined): number | null {
  const attachment = resolveRefAttachment(p, ref);
  if (attachment) {
    const own = parsePositiveNumber(attachment.props?.["voltage_kV"] ?? attachment.props?.["voltage"]);
    if (own != null) return own;
    const armId = attachment.props?.["crossarmId"];
    if (typeof armId === "string" && armId) {
      const arm = p.attachments?.find((a) => a.id === armId);
      const armKv = parsePositiveNumber(arm?.props?.["voltage_kV"] ?? arm?.props?.["voltage"]);
      if (armKv != null) return armKv;
    }
  }
  return parsePositiveNumber(p.attributes?.["voltage_kV"] ?? p.attributes?.["voltage"]);
}

/** Keep available plan geometry visible; incomplete engineering data blocks only the profile. */
export function sheetFromDesign(design: SavedDesign | null, projectName?: string, planAspect = 1506 / 380, routeId?: string): SheetData | null {
  const poles = (design?.poles ?? []).filter((p) => p && p.id);
  if (!poles.length) return null;

  const name = (p: DesignPole) => p.label?.trim() || p.id;
  const components = profileRoutes(poles, design?.spans ?? []);
  const combined = routeId === "all-alignments";
  const selectedRoute = routeId ? components.find(r => r.id === routeId) : undefined;
  const scope = selectedRoute ? poles.filter(p => selectedRoute.poleIds.includes(p.id)) : poles;
  const missingElevation = scope.filter(p => !Number.isFinite(p.groundElevation_ft));
  const missingHeight = scope.filter(p => !Number.isFinite(p.height_ft));

  const withGps = poles.filter((p) => Number.isFinite(p.gpsLat) && Number.isFinite(p.gpsLng));
  // Keep the coordinate frame coherent: do not mix GPS-derived feet with local layout feet.
  const origin = withGps.length === poles.length
    ? { lat: withGps[0].gpsLat as number, lng: withGps[0].gpsLng as number }
    : null;
  const pts = poles.flatMap((p) => {
    const xy = poleXY(p, origin);
    return xy ? [{ p, ...xy }] : [];
  });
  if (!pts.length) return null;
  const missingCoordinates = scope.filter(p => !pts.some(q => q.p.id === p.id));
  const routePts = selectedRoute ? pts.filter(q => selectedRoute.poleIds.includes(q.p.id)) : pts;
  const xs = pts.map((q) => q.x), zs = pts.map((q) => q.z);
  const spanX = Math.max(...xs) - Math.min(...xs), spanZ = Math.max(...zs) - Math.min(...zs);
  // Imported alignment stations are authoritative: they place separate circuits on one profile axis
  // (gaps between circuits stay empty) without inventing chainage from coordinates.
  const alignSta = (q: typeof pts[number]) => Number(((q.p as { attributes?: Record<string, unknown> }).attributes)?.station_ft);
  const aligned = routePts.length > 1 && routePts.every(q => q.p.attributes?.["station_ft"] != null && q.p.attributes?.["station_ft"] !== "" && Number.isFinite(alignSta(q)));
  const route = combined && !aligned
    ? (() => {
        const routes = components.map(component => poleRoute(routePts.filter(q => component.poleIds.includes(q.p.id))
          .map(q => ({ ...q, id: q.p.id, layoutX_ft: q.x, layoutZ_ft: q.z })), design?.spans ?? []));
        return { poles: routes.flatMap(r => r.poles), stations: routes.flatMap(r => r.stations),
          issue: routes.map((r, i) => r.issue ? `${components[i]?.label}: ${r.issue}` : null).filter(Boolean).join(" ") || null };
      })()
    : aligned
    ? (() => { const o = [...routePts].sort((a, b) => alignSta(a) - alignSta(b)).map(q => ({ ...q, id: q.p.id }));
        return { poles: o, stations: o.map(alignSta), issue: null as string | null }; })()
    : poleRoute(routePts.map(q => ({ ...q, id: q.p.id, layoutX_ft: q.x, layoutZ_ft: q.z })), design?.spans ?? []);
  const issues = [
    missingElevation.length ? `Ground elevation missing: ${missingElevation.map(name).join(", ")}.` : null,
    missingHeight.length ? `Pole height missing: ${missingHeight.map(name).join(", ")}.` : null,
    missingCoordinates.length ? `Coordinates missing: ${missingCoordinates.map(name).join(", ")}.` : null,
    route.issue,
  ].filter(Boolean);
  const profileIssue = issues.length ? issues.join(" ") : undefined;
  const stationById = new Map(route.poles.map((q, i) => [q.id, route.stations[i]]));
  const ordered = [...route.poles, ...pts.filter(q => !stationById.has(q.p.id)).map(q => ({ ...q, id: q.p.id }))];

  // One scale for X/Y: do not magnify tiny north/south deviations into a zigzag.
  const aspect = Math.max(0.1, planAspect);
  const width = Math.max(spanX, spanZ * aspect, 1), height = width / aspect;
  const minX = (Math.min(...xs) + Math.max(...xs) - width) / 2;
  const minZ = (Math.min(...zs) + Math.max(...zs) - height) / 2;
  // Derived, read-only frame for exact plan intersections in local feet.
  // This is sheet metadata only; source pole coordinates are never rewritten.
  const planFrame = { minX, minZ, width, height, pad: 0.08 };
  const norm = (v: number, min: number, size: number) => 0.08 + ((v - min) / size) * 0.84;
  const structures: Structure[] = ordered.map(({ p, x, z }) => ({
    id: p.id,
    ...(combined && components.find(c => c.poleIds.includes(p.id)) ? { profileRouteId: components.find(c => c.poleIds.includes(p.id))?.id ?? p.id } : {}),
    description: p.label?.trim() || p.id,
    station: profileIssue ? Number.NaN : stationById.get(p.id) ?? Number.NaN,
    ht: Number.isFinite(p.height_ft)
      ? aboveGroundHeight({ height_ft: p.height_ft as number, groundEmbed_ft: Number.isFinite(p.groundEmbed_ft) ? (p.groundEmbed_ft as number) : 0 })
      : Number.NaN,
    ...(Number.isFinite(p.height_ft) ? { totalLength: p.height_ft as number } : {}),
    embed: embedDepth({ groundEmbed_ft: Number.isFinite(p.groundEmbed_ft) ? (p.groundEmbed_ft as number) : 0 }),
    elevation: Number.isFinite(p.groundElevation_ft) ? p.groundElevation_ft as number : Number.NaN,
    px: norm(x, minX, width),
    py: norm(z, minZ, height),
  }));

  const alignmentByPole = new Map(structures.map((s) => [s.id, s]));
  const poleById = new Map(poles.map((p) => [p.id, p]));
  const alignments: Alignment[] = [];
  for (const s of design?.spans ?? []) {
    const from = alignmentByPole.get(s.fromPoleId), to = alignmentByPole.get(s.toPoleId);
    const fromPole = poleById.get(s.fromPoleId), toPole = poleById.get(s.toPoleId);
    if (!from || !to || !fromPole || !toPole || from.id === to.id) continue;
    const fromEp = resolveEndpoint(fromPole, s.fromRef);
    const toEp = resolveEndpoint(toPole, s.toRef);
    const kv = endpointVoltage(fromPole, s.fromRef) ?? endpointVoltage(toPole, s.toRef);
    const labelText = s.label?.trim() || [s.conductorType, s.size].filter(Boolean).join(" ") || undefined;
    alignments.push({
      id: s.id,
      ...(s.fromRef ? { fromRef: s.fromRef } : {}),
      ...(s.toRef ? { toRef: s.toRef } : {}),
      fromId: from.id,
      toId: to.id,
      color: s.conductorType === "transmission" || (kv != null && kv >= 69)
        ? "var(--sheet-transmission)" : s.conductorType && ["primary", "secondary", "neutral"].includes(s.conductorType)
          ? "var(--sheet-distribution)" : s.color || "var(--sheet-conductor)",
      ...(fromEp != null ? { fromHeight_ft: fromEp.height_ft } : {}),
      ...(toEp != null ? { toHeight_ft: toEp.height_ft } : {}),
      ...(fromEp?.offsetX_ft !== undefined ? { fromOffsetX_ft: fromEp.offsetX_ft } : {}),
      ...(fromEp?.offsetZ_ft !== undefined ? { fromOffsetZ_ft: fromEp.offsetZ_ft } : {}),
      ...(toEp?.offsetX_ft !== undefined ? { toOffsetX_ft: toEp.offsetX_ft } : {}),
      ...(toEp?.offsetZ_ft !== undefined ? { toOffsetZ_ft: toEp.offsetZ_ft } : {}),
      ...(Number.isFinite(s.sag_ft) ? { sag_ft: s.sag_ft as number } : {}),
      ...(s.conductorType ? { conductorType: s.conductorType } : {}),
      ...(kv != null ? { voltage_kV: kv } : {}),
      ...(s.size ? { size: s.size } : {}),
      ...(s.phase ? { phase: s.phase } : {}),
      ...(s.sagBasis ? { sagBasis: s.sagBasis } : {}),
      ...(labelText ? { label: labelText } : {}),
    });
  }

  const features = design?.planFeatures ?? [];
  const roads: Road[] = features
    .filter((f) => f.kind === "road" && f.points?.length >= 2)
    .map((f) => ({
      id: f.id,
      name: f.label?.trim() || f.id,
      pts: f.points.map((p) => [norm(p.x, minX, width), norm(p.z, minZ, height)] as [number, number]),
      width: 0.03,
    }));
  const buildings: Building[] = features
    .filter((f) => f.kind === "building" && f.points?.length >= 3)
    .map((f) => ({
      id: f.id,
      name: f.label?.trim() || f.id,
      pts: f.points.map((p) => [norm(p.x, minX, width), norm(p.z, minZ, height)] as [number, number]),
    }));

  const range = (values: number[]) => {
    const finite = values.filter(Number.isFinite);
    return finite.length ? Math.max(...finite) - Math.min(...finite) : 0;
  };
  const stationRange = range(structures.map(s => s.station));
  const elevationRange = range(structures.map(s => s.elevation));
  return {
    ...(combined ? { profileStationing: aligned ? "recorded" as const : "independent" as const,
      profileRoutes: components.map(c => ({ id: c.id, label: c.label })) } : {}),
    structures,
    profileIssue,
    alignments,
    roads,
    buildings,
    planFrame,
    hScale_ft: niceStep(Math.max(stationRange, 1) / 5, 1),
    vScale_ft: niceStep(Math.max(elevationRange, 1) / 5, 1),
    geo: origin ? {
      originLat: origin.lat,
      originLng: origin.lng,
      anchorX: withGps[0]?.layoutX_ft ?? 0,
      anchorZ: withGps[0]?.layoutZ_ft ?? 0,
      minX,
      minZ,
      width,
      height,
      pad: 0.08,
    } : undefined,
    title: {
      project: projectName?.trim() || "",
      road: roads.map((r) => r.name).join(" / "),
      drawing: "PLAN AND PROFILE",
      date: new Date().toISOString().slice(0, 10),
      sheet: "1 OF 1",
      status: "GENERATED FROM CURRENT PROJECT DATA",
      jobDescription: "",
      generalNotes: [],
    },
  };
}
