import "@/lib/three-devtag-patch";
import { createFileRoute } from "@tanstack/react-router";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useHistory } from "@/lib/design-history";
import { useDesignPersistence } from "@/lib/design-persistence";
import { showFloatingPanel } from "@/components/FloatingPanel";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, Grid, Sky, Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import {
  Zap, Ruler, Trash2, Download, Save, RotateCcw, Cable, Radio, Layers,
  Anchor, ShieldAlert, MapPin, Plus, Building2, TreePine, Lightbulb,
  Circle, CircleDot, Cpu, Flame, Waypoints, Tag, Wrench, CheckCircle2, HelpCircle,
  AlertTriangle, XCircle, Sparkles, Boxes, Square, Camera, Upload, Link2,
  ChevronLeft, ChevronRight, Palette, RefreshCw, Mountain, Table2, Undo2, Redo2, Loader2,
  FolderOpen, HardDrive, CloudUpload, ArrowLeftRight, Copy, CopyPlus, ClipboardPaste, Move, Globe,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type {
  Attachment, AttachmentKind, ConductorClass, MountSide, PoleState, PoleType, Span,
} from "@/components/pole-designer/types";
import { aboveGroundHeight, applyPolePropertyPatch, normalizePoleHeading, renamePole } from "@/components/pole-designer/types";
import { useCadAppearance } from "@/components/pole-designer/useCadAppearance";
import { CadAppearancePanel } from "@/components/pole-designer/CadAppearancePanel";
import { PoleSelectionBox, PoleCompass } from "@/components/pole-designer/PoleSelectionOverlay";
import { WoodPoleMaterial, WoodPolePlaque } from "@/components/pole-designer/WoodPoleFinish";
import { SceneLabel } from "@/components/pole-designer/SceneLabel";
import { poleLabelTopOffsetFt } from "@/lib/label-scale";
import { SpoolSymbol } from "@/components/pole-designer/SpoolSymbol";
import { EquipmentModel, TransformerDetails, StreetLightDetails } from "@/components/pole-designer/EquipmentModels";
import { EquipmentSymbol, FuseSymbol, ArresterSymbol, RegulatorSymbol, PoleTagSymbol } from "@/components/pole-designer/EquipmentSymbols";
import { PartPicker } from "@/components/pole-designer/PartPicker";
import { ManufacturerInsulator } from "@/components/pole-designer/ManufacturerInsulator";
import {
  analyze, summarize, analyzeConcurrent, defaultSettingDepth_ft, poleClassStrength,
  NESC_CONSTRUCTION_GRADES, SOIL_CLASSIFICATIONS, POLE_CLASS_STRENGTH,
  type Finding, type NescInput, type ConstructionGrade, type SoilClass, type ConcurrentRow,
} from "@/components/pole-designer/nesc";
import { toFiniteNumber } from "@/lib/nesc/evaluation";

import {
  evaluateCriLoadCases, CRI_METADATA, CRI_TENSION_LIMITS,
  type CriLoadCaseResult,
} from "@/components/pole-designer/nesc-criteria";
import { LoadCasePanel } from "@/components/pole-designer/LoadCasePanel";
import type { LoadCaseId, LoadCaseReport, LoadCaseSpec } from "@/lib/nesc/load-cases";
import {
  applySpanSagFromLoadCase,
  buildEnableAutoSagPatch,
  buildManualSagOverridePatch,
  computeSpanAutoSag,
  normalizeCaseId,
  recalculateAutoSpans,
} from "@/lib/nesc/span-sag";
import { useActiveCriteria } from "@/lib/custom-criteria";
import { GoogleMapPanel } from "@/components/pole-designer/GoogleMapPanel";
import { View2D } from "@/components/pole-designer/View2D";
import { PlanEditor2D, type PlanFeature } from "@/components/pole-designer/PlanEditor2D";
import { AttributeTable } from "@/components/pole-designer/AttributeTable";
import { EngineeringAttributesPanel } from "@/components/pole-designer/EngineeringAttributesPanel";
import { PoleDesignPanel } from "@/components/pole-designer/PoleDesignPanel";
import { CableInstallPanel } from "@/components/pole-designer/CableInstallPanel";
import { CalibrationStickPanel } from "@/components/pole-designer/CalibrationStickPanel";
import { validateCalibrationStick, type CalibrationStickConfig } from "@/lib/pole-design/calibration-stick";
import { getSelectedHangingCable, selectHangingCable, useSelectedHangingCable } from "@/components/pole-designer/hanging-selection";
import { ESCAPE_PRIORITY, useEscapeHandler } from "@/lib/escape-command";
import { resolveHangingMount, hangingCablePoints, type HangingCable } from "@/lib/pole-design/hanging-cable";
import { LineAnalysisPanel } from '@/components/pole-designer/LineAnalysisPanel';
import { ExportAnalysisPanel } from '@/components/pole-designer/ExportAnalysisPanel';
import { PoleAssetsSection } from "@/components/pole-designer/PoleAssetsSection";
import { AssetTransferDialog, type TransferTarget } from "@/components/pole-designer/AssetTransferDialog";
import { clonePolesBundle, createUniqueId, transferAttachments, validateAssetIntegrity } from "@/lib/pole-assembly/asset-operations";
import { copyEquipmentToClipboard, copyPolesToClipboard, readClipboard } from "@/lib/pole-assembly/asset-clipboard";
import type { AuditSession } from '@/lib/plscadd/export-audit';
import { StructureCapture } from '@/components/pole-designer/StructureCapture';
import { equipmentBottomFt } from "@/lib/plscadd/panel-attributes";
import { loadCatalog, mergeCatalog } from "@/lib/plscadd/library-catalog";
import { exportAttribution } from "@/lib/plscadd/workbook";
import { PhotoUploadModal, type PhotoUploadResult } from "@/components/pole-designer/PhotoUploadModal";
import { ImportDialog } from "@/components/pole-designer/ImportDialog";
import { CatalogManager } from "@/components/ocalc/CatalogManager";
import { CatalogMatchingDialog } from "@/components/catalogs/CatalogMatchingDialog";

import { NetworkImportWizard, type NetworkImportCommit } from "@/components/pole-designer/NetworkImportWizard";
import { attachmentsForDrawingInsulators } from "@/lib/network/insulators";

import { buildNetworkCsv, buildNetworkDxf, buildRouteCsv, downloadBlob } from "@/lib/network/export";
import type { NetworkModel } from "@/lib/network/routes";
import { ImageKmzDialog } from "@/components/pole-designer/ImageKmzDialog";
import {
  buildLocalProjectFile, downloadProjectFile, isAbortError, LOCAL_FILE_EXT,
  LocalProjectFileError, parseLocalProjectFile, pickOpenFile, pickSaveHandle,
  supportsLocalFilePicker, writeToHandle, type FileSystemFileHandleLike,
  PENDING_PROJECT_KEY,
} from "@/lib/local-project-file";
import { TransmissionPoleDialog } from "@/components/pole-designer/TransmissionPoleDialog";

import { buildPplxEnvelope, type ImportResult, type PplxPayload } from "@/lib/importers";
import { diffPplxRoundTrip } from "@/lib/importers/pplx-validate";
import { hasKmzNetwork, reconstructNetworkFromKml } from "@/lib/importers/kmz-network";
import { classifyKmlAssets } from "@/lib/importers/kml-assets";
import type { EngineeringFeature } from "@/lib/importers/types";

import { PLS_ASSET_TYPES, type PlsAssetType, type PlsCaddModel } from "@/lib/importers/plscadd";
import { PlsCaddPanel } from "@/components/pole-designer/PlsCaddPanel";
import { PlsScene3DLayer, usePlsScene3D } from "@/components/pole-designer/PlsScene3DLayer";
import { PointCloudLayer } from "@/components/pole-designer/PointCloudLayer";
import { PoleContextMenu } from "@/components/pole-designer/PoleContextMenu";
import { StreetViewPanel } from "@/components/pole-designer/StreetViewPanel";
import { lidarPlacement, type LidarPlacement } from "@/lib/pointcloud/lidar-place";
import { getPointCloudState } from "@/lib/pointcloud/store";
import { buildPlacementExtra, withPlacementExtra } from "@/lib/streetview-placement";
import { effectiveOrigin as pcOrigin, unitToFt as pcUnitToFt, usePointCloud } from "@/lib/pointcloud/store";
import { liveBase, liveBaseY } from "@/lib/pointcloud/snap";
import { useTerrainAlignment } from "@/lib/pointcloud/use-terrain-alignment";
import { recalculateTerrain } from "@/lib/pointcloud/store";
import { designGroundGeometry } from "@/lib/design-ground";
import { getPoleSel, selectDetectedPole, usePoleViz } from "@/lib/pointcloud/pole-viz";
import { CameraRig, CameraToolbar, cameraCommand } from "@/components/pole-designer/CameraRig";
import { LidarDownloadsPanel } from "@/components/pole-designer/LidarDownloadsPanel";
import { PointCloudPanel, usePointCloudAnalysis } from "@/components/pole-designer/PointCloudPanel";
import type { SpanClearance } from "@/lib/pointcloud/clearance";
import type { ClearanceSurface } from "@/components/pole-designer/nesc";
import type { PlsScene3D } from "@/lib/importers/plscadd/scene3d";
import { exportPplxProject, type OcalcLink } from "@/lib/ocalc";

import { exportNescPdf as buildNescPdf } from "@/lib/pdf/nesc-report";
import { fetchElevation } from "@/lib/elevation.functions";
import { attachmentHeight, poleSurfaceRadius, rotatePoleOffset } from "@/lib/pole-assembly/pole-frame";
import { equipmentSupport, equipmentEnvelope } from "@/components/pole-designer/equipment-geometry";
import { localAnchor, resolveEndpointLocal, effectiveAttachments } from "@/lib/exporters/scene-geometry";
import { computePoleGeometry, validatePoleCoordinates, syncPoleLayoutFromGps } from "@/lib/coordinates";
import { CRS_OPTIONS, formatCrsCoord, loadUserCrs, saveUserCrs } from "@/lib/coordinate-systems";
import { CoordinateSystemDialog } from "@/components/crs/CoordinateSystemDialog";
import { loadProjectCrsConfig, saveProjectCrsConfig, type ProjectCrsConfig } from "@/lib/crs/persistence";
import { getBuiltInRecord } from "@/lib/crs/built-in-catalog";
import { CONDUCTOR_LIBRARY, CONDUCTOR_IDS, conductorColor, getConductorSpec } from "@/lib/conductors";
import { loadCustomCables, resolveCustomCable } from "@/lib/custom-cables";
import { loadCustomPoles, findPoleEntry, poleRadiiFromEntry } from "@/lib/custom-poles";
import type { PdfExtractionResult } from "@/lib/pdf-extract.functions";
import { PanelShell } from "@/components/PanelShell";
import { AutoFixWizard } from "@/components/pole-designer/AutoFixWizard";
import { swapSpans } from "@/components/pole-designer/crossings";
import { autoUntangleCircuit, geometricCrossings, swipeOutSpans } from "@/components/pole-designer/conductor-swipe";
import { alignedAttachments, crossarmAlignment } from "@/lib/pole-assembly/span-alignment";
import { PlanProfileView } from "@/components/plan-profile/PlanProfileView";
import { UnifiedNavigation } from "@/components/pole-designer/UnifiedNavigation";
import { DESIGN_MOUSE_BUTTONS, DESIGN_TOUCHES } from "@/lib/design-navigation";
import { useProject } from "@/lib/projects";
import { SaveAsCloudDialog } from "@/components/SaveAsCloudDialog";
import { ClearanceTool } from "@/components/pole-designer/ClearanceTool";
import { BoltPickerModal } from "@/components/pole-designer/BoltPickerModal";
import { PdfPreviewModal } from "@/components/pole-designer/PdfPreviewModal";
import { ExportPanel } from "@/components/pole-designer/ExportPanel";
import { exportSpidaProject } from "@/lib/spida/spida-export";
import { CadWorkspace } from "@/components/pole-designer/CadWorkspace";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu";

import {
  INSULATOR_TYPE_IDS, ASSEMBLY_UNITS, propsForType, propsForUnit, resolveGeometry,
  findAssemblyUnit, findInsulatorSpec, isDistributionDeadEnd,
} from "@/components/pole-designer/insulators";
import {
  listDistributionFamilies, resolveProfile, defaultProfile, saveUnitProfile,
  clearUnitProfile, learnProfileFromExtraction, generateUnitPoles,
  type UnitPlacementProfile,
} from "@/lib/unit-placement";
import { extractFromPdf } from "@/lib/pdf-extract.functions";
import {
  extractPoleAssembliesFromPdf, extractPoleAssemblyFromImage,
  type AssemblyExtraction,
} from "@/lib/pole-assembly/extract.functions";
import { ExtractionReviewDialog } from "@/components/pole-designer/ExtractionReviewDialog";
import {
  DEAD_END_LAYOUTS, PHASE_CONFIGS, emptyAssembly,
  type DeadEndLayout, type PhaseConfig, type PoleAssemblyConfig,
} from "@/lib/pole-assembly/model";
import { buildFraming } from "@/lib/pole-assembly/framing";
import { assemblyToPoleState } from "@/lib/pole-assembly/to-pole-state";
import {
  crossarmHasExplicitInsulators,
  crossarmSlotCount as armSlotCount,
  crossarmSlotOffsetFt as slotOffsetFt,
  canDragInsulator,
  followsCrossarmRotation as followsArmRotation,
  insulatorTieOffsetFt,
  isInsulatorDimensionTextVisible,
  isInsulatorPositionLocked,
  mountSideVector as sideVector,
  poleRadiusAtHeight as poleRadiusAt,
  resolveCrossarmFrame,
  resolveEquipmentFrame,
  resolveInsulatorMount,
} from "@/lib/pole-assembly/mount-geometry";
import { ANCHOR_TYPES, ANCHOR_ROD_SIZES, guyWireSizes, guySize, optionsWithSelected, applyGuyPatch } from "@/lib/pole-assembly/guy-anchor";
import { GuyModel } from "@/components/pole-designer/GuyModel";
import {
  BOLT_COLORS,

  BOLT_LABELS,
  BOLT_DEFAULT_PHASE,
  boltClassForConductor,
  getBoltClass,
  validateBoltForConductor,
  type BoltClass,
} from "@/components/pole-designer/bolts";

export const Route = createFileRoute("/_app/pole-designer")({
  head: () => ({ meta: [
    { title: "Pole Designer — POLE X PRO" },
    { name: "description", content: "Design pole assemblies with individually mounted insulators, manufacturer specifications and sagged conductors." },
    { property: "og:title", content: "Pole Designer — POLE X PRO" },
    { property: "og:description", content: "Design pole assemblies with manufacturer-referenced insulators and conductors." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: PoleDesigner,
});

// ---------- Domain data ----------
const POLE_TYPES: { id: PoleType; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "wood", label: "Wood", Icon: TreePine },
  { id: "concrete", label: "Concrete", Icon: Building2 },
  { id: "steel", label: "Steel", Icon: Boxes },
  { id: "iron", label: "Iron", Icon: Square },
];
// Library heights (ft): 30..135 in 5-ft increments per spec, plus common short/tall sizes
const POLE_HEIGHTS = [
  20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95,
  100, 105, 110, 115, 120, 125, 130, 135, 145, 155, 175, 200,
];
const POLE_CLASS_OPTIONS = ["Class H6","Class H5","Class H4","Class H3","Class H2","Class H1","Class 1","Class 2","Class 3","Class 4","Class 5","Class 6","Class 7","Class 8","Class 9","Class 10"];
const POLE_CLASSES = ["Class 1","Class 2","Class 3","Class 4","Class 5","Class 6","Class 7","Class 8","Class 9","Class 10"];
const WOOD_SPECIES = [
  { code: "DF", name: "Douglas Fir" }, { code: "EC", name: "Eastern Cedar" },
  { code: "JP", name: "Jack Pine" }, { code: "LP", name: "Lodgepole Pine" },
  { code: "NP", name: "Norway Pine" }, { code: "SP", name: "Southern Pine" },
  { code: "WC", name: "Western Red Cedar" }, { code: "WL", name: "Western Larch" },
  { code: "WP", name: "Western White Pine" },
];

// Standard crossarm sizes: 4 ft through 14 ft in 0.5 ft increments.
const CROSSARM_SIZES = Array.from({ length: 21 }, (_, i) => (40 + i * 5) / 10);
const CROSSARM_TYPES = ["Tangent", "Dead-End"] as const;
const INSULATOR_TYPES = INSULATOR_TYPE_IDS;
const CONDUCTOR_SIZES = CONDUCTOR_IDS;
const CONDUCTOR_CLASSES: ConductorClass[] = ["primary", "secondary", "neutral", "communication", "transmission"];
const CONDUCTOR_VOLTAGE: Record<ConductorClass, number> = {
  primary: 12.47, secondary: 0.24, neutral: 0, communication: 0, transmission: 69,
};
const TRANSFORMER_KVA = [10, 15, 25, 37.5, 50, 75, 100, 167, 250, 500];
const MOUNT_SIDES: MountSide[] = ["front", "back", "left", "right"];

const LOAD_CASES = ["normal", "wind", "ice", "combined", "extreme"] as const;
const NESC_DISTRICTS = ["light", "medium", "heavy"] as const;
type NescDistrict = typeof NESC_DISTRICTS[number];

// NESC Rule 250B loading districts (CONUS approximation).
// Heavy: northern tier; Medium: mid-latitudes; Light: gulf/south.
// Alaska = Heavy, Hawaii/PR = Light. Editable by engineer if needed.
function detectNescDistrict(lat?: number, lng?: number): NescDistrict {
  if (lat == null || lng == null) return "medium";
  // Alaska
  if (lat >= 51 && lng <= -130) return "heavy";
  // Hawaii
  if (lat >= 18 && lat <= 23 && lng >= -161 && lng <= -154) return "light";
  // Puerto Rico / Caribbean
  if (lat >= 17 && lat <= 19 && lng >= -68 && lng <= -65) return "light";
  // CONUS bands (approx per NESC Fig 250-1)
  if (lat >= 37 && lng >= -104) return "heavy";           // upper midwest / northeast
  if (lat >= 37) return "medium";                          // pacific/mountain north
  if (lat >= 30 && lng >= -95) return "medium";            // southeast mid band
  return "light";                                           // gulf/south/southwest
}
function loadCaseForDistrict(d: NescDistrict): typeof LOAD_CASES[number] {
  return d === "heavy" ? "ice" : d === "medium" ? "wind" : "normal";
}

// Pole geometry
function poleTopRadius(type: PoleType) { return type === "steel" ? 0.32 : 0.35; }
function poleBottomRadius(type: PoleType) { return type === "concrete" ? 0.72 : type === "steel" ? 0.45 : 0.6; }

const SNAP = 0.5;
const snap = (v: number, s = SNAP) => Math.round(v / s) * s;
const uid = () => Math.random().toString(36).slice(2, 10);

function luminance(hex: string): number {
  const m = hex.replace("#", "");
  const s = m.length === 3 ? m.split("").map((c) => c + c).join("") : m;
  if (s.length !== 6) return 0.5;
  const r = parseInt(s.slice(0, 2), 16) / 255;
  const g = parseInt(s.slice(2, 4), 16) / 255;
  const b = parseInt(s.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// ---------- Attachment defaults ----------
const DEFAULTS: Record<AttachmentKind, () => Omit<Attachment, "id">> = {
  crossarm: () => ({
    kind: "crossarm", name: "8 ft Tangent Crossarm", heightFromTop: 1.5,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size_ft: 8, thickness_in: 4.75, material: "Wood", mountSide: "front" as MountSide, insulatorQty: 0, armSlots: 3, followRotation: 1, phaseSpacing_in: 30, armType: "Tangent" as string },
  }),
  insulator: () => ({
    kind: "insulator", name: "Pin Insulator", heightFromTop: 0,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { ...propsForType("Pin Insulator"), crossarmId: "", slot: 0, mountSide: "front" as MountSide, phase: "A", showDimensionText: 1, lockPosition: 1 },
  }),
  conductor: () => ({
    kind: "conductor", name: "336 ACSR Primary", heightFromTop: 0,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: {
      class: "primary" as ConductorClass, size: "336 ACSR", phase: "A",
      sag_ft: 1.5, tension_lb: 2000, span_ft: 180, color: conductorColor("336 ACSR"),
      fromRef: "", toRef: "", distanceBelowTop_ft: 3, voltage_kV: CONDUCTOR_VOLTAGE.primary,
      approxHeight: 5,
    },
  }),
  transformer: () => ({
    kind: "transformer", name: "25 kVA Transformer", heightFromTop: 8,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { kva: 25, primaryVoltage_V: 7200, secondaryVoltage_V: 240, weight_lb: 380, bushings: 2, mountSide: "front" as MountSide },
  }),
  guy: () => ({
    kind: "guy", name: "Guy Assembly", heightFromTop: 2,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: {
      leadLength_ft: 20, angle_deg: 45, direction_deg: 0,
      anchorType: "Expanding", anchorRodSize: "3/4\" x 8'", guyWireSize: "3/8\" EHS",
      tension_lb: 3000, offset_ft: 0,
    },
  }),
  arrester: () => ({
    kind: "arrester", name: "Lightning Arrester", heightFromTop: 3,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { voltage_kV: 10, mountSide: "front" as MountSide },
  }),
  fuse: () => ({
    kind: "fuse", name: "Fuse Cutout", heightFromTop: 3,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { rating_A: 100, voltage_kV: 15, mountSide: "front" as MountSide },
  }),
  regulator: () => ({
    kind: "regulator", name: "Voltage Regulator", heightFromTop: 10,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { kva: 100, voltage_kV: 7.2, mountSide: "front" as MountSide },
  }),
  streetlight: () => ({
    kind: "streetlight", name: "Street Light", heightFromTop: 4,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { wattage_W: 150, armLength_ft: 6, mountSide: "front" as MountSide },
  }),
  groundwire: () => ({
    kind: "groundwire", name: "Ground Wire", heightFromTop: 0,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size: "#6 Copper", mountSide: "back" as MountSide },
  }),
  riser: () => ({
    kind: "riser", name: "Cable Riser", heightFromTop: 6,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size: "4\" PVC", mountSide: "back" as MountSide },
  }),
  poletag: () => ({
    kind: "poletag", name: "Pole Tag", heightFromTop: 8,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { text: "POLE-001", mountSide: "front" as MountSide },
  }),
  bolt: () => ({
    kind: "bolt", name: "Through Bolt", heightFromTop: 5,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size: "5/8\" x 10\"", mountSide: "front" as MountSide },
  }),
  ringbolt: () => ({
    kind: "ringbolt", name: "Ring Bolt", heightFromTop: 5,
    rotation_deg: 0, tilt_deg: 0, mountingAngle_deg: 0,
    props: { size: "5/8\" Eye Bolt", mountSide: "front" as MountSide, phase: "N" },
  }),
};

// ---------- Anchor positions ----------
// Slots available on a crossarm. Assembly-driven arms carry `armSlots` and set
// `insulatorQty` to 0 because their insulators are explicit attachments;
// legacy arms keep drawing their own three insulators.
function armDrawsOwnInsulators(a: Attachment): boolean {
  return a.props.armSlots === undefined && Number(a.props.insulatorQty ?? 0) > 0;
}

/** Default (slot-driven) horizontal offset of a slot from the pole centerline. */
/** Manual horizontal distance (ft) from the pole midpoint, when the user set one. */
function insulatorOffsetOverrideFt(a: Attachment): number | null {
  const raw = a.props.offsetX_ft;
  if (raw === undefined || raw === "" || raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Effective horizontal distance of a crossarm insulator from the pole midpoint. */
function insulatorOffsetFt(a: Attachment, all: Attachment[]): number | null {
  if (a.kind !== "insulator" || String(a.props.mount || "") !== "crossarm") return null;
  const parent = all.find((p) => p.id === String(a.props.crossarmId) && p.kind === "crossarm");
  if (!parent) return null;
  const ov = insulatorOffsetOverrideFt(a);
  if (ov !== null) return ov;
  return slotOffsetFt(parent, Math.max(0, Math.min(armSlotCount(parent) - 1, Number(a.props.slot) || 0)));
}

/**
 * "Follow Crossarm Rotation" — ON by default. The insulator's own setting wins;
 * otherwise the parent arm's group setting applies. When OFF the insulator keeps
 * its own position/orientation while the arm rotates independently.
 */
/**
 * Axis (unit vector, world XZ) an insulator slides along on its crossarm.
 * Used for the drag interaction and for slot placement.
 */
function armAxisVector(arm: Attachment, applyYaw = true): THREE.Vector3 {
  if (applyYaw) return resolveCrossarmFrame(arm, 1, "wood").axis;
  const dir = sideVector((arm.props.mountSide as MountSide) ?? "front");
  return new THREE.Vector3(-dir.z, 0, dir.x).normalize();
}

function anchorPosition(
  a: Attachment, above: number, type: PoleType, all: Attachment[],
  slot?: number, offsetOverrideFt?: number, applyArmYaw = true, mountOnly = false,
): THREE.Vector3 {
  return localAnchor(a, above, type, all, slot, offsetOverrideFt, mountOnly);
}

type Endpoint = { id: string; label: string; phase: string };
const SLOT_PHASES = ["A", "B", "C", "N", "A", "B"];
function listEndpoints(all: Attachment[]): Endpoint[] {
  const out: Endpoint[] = [];
  for (const a of all) {
    if (a.kind === "insulator") {
      const phase = String(a.props.phase || "A");
      out.push({ id: `ins:${a.id}`, label: `${a.name} · Φ${phase} @ ${a.heightFromTop}ft`, phase });
    }
    if (a.kind === "crossarm") {
      // Assembly arms expose their insulators individually — no phantom slots.
      if (!armDrawsOwnInsulators(a) || crossarmHasExplicitInsulators(a, all)) continue;
      const qty = armSlotCount(a);
      for (let i = 0; i < qty; i++) {
        const phase = SLOT_PHASES[i] || "A";
        out.push({ id: `arm:${a.id}:${i}`, label: `${a.name} · slot ${i + 1} (Φ${phase})`, phase });
      }
    }
    if (a.kind === "transformer") out.push({ id: `xfmr:${a.id}`, label: `${a.name} bushing`, phase: "A" });
    if (a.kind === "ringbolt" || a.kind === "bolt") {
      const bc = getBoltClass(a);
      const phase = String(a.props.phase || (bc ? BOLT_DEFAULT_PHASE[bc] : "N"));
      const prefix = a.kind === "bolt" ? "bolt" : "ring";
      const bcLabel = bc ? ` · ${BOLT_LABELS[bc]}` : "";
      out.push({ id: `${prefix}:${a.id}`, label: `${a.name}${bcLabel} · Φ${phase} @ ${a.heightFromTop}ft`, phase });
    }
  }
  return out;
}
function resolveEndpoint(ref: string, all: Attachment[], above: number, type: PoleType): THREE.Vector3 | null {
  return resolveEndpointLocal(ref, all, above, type);
}

function PoleTableField({ pole, onApply }: { pole: PoleState; onApply: (patch: Partial<PoleState>) => void }) {
  const [n, setN] = useState(0);
  useEffect(() => { setN(loadCustomPoles().length); }, []);
  if (!n) return null;
  const e = findPoleEntry(pole.species, pole.poleClass, pole.height_ft);
  return (
    <div className="col-span-2 rounded-md border border-border p-2 text-[11px]">
      <div className="font-medium mb-1">Loaded pole table</div>
      {!e ? <div className="text-muted-foreground">No row for {pole.species} {pole.poleClass} {pole.height_ft} ft in your table. Datasheet required.</div> : (
        <>
          <div>Top circumference: {e.topCircumference_in ?? "Not provided"} in · 6 ft from butt: {e.circumference6ftFromButt_in ?? "Not provided"} in</div>
          <div className="text-muted-foreground">{e.source}</div>
          <button className="mt-1 h-7 px-2 rounded border border-border"
            onClick={() => onApply({ topCircumference_in: e.topCircumference_in ?? undefined, circumference6ftFromButt_in: e.circumference6ftFromButt_in ?? undefined, poleTableSource: e.source })}>
            Apply to pole
          </button>
          {pole.poleTableSource && <span className="ml-2 text-muted-foreground">Applied</span>}
        </>
      )}
    </div>
  );
}

// ---------- 3D meshes ----------
function PoleMesh({ pole, showModel = true, showMarker = true, provisional = false, color, active = false, topClearanceFt = 0 }: { pole: PoleState; showModel?: boolean; showMarker?: boolean; provisional?: boolean; color?: string; active?: boolean; topClearanceFt?: number }) {
  const total = pole.height_ft;
  const above = aboveGroundHeight(pole);
  const fileRadii = pole.type === "wood" && pole.topCircumference_in
    ? poleRadiiFromEntry({ id: "", species: null, poleClass: pole.poleClass, length_ft: total, topCircumference_in: pole.topCircumference_in, circumference6ftFromButt_in: pole.circumference6ftFromButt_in ?? null, source: "" }, total)
    : null;
  const top = fileRadii?.top ?? poleTopRadius(pole.type);
  const bot = fileRadii?.bottom ?? poleBottomRadius(pole.type);
  const mat = pole.type === "wood"
    ? { color: "#8b5a2b", roughness: 0.92, metalness: 0.03 }
    : pole.type === "concrete"
    ? { color: "#cbd5e1", roughness: 0.75, metalness: 0.05 }
    : pole.type === "iron"
    ? { color: "#5b6470", roughness: 0.45, metalness: 0.85 }
    : { color: "#94a3b8", roughness: 0.35, metalness: 0.75 };
  return (
    <group position={[0, above - total / 2, 0]}>
      <group visible={showModel}>
        <mesh castShadow receiveShadow>
          <cylinderGeometry args={[top, bot, total, 32]} />
          {pole.type === "wood" ? <WoodPoleMaterial color={color} /> : <meshStandardMaterial {...mat} color={color || mat.color} />}
        </mesh>
        <mesh position={[0, total / 2, 0]}>
          <cylinderGeometry args={[top * 1.03, top * 1.03, 0.1, 32]} />
          {pole.type === "wood" ? <WoodPoleMaterial end color={color} /> : <meshStandardMaterial color="#3f2917" roughness={0.9} />}
        </mesh>
        {pole.type === "wood" && above > 5.6 && <WoodPolePlaque poleClass={pole.poleClass} heightFt={total} y={5.5 - above + total / 2} radius={bot + (top - bot) * ((total - above + 5.5) / total)} />}
      </group>
      {/* Label above pole — dynamically scaled with strict min/max bounds */}
      {showMarker && (
        <SceneLabel
          position={[0, total / 2 + poleLabelTopOffsetFt(above, topClearanceFt), 0]}
          kind={pole.type === "steel" || pole.type === "iron" ? "tower" : "pole"}
          objectSizeFt={above}
          anchor="above"
          active={active}
        >
          {pole.label}{provisional ? " · base on LiDAR ground (not snapped)" : ""}
        </SceneLabel>
      )}
    </group>
  );
}

// Realistic material palette used by the distribution hardware meshes.
// Wood arms read as natural creosote-treated timber, hardware as galvanised
// steel, insulator bodies as porcelain / polymer from the catalog colour.
const WOOD_MAT = { color: "#8a5a2b", roughness: 0.95, metalness: 0.02 };
const STEEL_MAT = { color: "#9aa3ad", roughness: 0.35, metalness: 0.9 };
const DARK_STEEL_MAT = { color: "#4b5563", roughness: 0.4, metalness: 0.95 };
const FIBERGLASS_MAT = { color: "#b6bcc4", roughness: 0.55, metalness: 0.15 };

function armMaterial(material: string) {
  const m = material.toLowerCase();
  if (m.includes("steel") || m.includes("metal")) return STEEL_MAT;
  if (m.includes("fiber") || m.includes("glass") || m.includes("composite")) return FIBERGLASS_MAT;
  return WOOD_MAT; // wood is the real-world default for distribution arms
}

/** Tie point (conductor attach) height above the arm top for a legacy pin. */
const LEGACY_TIE_H = 0.45;

function CrossarmMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  const above = aboveGroundHeight(pole);
  const frame = resolveCrossarmFrame(a, above, pole.type, pole);
  const mat = armMaterial(String(a.props.material ?? "Wood"));
  return (
    <group position={[frame.center.x, frame.center.y, frame.center.z]} quaternion={frame.quaternion}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[frame.length, frame.width, frame.thickness]} />
        <meshStandardMaterial {...mat} />
      </mesh>
      {/* Galvanised end caps / gain plates */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (frame.length / 2 - 0.03), 0, 0]}>
          <boxGeometry args={[0.06, frame.width * 1.02, frame.thickness * 1.02]} />
          <meshStandardMaterial {...STEEL_MAT} />
        </mesh>
      ))}
      {/* Through-bolt / U-bolt bracket at the pole face */}
      <mesh position={[0, 0, -frame.thickness / 2 - 0.02]}>
        <boxGeometry args={[0.4, frame.width * 1.1, 0.04]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.028, 0.028, frame.thickness + 0.08, 10]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0, frame.thickness / 2 + 0.025]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.05, 0.05, 0.03, 6]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
    </group>
  );
}

/** Flush through-bolt seated inside the crossarm mounting hole, or compact collar on pole mounts. */
function MountBolt({ mountMode = "crossarm", armDepthFt = 0.32, mountQuaternion, r = 0.026 }: {
  mountMode?: "crossarm" | "pole-side" | "pole-top";
  armDepthFt?: number;
  mountQuaternion?: THREE.Quaternion;
  r?: number;
}) {
  const q = mountQuaternion?.clone() ?? new THREE.Quaternion();
  if (mountMode !== "crossarm") {
    return (
      <group quaternion={q}>
        <mesh position={[0, 0.008, 0]}>
          <cylinderGeometry args={[r * 2.1, r * 2.3, 0.02, 12]} />
          <meshStandardMaterial {...STEEL_MAT} />
        </mesh>
        <mesh position={[0, 0.024, 0]}>
          <cylinderGeometry args={[r * 1.6, r * 1.6, 0.022, 6]} />
          <meshStandardMaterial {...DARK_STEEL_MAT} />
        </mesh>
      </group>
    );
  }
  const depth = Math.max(0.2, armDepthFt || 0.32);
  return (
    <group quaternion={q}>
      {/* shank seated vertically inside the crossarm mounting hole */}
      <mesh position={[0, -depth / 2, 0]} castShadow>
        <cylinderGeometry args={[r, r, depth + 0.04, 12]} />
        <meshStandardMaterial {...STEEL_MAT} />
      </mesh>
      {/* flush top washer and seating nut at the crossarm top face */}
      <mesh position={[0, 0.01, 0]}>
        <cylinderGeometry args={[r * 2.1, r * 2.1, 0.02, 12]} />
        <meshStandardMaterial {...STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0.028, 0]}>
        <cylinderGeometry args={[r * 1.7, r * 1.7, 0.024, 6]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      {/* flush bottom square washer and hex nut at the crossarm underside */}
      <mesh position={[0, -depth - 0.01, 0]}>
        <boxGeometry args={[0.11, 0.018, 0.11]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      <mesh position={[0, -depth - 0.028, 0]}>
        <cylinderGeometry args={[r * 1.7, r * 1.7, 0.024, 6]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
    </group>
  );
}

function InsulatorAt({ position, color, props, rotationDeg = 0, pivotDeg = 0, axis, frameQuaternion, mountMode = "crossarm", armDepthFt = 0.32, mountQuaternion }: {
  position: THREE.Vector3; color?: string; props?: Record<string, string | number>;
  rotationDeg?: number;
  /** Rotation about the mounting bolt: FRONT -> TOP -> BACK -> BOTTOM -> FRONT. */
  pivotDeg?: number;
  /** World-space crossarm axis the bolt runs along. */
  axis?: THREE.Vector3;
  frameQuaternion?: THREE.Quaternion;
  mountMode?: "crossarm" | "pole-side" | "pole-top";
  armDepthFt?: number;
  mountQuaternion?: THREE.Quaternion;
}) {
  // Geometry is catalog/unit/config driven when available, otherwise the
  // legacy shape. Orientation, flip and dead-end come straight from the
  // assembly config, so editing them re-renders the string immediately.
  // `position` is the CONDUCTOR TIE POINT. The unit is hung off a real
  // mounting BOLT at the crossarm face; every rotation happens about that
  // bolt, so the hardware and the body never separate.
  const g = resolveGeometry(props);
  const bodyH = Math.max(0.08, g.height_in / 12);
  const r = Math.max(0.05, g.diameter_in / 24);
  const body = color ?? g.color;
  const sheds = Math.max(0, Math.min(12, g.sheds));
  const flagged = (v: unknown) => v === 1 || v === "1" || v === true || v === "true";
  const horizontal = String(props?.orientation ?? "") === "horizontal";
  const flipped = flagged(props?.flipped);
  const deadEnd = flagged(props?.deadEnd);

  const tieOffset = insulatorTieOffsetFt(props ?? {});
  const boltAxis = (axis && axis.lengthSq() > 1e-6 ? axis.clone() : new THREE.Vector3(1, 0, 0)).normalize();
  const pivot = position;
  const pivotQ = frameQuaternion?.clone() ?? new THREE.Quaternion().setFromAxisAngle(
    boltAxis, THREE.MathUtils.degToRad(pivotDeg),
  );
  const yaw = THREE.MathUtils.degToRad(rotationDeg);

  // Additive manufacturer geometry: keep legacy transmission dead-end intact.
  if (props?.profileKind && String(props.type) !== "Dead-End Insulator") {
    return (
      <group position={[pivot.x, pivot.y, pivot.z]}>
        <MountBolt mountMode={mountMode} armDepthFt={armDepthFt} mountQuaternion={mountQuaternion} />
        <group quaternion={pivotQ} rotation={undefined}>
          <group rotation={[0, yaw, 0]}>
            <ManufacturerInsulator props={props} highlight={color} />
          </group>
        </group>
      </group>
    );
  }

  // Realistic body: tapered core with flared petticoat sheds, drawn centred
  // on the group origin so every orientation can reuse it.
  const shedMeshes = Array.from({ length: sheds }).map((_, i) => {
    const t = sheds === 1 ? 0.5 : i / (sheds - 1);
    const yy = bodyH * (0.42 - t * 0.84);
    const rr = r * (1 - t * 0.18);
    return (
      <mesh key={i} position={[0, yy, 0]} castShadow>
        <cylinderGeometry args={[rr * 0.62, rr, Math.max(0.02, bodyH / (sheds * 2.2)), 20]} />
        <meshStandardMaterial color={body} roughness={0.28} metalness={0.05} />
      </mesh>
    );
  });
  const core = (
    <>
      <mesh castShadow>
        <cylinderGeometry args={[r * 0.44, r * 0.6, bodyH, 20]} />
        <meshStandardMaterial color={body} roughness={0.24} metalness={0.05} />
      </mesh>
      {shedMeshes}
    </>
  );

  // ---- unit body, drawn relative to the conductor tie point (origin) ----
  let unit: React.ReactNode;

  if (isDistributionDeadEnd(props)) {
    // Distribution dead-end string: horizontal bell stack running from a
    // clamp ring at the arm end out to the conductor. Identical visual
    // language to the transmission dead-end string below (galvanised steel
    // hardware, porcelain-grey bells) — the transmission string is untouched.
    const sign = flipped ? -1 : 1;
    const n = Math.max(3, Math.min(14, sheds || 7));
    const discR = Math.max(0.09, r * 1.15);
    const stackL = bodyH * 0.55;
    const step = stackL / n;
    const inRod = bodyH * 0.22;
    const outRod = bodyH * 0.45;
    unit = (
      <>
        {/* clamp ring at the crossarm end — galvanised steel */}
        <mesh rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[discR * 1.25, discR * 0.16, 10, 24]} />
          <meshStandardMaterial {...STEEL_MAT} />
        </mesh>
        {/* inner rod from the clamp to the first bell — dark steel */}
        <mesh position={[sign * (inRod / 2), 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[discR * 0.3, discR * 0.3, inRod, 12]} />
          <meshStandardMaterial {...DARK_STEEL_MAT} />
        </mesh>
        {/* porcelain bell stack, same finish as the transmission body */}
        {Array.from({ length: n }).map((_, i) => (
          <group key={i} position={[sign * (inRod + step * (i + 0.5)), 0, 0]}>
            <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[discR, discR * 0.55, step * 0.8, 18]} />
              <meshStandardMaterial color={body} roughness={0.28} metalness={0.05} />
            </mesh>
          </group>
        ))}
        {/* core rod through the stack — galvanised steel */}
        <mesh position={[sign * (inRod + stackL / 2), 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[discR * 0.22, discR * 0.22, stackL, 12]} />
          <meshStandardMaterial {...STEEL_MAT} />
        </mesh>
        {/* outer rod continuing to the conductor — dark steel */}
        <mesh position={[sign * (inRod + stackL + outRod / 2), 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[discR * 0.3, discR * 0.3, outRod, 12]} />
          <meshStandardMaterial {...DARK_STEEL_MAT} />
        </mesh>
        {/* dead-end shoe at the conductor end, matching the transmission style */}
        <mesh position={[sign * (inRod + stackL + outRod + 0.06), 0, 0]} castShadow>
          <boxGeometry args={[0.22, 0.1, 0.08]} />
          <meshStandardMaterial {...DARK_STEEL_MAT} />
        </mesh>
      </>
    );
  } else if (horizontal) {
    // Dead-end / strain string: the body lies in the horizontal plane and
    // pulls away from the structure in the direction the layout specifies.
    const sign = flipped ? -1 : 1;
    unit = (
      <>
        {/* dead-end bracket / clevis on the arm */}
        <mesh castShadow>
          <boxGeometry args={[0.18, 0.2, 0.14]} />
          <meshStandardMaterial {...DARK_STEEL_MAT} />
        </mesh>
        <group position={[sign * (bodyH / 2 + 0.14), 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          {core}
        </group>
        {deadEnd && (
          <>
            {/* dead-end shoe at the conductor end */}
            <mesh position={[sign * (bodyH + 0.24), 0, 0]} castShadow>
              <boxGeometry args={[0.22, 0.1, 0.08]} />
              <meshStandardMaterial {...DARK_STEEL_MAT} />
            </mesh>
            {/* jumper loop back toward the pole */}
            <mesh position={[sign * (bodyH + 0.1), -0.22, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.16, 0.015, 8, 20, Math.PI]} />
              <meshStandardMaterial color="#7f1d1d" metalness={0.4} />
            </mesh>
          </>
        )}
      </>
    );
  } else {
    // Vertical pin / post / suspension unit, centred on the body.
    const centerY = g.hanging ? bodyH / 2 : -bodyH / 2;
    unit = (
      <group position={[0, centerY, 0]}>
        {core}
        {/* Galvanised steel tie / top clamp at the conductor groove */}
        <mesh position={[0, bodyH / 2 + 0.015, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r * 0.5, 0.014, 8, 18]} />
          <meshStandardMaterial {...STEEL_MAT} />
        </mesh>
        {g.hanging ? (
          <>
            {/* Ball-and-socket hardware up to the crossarm */}
            <mesh position={[0, bodyH / 2 + 0.08, 0]} castShadow>
              <cylinderGeometry args={[0.035, 0.035, 0.16, 10]} />
              <meshStandardMaterial {...STEEL_MAT} />
            </mesh>
            <mesh position={[0, -bodyH / 2 - 0.07, 0]} castShadow>
              <boxGeometry args={[0.2, 0.09, 0.08]} />
              <meshStandardMaterial {...DARK_STEEL_MAT} />
            </mesh>
          </>
        ) : (
          <>
            {/* Compact base collar seating the insulator body flush on the mount washer */}
            <mesh position={[0, -bodyH / 2 + 0.02, 0]}>
              <cylinderGeometry args={[r * 0.52, r * 0.56, 0.045, 12]} />
              <meshStandardMaterial {...DARK_STEEL_MAT} />
            </mesh>
          </>
        )}
        {deadEnd && (
          <mesh position={[0, -bodyH / 2 - 0.1, 0]} castShadow>
            <boxGeometry args={[0.2, 0.09, 0.08]} />
            <meshStandardMaterial {...DARK_STEEL_MAT} />
          </mesh>
        )}
      </group>
    );
  }

  // Bolt stays aligned with its mounting hole while the insulator body pivots
  // cleanly around the mount origin without any protruding rods.
  const needsClevisStem = (horizontal || isDistributionDeadEnd(props)) && Math.abs(tieOffset) > 0.01;
  return (
    <group position={[pivot.x, pivot.y, pivot.z]}>
      <MountBolt mountMode={mountMode} armDepthFt={armDepthFt} mountQuaternion={mountQuaternion} />
      <group quaternion={pivotQ}>
        {needsClevisStem && (
          <mesh position={[0, tieOffset / 2, 0]}>
            <cylinderGeometry args={[0.024, 0.024, Math.min(0.16, Math.abs(tieOffset)), 10]} />
            <meshStandardMaterial {...STEEL_MAT} />
          </mesh>
        )}
        <group position={[0, tieOffset, 0]} rotation={[0, yaw, 0]}>
          {unit}
        </group>
      </group>
    </group>
  );
}


function LegacyInsulatorAt({ position, color = "#e8ecf1" }: { position: THREE.Vector3; color?: string }) {
  // `position` is the tie point; the unit is drawn down onto the arm face.
  return (
    <group position={[position.x, position.y - LEGACY_TIE_H, position.z]}>
      {/* steel pin into the crossarm */}
      <mesh position={[0, 0.06, 0]} castShadow>
        <cylinderGeometry args={[0.03, 0.035, 0.14, 12]} />
        <meshStandardMaterial {...STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0.14, 0]}>
        <cylinderGeometry args={[0.09, 0.09, 0.04, 14]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      {/* porcelain body */}
      <mesh position={[0, 0.3, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.13, 0.3, 20]} />
        <meshStandardMaterial color={color} roughness={0.25} />
      </mesh>
      <mesh position={[0, 0.21, 0]}>
        <cylinderGeometry args={[0.12, 0.19, 0.06, 20]} />
        <meshStandardMaterial color={color} roughness={0.25} />
      </mesh>
      <mesh position={[0, 0.37, 0]}>
        <cylinderGeometry args={[0.1, 0.15, 0.05, 20]} />
        <meshStandardMaterial color={color} roughness={0.25} />
      </mesh>
      {/* tie wire groove */}
      <mesh position={[0, LEGACY_TIE_H, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.06, 0.013, 8, 16]} />
        <meshStandardMaterial {...STEEL_MAT} />
      </mesh>
    </group>
  );
}

function TransformerMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  const above = aboveGroundHeight(pole);
  const frame = resolveEquipmentFrame(a, above, pole.type, pole);
  const y = frame.mountPoint.y;
  const rPole = frame.poleRadius;
  // Can size comes from measured dimensions when the source gave them,
  // otherwise it scales with the kVA rating instead of being fixed.
  const kva = Number(a.props.kva) || 25;
  const [diaFt, canH] = equipmentEnvelope(a);
  const rCan = diaFt / 2;
  const standoff = rCan + 0.13;
  const bushings = Math.max(1, Math.min(4, Number(a.props.bushings) || 2));
  return (
    <group position={[frame.mountPoint.x, frame.mountPoint.y, frame.mountPoint.z]} quaternion={frame.quaternion}>
      <group position={[0, 0, standoff]}>
      <mesh castShadow>
        {a.props.shape === "Box" || a.props.shape === "Antenna" ? <boxGeometry args={[diaFt, canH, a.props.shape === "Antenna" ? diaFt / 4 : diaFt]} /> : <cylinderGeometry args={[rCan, rCan, canH, 24]} />}
        <meshStandardMaterial {...STEEL_MAT} metalness={0.7} roughness={0.35} />
      </mesh>
      <mesh position={[0, canH / 2 + 0.05, 0]}>
        <cylinderGeometry args={[rCan * 1.07, rCan * 1.07, 0.1, 24]} />
        <meshStandardMaterial color="#4b5563" metalness={0.85} />
      </mesh>
      {Array.from({ length: bushings }).map((_, i) => (
        <mesh key={i} position={[(i - (bushings - 1) / 2) * rCan * 0.7, canH / 2 + 0.25, 0]}>
          <cylinderGeometry args={[0.05, 0.07, 0.3, 12]} />
          <meshStandardMaterial color="#f3f4f6" />
        </mesh>
      ))}
      {[-0.25, 0.25].map(level => {
        const support = equipmentSupport(poleSurfaceRadius(pole, y + canH * level), rPole + rCan + 0.13, -rCan);
        return <mesh key={level} position={[0, canH * level, support.centerZ]} castShadow>
          <boxGeometry args={[0.3, 0.18, support.length]} />
          <meshStandardMaterial {...DARK_STEEL_MAT} />
        </mesh>;
      })}
      <TransformerDetails radius={rCan} height={canH} kva={kva} />
      </group>
    </group>
  );
}

function ConductorLine({ from, to, sag, color, conductorType = "primary", onPick, points }: {
  from: THREE.Vector3; to: THREE.Vector3; sag: number; color: string;
  conductorType?: ConductorClass;
  onPick?: () => void;
  points?: THREE.Vector3[];
}) {
  const basePoints = useMemo(() => {
    if (points && points.length > 1) return points.map(p => p.clone());
    const arr: THREE.Vector3[] = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const p = from.clone().lerp(to, t);
      p.y -= 4 * sag * t * (1 - t);
      arr.push(p);
    }
    return arr;
  }, [points, from.x, from.y, from.z, to.x, to.y, to.z, sag]);

  // Neutral: unique reserved color regardless of caller.
  const stroke =
    conductorType === "neutral" ? BOLT_COLORS.neutral :
    conductorType === "communication" ? BOLT_COLORS.communication :
    color;

  // Precompute both a tube (thick) and a plain line (thin) to keep hook order
  // stable regardless of conductorType. Renderer picks which primitive to use.
  const tubeGeom = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3(basePoints);
    return new THREE.TubeGeometry(curve, 30, 0.05, 6, false);
  }, [basePoints]);
  const lineGeom = useMemo(() => new THREE.BufferGeometry().setFromPoints(basePoints), [basePoints]);
  const bundleGeoms = useMemo(() => {
    return [-0.08, 0, 0.08].map((oy) => {
      const pts = basePoints.map((p) => new THREE.Vector3(p.x, p.y + oy * 0.6, p.z + oy));
      return new THREE.BufferGeometry().setFromPoints(pts);
    });
  }, [basePoints]);

  // Primary → THICK (tube). Secondary → THIN line. Neutral → thin line in
  // reserved cyan. Communication → BUNDLED (three parallel thin lines).
  if (conductorType === "primary" || conductorType === "transmission") {
    return <mesh onClick={e => { if (onPick) { e.stopPropagation(); onPick(); } }} onContextMenu={e => { if (onPick) { e.stopPropagation(); e.nativeEvent.preventDefault(); onPick(); } }} geometry={tubeGeom}><meshStandardMaterial color={stroke} metalness={0.35} roughness={0.6} /></mesh>;
  }
  if (conductorType === "communication") {
    return (
      <group onClick={onPick ? e => { e.stopPropagation(); onPick(); } : undefined}>
        {bundleGeoms.map((g, i) => (
          <primitive key={i} object={new THREE.Line(g, new THREE.LineBasicMaterial({ color: stroke, linewidth: 1 }))} />
        ))}
      </group>
    );
  }
  return <primitive onClick={onPick ? (e: { stopPropagation: () => void }) => { e.stopPropagation(); onPick(); } : undefined} object={new THREE.Line(lineGeom, new THREE.LineBasicMaterial({ color: stroke, linewidth: 1 }))} />;
}

/** Banded survey stick on the tapered pole face; 1 ft alternating bands, brackets at both ends. */
export function CalibrationStickMesh({ pole, stick, bandColor, altColor }: { pole: PoleState; stick: CalibrationStickConfig; bandColor: string; altColor: string }) {
  const above = aboveGroundHeight(pole);
  const v = validateCalibrationStick(stick, above);
  if (!(stick.length_ft > 0) || !(stick.mountingHeight_ft >= 0)) return null;
  const y0 = stick.mountingHeight_ft, len = Math.min(stick.length_ft, Math.max(0, above - y0));
  const r = 0.09, off = (y: number) => poleSurfaceRadius(pole, y) + r + 0.02;
  const bands = Array.from({ length: Math.ceil(len) }, (_, i) => ({ y: y0 + i, h: Math.min(1, len - i) }));
  return (
    <group name="calibration-stick" onClick={(e) => { e.stopPropagation(); const el = document.getElementById(`calibration-stick-${pole.id}`) as HTMLDetailsElement | null; if (el) { el.open = true; el.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }}>
      {bands.map((b, i) => (
        <mesh key={i} position={[off(b.y + b.h / 2), b.y + b.h / 2, 0]}>
          <boxGeometry args={[r * 2, b.h, r * 2]} />
          <meshStandardMaterial color={v.status === "error" ? "red" : i % 2 ? altColor || "white" : bandColor || "orange"} />
        </mesh>
      ))}
      {[y0 + 0.15, y0 + len - 0.15].map((y, i) => (
        <mesh key={`b${i}`} position={[(poleSurfaceRadius(pole, y) + off(y)) / 2, y, 0]}><boxGeometry args={[Math.max(0.04, off(y) - poleSurfaceRadius(pole, y) + r), 0.08, 0.16]} /><meshStandardMaterial color="gray" metalness={0.6} roughness={0.4} /></mesh>
      ))}
    </group>
  );
}

export function HangingCableMesh({ pole, cable: raw, color, attachments }: { pole: PoleState; cable: HangingCable; color: string; attachments?: Attachment[] }) {
  const above = aboveGroundHeight(pole);
  const atts = attachments ?? pole.attachments;
  const cable = useMemo(() => resolveHangingMount(raw, atts), [raw, atts]);
  // Hardware mount: start at the crossarm slot / insulator anchor in the pole-local frame.
  const anchor = cable.mountRef && Number.isFinite(cable.heightFromTop_ft) ? resolveEndpointLocal(cable.mountRef, atts, above, pole.type, pole) : null;
  const h = above - cable.heightFromTop_ft;
  const surfaceRadius = poleSurfaceRadius(pole, h);
  // A vertical drop must remain outside the widening taper below its attachment.
  // This small display offset does not change the entered length or load arm.
  const startRadius = cable.mode === "drop" ? Math.max(surfaceRadius, poleSurfaceRadius(pole, Math.max(0, h - cable.distance_ft))) + 0.08 : surfaceRadius;
  const points = useMemo(() => hangingCablePoints({
    ...cable,
    // The parent assembly applies the pole heading; compensate so the entered
    // direction remains in the design's world +X/+Z frame.
    direction_deg: cable.direction_deg - (pole.headingDeg ?? 0),
  }, above, anchor ? 0 : startRadius)?.map(p => new THREE.Vector3(p.x + (anchor?.x ?? 0), p.y, p.z + (anchor?.z ?? 0))) ?? null, [cable, above, startRadius, anchor?.x, anchor?.z]);
  const selected = useSelectedHangingCable() === cable.id;
  if (!points) return null;
  const pick = () => { selectHangingCable(cable.id); document.getElementById(`hanging-row-${cable.id}`)?.scrollIntoView({ block: "nearest" }); };
  const end = points[points.length - 1];
  return (
    <group name={`hanging-cable-${cable.id}`}>
      <ConductorLine from={points[0]} to={end} sag={0} points={points} color={selected ? color : conductorColor(cable.size, color)} conductorType="primary" onPick={pick} />
      {/* Connection points: pole attachment clamp and free/remote end. */}
      <mesh position={points[0]} onClick={(e) => { e.stopPropagation(); pick(); }}><sphereGeometry args={[selected ? 0.25 : 0.15, 12, 12]} /><meshStandardMaterial color={color} /></mesh>
      <mesh position={end} onClick={(e) => { e.stopPropagation(); pick(); }}><sphereGeometry args={[selected ? 0.25 : 0.15, 12, 12]} /><meshStandardMaterial color={color} /></mesh>
    </group>
  );
}

function GuyMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  return <GuyModel a={a} pole={pole} />;
}

function StreetLightMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  const above = aboveGroundHeight(pole);
  const frame = resolveEquipmentFrame(a, above, pole.type, pole);
  const armLen = Number(a.props.armLength_ft) || 6;
  return (
    <group position={[frame.mountPoint.x, frame.mountPoint.y, frame.mountPoint.z]} quaternion={frame.quaternion}>
      <StreetLightDetails length={armLen} />
    </group>
  );
}

// Ground wire hugs the pole from ground line (y=0) up to the bond point.
// Length auto-tracks pole height: if the pole grows/shrinks, the wire grows
// with it so there is no gap and no clipping.
function GroundWireMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  const above = aboveGroundHeight(pole);
  const bondY = attachmentHeight(above, a.heightFromTop);
  const length = bondY; // start at ground (y=0)
  const side = (a.props.mountSide as MountSide) ?? "back";
  const dir = sideVector(side).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(a.rotation_deg || 0));
  const rMid = poleSurfaceRadius(pole, bondY / 2);
  const offset = rMid + 0.03; // hug the pole
  const topOffset = poleSurfaceRadius(pole, bondY) + 0.03;
  const bottomOffset = poleSurfaceRadius(pole, 0) + 0.03;
  const lean = topOffset - bottomOffset;
  const wireRotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dir.x * lean, length, dir.z * lean).normalize());
  return (
    <group position={[dir.x * offset, length / 2, dir.z * offset]}>
      <mesh quaternion={wireRotation}>
        <cylinderGeometry args={[0.025, 0.025, Math.hypot(length, lean), 10]} />
        <meshStandardMaterial color="#a8a29e" metalness={0.6} roughness={0.5} />
      </mesh>
      {/* Bond clamp at the top */}
      <mesh position={[dir.x * (topOffset - offset), length / 2, dir.z * (topOffset - offset)]}>
        <boxGeometry args={[0.12, 0.06, 0.08]} />
        <meshStandardMaterial color="#3f3f46" metalness={0.85} />
      </mesh>
      {/* Ground rod stub */}
      <mesh position={[dir.x * (bottomOffset - offset), -length / 2 - 0.3, dir.z * (bottomOffset - offset)]}>
        <cylinderGeometry args={[0.02, 0.02, 0.6, 8]} />
        <meshStandardMaterial color="#57534e" metalness={0.7} />
      </mesh>
    </group>
  );
}

function RingBoltMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  const above = aboveGroundHeight(pole);
  const frame = resolveEquipmentFrame(a, above, pole.type, pole);
  const bc = getBoltClass(a);
  const color = bc ? BOLT_COLORS[bc] : "#111827";
  return (
    <group position={[frame.mountPoint.x, frame.mountPoint.y, frame.mountPoint.z]} quaternion={frame.quaternion}>
      <mesh position={[0, 0, 0.01]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.022, 0.022, 0.06, 10]} />
        <meshStandardMaterial {...STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0, 0.015]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.048, 0.048, 0.016, 12]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0, 0.075]} rotation={[0, Math.PI / 2, 0]}>
        <torusGeometry args={[0.06, 0.016, 8, 16]} />
        <meshStandardMaterial color={color} metalness={0.95} />
      </mesh>
    </group>
  );
}

function ThroughBoltMesh({ a, pole }: { a: Attachment; pole: PoleState }) {
  const above = aboveGroundHeight(pole);
  const frame = resolveEquipmentFrame(a, above, pole.type, pole);
  const bc = getBoltClass(a);
  const color = bc ? BOLT_COLORS[bc] : "#111827";
  return (
    <group position={[frame.mountPoint.x, frame.mountPoint.y, frame.mountPoint.z]} quaternion={frame.quaternion}>
      <mesh position={[0, 0, 0.015]}>
        <boxGeometry args={[0.11, 0.11, 0.02]} />
        <meshStandardMaterial {...DARK_STEEL_MAT} />
      </mesh>
      <mesh position={[0, 0, 0.05]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.026, 0.026, 0.12, 12]} />
        <meshStandardMaterial color={color} metalness={0.8} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0, 0.085]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.045, 0.045, 0.032, 6]} />
        <meshStandardMaterial color={color} metalness={0.85} roughness={0.3} />
      </mesh>
    </group>
  );
}

// Scene
/** Live drag of a single insulator along its crossarm. */
interface InsulatorDrag {
  poleId: string; attId: string;
  origin: THREE.Vector3;   // arm centre, world
  axis: THREE.Vector3;     // unit vector along the arm, world XZ
  half: number;            // half arm length (ft)
  snaps: number[];         // slot offsets to snap to (ft)
  initialOffset: number;   // crossarm offset (ft) before drag started
}

function Scene({ poles, spans, selectedId, selectedSpanId, activePoleId, onPickSpan, bgColor, selectedPoleIds, onPickPole, onPickAttachment, onMoveInsulator, plsScene, plsVisibleTypes, plsSelectedId, pcResults, appearance, onHeading }: {
  pcResults?: SpanClearance[];
  onPickSpan?: (id: string) => void;
  poles: PoleState[]; spans: Span[]; selectedId: string | null; selectedSpanId?: string | null; activePoleId: string; bgColor: string;
  selectedPoleIds?: string[]; onPickPole?: (id: string, additive: boolean) => void;
  onPickAttachment?: (poleId: string, attachmentId: string) => void;
  onMoveInsulator?: (poleId: string, attachmentId: string, offsetX_ft: number, done: boolean) => void;
  plsScene?: PlsScene3D | null;
  plsVisibleTypes?: Set<string> | null;
  plsSelectedId?: string | null;
  appearance: ReturnType<typeof useCadAppearance>;
  onHeading: (poleId: string, degrees: number) => void;
}) {
  const multiSelected = new Set(selectedPoleIds ?? []);
  const pcState = usePointCloud();
  const pcO = pcOrigin(pcState);
  const pcRef = pcO ? pcO.z * pcUnitToFt(pcState.settings) : null;
  const [drag, setDrag] = useState<InsulatorDrag | null>(null);
  useEscapeHandler(ESCAPE_PRIORITY.INLINE_EDIT, () => {
    if (!drag) return false;
    onMoveInsulator?.(drag.poleId, drag.attId, drag.initialOffset, false);
    setDrag(null);
    return "Cancelled insulator drag";
  }, Boolean(drag));
  // Poles are NOT draggable: they move only via exact X/Y coordinates entered
  // in the properties panel, so one pole can never be nudged by accident.
  const maxHeight = Math.max(...poles.map((p) => aboveGroundHeight(p)), 30);

  // Adapt lighting to background luminance so poles stay visible on any bg.
  const isDark = luminance(bgColor) < 0.5;
  const groundColor = isDark ? "#475569" : "#cbd5e1";
  // The flat design ground follows the poles' current base: once poles are
  // snapped to the cloud it moves to their latest elevation (lowest base), so
  // no slab is left behind at the old level. It hides entirely when a cloud
  // is loaded and the user switches it off.
  const poleViz = usePoleViz().viz;
  const showElevBox = poleViz.showElevationBox;
  const baseYs = poles.map(p => liveBaseY(p));
  const designGroundY = baseYs.length ? Math.min(...baseYs) : 0;
  const ground = useMemo(() => designGroundGeometry(poles, spans, p => {
    const pole = poles.find(q => q.id === p.id);
    return pole ? liveBaseY(pole) : 0;
  }), [poles, spans, pcState]);
  const groundGeometry = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(ground.vertices, 3));
    geometry.computeVertexNormals();
    return geometry;
  }, [ground]);
  useEffect(() => () => groundGeometry.dispose(), [groundGeometry]);
  const showDesignGround = pcO ? showElevBox : true;
  return (
    <>
      <color attach="background" args={[bgColor]} />
      <ambientLight intensity={isDark ? 1.05 : 0.85} />
      <hemisphereLight args={[isDark ? "#94a3b8" : "#f8fafc", isDark ? "#1e293b" : "#94a3b8", 0.55]} />
      <directionalLight position={[30, 60, 30]} intensity={1.35} castShadow shadow-mapSize={[2048, 2048]} />
      <directionalLight position={[-40, 40, -20]} intensity={0.45} />
      {/* A literal workspace background stays visible in every theme. */}
      <Environment>
        <Lightformer intensity={2} position={[0, 18, 0]} scale={[40, 40, 1]} />
        <Lightformer intensity={1} position={[-20, 8, -10]} rotation-y={Math.PI / 2} scale={[30, 8, 1]} />
      </Environment>
      {showDesignGround && <Grid args={[ground.width, ground.depth]} cellColor={isDark ? "#64748b" : "#94a3b8"} sectionColor={isDark ? "#94a3b8" : "#475569"} fadeDistance={Math.max(ground.width, ground.depth)} position={[ground.centerX, designGroundY + 0.01, ground.centerZ]} />}
      {/* Imported PLS-CADD network, drawn in the same local frame as the design. */}
      {plsScene && (
        <PlsScene3DLayer
          scene3d={plsScene}
          visibleTypes={plsVisibleTypes ?? null}
          selectedAssetId={plsSelectedId ?? null}
        />
      )}
      <PointCloudLayer results={pcResults ?? []} />
      {showDesignGround && !pcO && (
        <mesh key="design-ground" geometry={groundGeometry} receiveShadow>
          <meshStandardMaterial color={groundColor} roughness={0.95} side={THREE.DoubleSide} />
        </mesh>
      )}

      {poles.map((pole) => {
        const above = aboveGroundHeight(pole);
        const isActive = pole.id === activePoleId;
        const isMulti = multiSelected.has(pole.id);

        // Auto-rotate tangent crossarms to align with connected spans. This
        // resolved list is used for BOTH rendering and anchor maths so every
        // insulator parented to an arm follows the arm's effective rotation.
        const effAtts = effectiveAttachments(pole, poles, spans);
        const topClearanceFt = effAtts.some((att) => att.kind !== "conductor" && att.heightFromTop <= 2.5) ? 1.4 : 0;
        const localPole = { ...pole, layoutX_ft: 0, layoutZ_ft: 0 };
        return (
          <group key={pole.id} position={[pole.layoutX_ft, liveBaseY(pole), pole.layoutZ_ft ?? 0]}>
            <group name={`pole-assembly-${pole.id}`} rotation={[0, -(pole.headingDeg ?? 0) * Math.PI / 180, 0]}>
            <group
              onClick={(e) => {
                if (!onPickPole || e.delta > 4) return;
                e.stopPropagation();
                const ne = e.nativeEvent as MouseEvent;
                onPickPole(pole.id, ne.ctrlKey || ne.metaKey || ne.shiftKey);
              }}
              onDoubleClick={(e) => { e.stopPropagation(); cameraCommand({ kind: "focus", poleId: pole.id }); }}
            >

              <PoleMesh pole={pole} color={appearance.settings.colors.pole} showModel={poleViz.showPoleModel} showMarker={poleViz.showPoleMarker} provisional={liveBase(pole).provisional} active={isActive || isMulti} topClearanceFt={topClearanceFt} />
            </group>
            {(isActive || isMulti) && <PoleSelectionBox pole={localPole} settings={appearance.settings} color={appearance.colors.selection} />}

            {isMulti && (
              <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[1.9, 2.35, 40]} />
                <meshBasicMaterial color={appearance.colors.selection} transparent opacity={0.75} side={THREE.DoubleSide} />
              </mesh>
            )}
            {isMulti && (
              <mesh position={[0, above / 2, 0]}>
                <cylinderGeometry args={[poleTopRadius(pole.type) * 1.6, poleBottomRadius(pole.type) * 1.6, above, 20, 1, true]} />
                <meshBasicMaterial color={appearance.colors.selection} transparent opacity={0.16} side={THREE.DoubleSide} depthWrite={false} />
              </mesh>
            )}
            {isActive && (
              <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[1.5, 1.7, 32]} />
                <meshBasicMaterial color={appearance.colors.highlight} transparent opacity={0.6} side={THREE.DoubleSide} />
              </mesh>
            )}
            {(poleViz.showPoleComponents ? effAtts : []).map((a) => {
              const sel = a.id === selectedId;
              // Insulators parented to the selected crossarm get a soft
              // highlight so the group reads as one assembly — they stay
              // individually selectable.
              const parentSelected = a.kind === "insulator"
                && String(a.props.crossarmId || "") !== ""
                && String(a.props.crossarmId) === selectedId;
              const y = attachmentHeight(above, a.heightFromTop);
              const selRing = sel && a.kind !== "conductor" ? (
                <mesh position={[0, y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <ringGeometry args={[1.0, 1.15, 32]} />
                  <meshBasicMaterial color={appearance.colors.highlight} transparent opacity={0.7} side={THREE.DoubleSide} />
                </mesh>
              ) : null;
              let mesh: React.ReactNode = null;
              if (a.kind === "crossarm") {
                mesh = <>
                  <CrossarmMesh a={a} pole={pole} />
                  {Array.from({ length: armDrawsOwnInsulators(a) && !crossarmHasExplicitInsulators(a, effAtts) ? armSlotCount(a) : 0 }).map((_, i) => {
                    const pos = localAnchor(a, above, pole.type, effAtts, i, undefined, false, pole);
                    return <LegacyInsulatorAt key={i} position={new THREE.Vector3(pos.x, pos.y, pos.z)} />;
                  })}
                </>;
              } else if (a.kind === "insulator") {
                const mountFrame = resolveInsulatorMount(a, above, pole.type, effAtts, pole);
                const pos = mountFrame.terminalPoint;
                const parentArm = mountFrame.parentArm;
                const offFt = mountFrame.horizontalOffsetFt;
                const dimLen = Math.hypot(mountFrame.mountPoint.x, mountFrame.mountPoint.z);
                mesh = <>
                  {/* Always-on pick target: an insulator is clickable in any
                      state/condition, and its generous hit sphere sits in front
                      of the arm so a direct click always resolves to it. */}
                  <mesh
                    position={[pos.x, pos.y + 0.2, pos.z]}
                    renderOrder={2}
                    onPointerDown={(e) => {
                      // Drag & drop: grab this insulator and slide it along its
                      // crossarm. Only this insulator moves; dropping it re-seats
                      // the bolt (and therefore the pivot) at the new point.
                      if (!onMoveInsulator || !parentArm || !canDragInsulator(a, parentArm)) return;
                      e.stopPropagation();
                      const armCenter = localAnchor(parentArm, above, pole.type, effAtts, undefined, undefined, false, pole);
                      const qty = armSlotCount(parentArm);
                      setDrag({
                        poleId: pole.id, attId: a.id,
                        origin: (() => { const v = rotatePoleOffset({ x: armCenter.x, y: mountFrame.mountPoint.y, z: armCenter.z }, pole); return new THREE.Vector3(v.x + pole.layoutX_ft, v.y + liveBaseY(pole), v.z + (pole.layoutZ_ft ?? 0)); })(),
                        axis: (() => {
                          const v = rotatePoleOffset(armAxisVector(parentArm, true), pole);
                          const axis = new THREE.Vector3(v.x, 0, v.z);
                          return axis.lengthSq() > 1e-6 ? axis.normalize() : new THREE.Vector3(1, 0, 0);
                        })(),
                        half: (Number(parentArm.props.size_ft) || 8) / 2,
                        snaps: Array.from({ length: qty }, (_, i) => slotOffsetFt(parentArm, i)),
                        initialOffset: typeof a.props.offsetX_ft === "number" && Number.isFinite(a.props.offsetX_ft)
                          ? a.props.offsetX_ft
                          : slotOffsetFt(parentArm, Number(a.props.armSlot) || 0),
                      });
                    }}
                  >
                    <sphereGeometry args={[0.5, 12, 10]} />
                    <meshBasicMaterial transparent opacity={0} depthWrite={false} depthTest={false} />
                  </mesh>
                  <InsulatorAt
                    position={new THREE.Vector3(mountFrame.mountPoint.x, mountFrame.mountPoint.y, mountFrame.mountPoint.z)}
                    props={a.props}
                    rotationDeg={a.rotation_deg}
                    pivotDeg={a.tilt_deg}
                    axis={mountFrame.boltAxis}
                    frameQuaternion={mountFrame.bodyQuaternion}
                    mountMode={mountFrame.mountMode}
                    armDepthFt={mountFrame.armDepthFt}
                    mountQuaternion={mountFrame.mountQuaternion}
                  />
                  {(sel || parentSelected) && (
                    <mesh position={[pos.x, pos.y + 0.3, pos.z]}>
                      <sphereGeometry args={[0.42, 20, 16]} />
                      <meshBasicMaterial color={appearance.colors.highlight} transparent opacity={sel ? 0.3 : 0.16} depthWrite={false} />
                    </mesh>
                  )}


                  {/* Dimension indicator: pole midpoint -> selected insulator */}
                  {sel && isInsulatorDimensionTextVisible(a) && offFt !== null && dimLen > 0.05 && (
                    <>
                      <mesh
                        position={[mountFrame.mountPoint.x / 2, mountFrame.mountPoint.y, mountFrame.mountPoint.z / 2]}
                        rotation={[0, -Math.atan2(mountFrame.mountPoint.z, mountFrame.mountPoint.x), 0]}
                      >
                        <boxGeometry args={[dimLen, 0.05, 0.05]} />
                        <meshBasicMaterial color={appearance.colors.highlight} />
                      </mesh>
                      <mesh position={[0, mountFrame.mountPoint.y, 0]}>
                        <sphereGeometry args={[0.1, 12, 10]} />
                        <meshBasicMaterial color={appearance.colors.highlight} />
                      </mesh>
                      <SceneLabel position={[mountFrame.mountPoint.x / 2, mountFrame.mountPoint.y + 0.45, mountFrame.mountPoint.z / 2]} kind="dimension" anchor="above" active>
                        {offFt >= 0 ? "+" : "−"}{Math.abs(offFt).toFixed(2)} ft ({(Math.abs(offFt) * 0.3048).toFixed(2)} m)
                      </SceneLabel>
                    </>
                  )}
                </>;

              } else if (a.kind === "transformer") mesh = <TransformerMesh a={a} pole={pole} />;
              else if (a.kind === "guy") mesh = <GuyMesh a={a} pole={pole} />;
              else if (a.kind === "streetlight") mesh = <StreetLightMesh a={a} pole={pole} />;
              else if (a.kind === "ringbolt") mesh = <RingBoltMesh a={a} pole={pole} />;
              else if (["arrester", "fuse", "regulator", "riser", "poletag"].includes(a.kind)) mesh = <EquipmentModel a={a} pole={pole} />;
              else if (a.kind === "groundwire") mesh = <GroundWireMesh a={a} pole={pole} />;
              else if (a.kind === "bolt") {
                mesh = <ThroughBoltMesh a={a} pole={pole} />;
              }

              // In-pole conductor (fromRef->toRef, both within this pole)
              if (a.kind === "conductor") {
                const from = resolveEndpointLocal(String(a.props.fromRef), effAtts, above, pole.type, pole);
                const to = resolveEndpointLocal(String(a.props.toRef), effAtts, above, pole.type, pole);
                if (from && to) {
                  mesh = <ConductorLine
                    from={new THREE.Vector3(from.x, from.y, from.z)}
                    to={new THREE.Vector3(to.x, to.y, to.z)}
                    sag={Number(a.props.sag_ft) || 1}
                    color={String(a.props.color) || "#111827"}
                    conductorType={(a.props.class as ConductorClass) || "primary"}
                  />;
                }
              }
              // Each attachment is its own pick target: clicking an insulator
              // selects only that insulator, clicking the arm selects the arm
              // (whose rotation then carries its insulators with it).
              const deviceLabelNode = sel && a.kind !== "conductor" && a.name ? (() => {
                const anchorPos = a.kind === "insulator"
                  ? resolveInsulatorMount(a, above, pole.type, effAtts, pole).terminalPoint
                  : localAnchor(a, above, pole.type, effAtts, undefined, undefined, false, pole);
                const lift = a.kind === "insulator" ? 1.35 : 1.45;
                const isEquip = a.kind === "transformer" || a.kind === "regulator" || a.kind === "fuse" || a.kind === "arrester" || a.kind === "streetlight";
                return (
                  <SceneLabel
                    position={[anchorPos.x, anchorPos.y + lift, anchorPos.z]}
                    kind={isEquip ? "equipment" : "device"}
                    objectSizeFt={Number(a.props.size_ft) || 4}
                    anchor="above"
                    active
                  >
                    {a.name}
                  </SceneLabel>
                );
              })() : null;
              return (
                <group
                  key={a.id}
                  onDoubleClick={e => {
                    e.stopPropagation();
                    onPickAttachment?.(pole.id, a.id);
                    e.eventObject.updateWorldMatrix(true, true);
                    const box = new THREE.Box3().setFromObject(e.eventObject);
                    if (!box.isEmpty()) cameraCommand({ kind: "focusObject", min: box.min.toArray(), max: box.max.toArray() });
                  }}
                  onClick={(e) => {
                    if (!onPickAttachment || e.delta > 4) return;
                    e.stopPropagation();
                    onPickAttachment(pole.id, a.id);
                  }}
                >
                  {selRing}{mesh}{deviceLabelNode}
                </group>
              );
            })}
            {poleViz.showPoleComponents && (pole.hangingCables ?? []).map(cable => (
              <HangingCableMesh key={cable.id} pole={pole} cable={cable} attachments={effAtts} color={appearance.colors.highlight} />
            ))}
            {pole.calibrationStick?.enabled && <CalibrationStickMesh pole={pole} stick={pole.calibrationStick} bandColor={appearance.colors.highlight} altColor={appearance.colors.panel} />}
            </group>
            {appearance.settings.compasses && pole.compassVisible !== false && <PoleCompass pole={localPole} color={appearance.colors.highlight} baseRadius={pole.type === "wood" && pole.topCircumference_in ? (poleRadiiFromEntry({ id: "", species: null, poleClass: pole.poleClass, length_ft: pole.height_ft, topCircumference_in: pole.topCircumference_in, circumference6ftFromButt_in: pole.circumference6ftFromButt_in ?? null, source: "" }, pole.height_ft)?.bottom ?? poleBottomRadius(pole.type)) : poleBottomRadius(pole.type)} onHeading={degrees => onHeading(pole.id, degrees)} />}
          </group>
        );
      })}

      {/* Inter-pole spans */}
      {spans.map((s) => {
        const from = poles.find((p) => p.id === s.fromPoleId);
        const to = poles.find((p) => p.id === s.toPoleId);
        if (!from || !to) return null;
        const fromAbove = aboveGroundHeight(from);
        const toAbove = aboveGroundHeight(to);
        // Apply the same auto-rotation to endpoint resolution so conductors
        // land on the visually rotated insulator positions.
        const fromAtts = effectiveAttachments(from, poles, spans);
        const toAtts = effectiveAttachments(to, poles, spans);
        const fromPos = resolveEndpointLocal(s.fromRef, fromAtts, fromAbove, from.type, from);
        const toPos = resolveEndpointLocal(s.toRef, toAtts, toAbove, to.type, to);
        if (!fromPos || !toPos) return null;
        const fromWorld = new THREE.Vector3(rotatePoleOffset(fromPos, from).x + from.layoutX_ft, fromPos.y + liveBaseY(from), rotatePoleOffset(fromPos, from).z + (from.layoutZ_ft ?? 0));
        const toWorld = new THREE.Vector3(rotatePoleOffset(toPos, to).x + to.layoutX_ft, toPos.y + liveBaseY(to), rotatePoleOffset(toPos, to).z + (to.layoutZ_ft ?? 0));
        const midWorld = fromWorld.clone().lerp(toWorld, 0.5);
        midWorld.y -= s.sag_ft;
        return (
          <group key={s.id}>
            <ConductorLine
              onPick={() => onPickSpan?.(s.id)}
              from={fromWorld}
              to={toWorld}
              sag={s.sag_ft}
              color={s.color}
              conductorType={s.conductorType}
            />
            {s.id === selectedSpanId && (
              <SceneLabel position={[midWorld.x, midWorld.y + 1.35, midWorld.z]} kind="connection" objectSizeFt={s.span_ft} anchor="above" active>
                {s.size || s.conductorType} · {Math.round(s.span_ft)} ft
              </SceneLabel>
            )}
          </group>
        );
      })}

      {/* Drag plane: active only while an insulator is being dragged. The
          pointer position is projected onto the crossarm axis, clamped to the
          arm and snapped to the nearest slot, so the unit always lands on a
          valid mounting position and stays exactly where it is dropped. */}
      {drag && (
        <mesh
          position={[drag.origin.x, drag.origin.y, drag.origin.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          onPointerMove={(e) => {
            e.stopPropagation();
            const v = new THREE.Vector3(e.point.x - drag.origin.x, 0, e.point.z - drag.origin.z);
            let off = v.dot(drag.axis);
            off = Math.max(-drag.half, Math.min(drag.half, off));
            const near = drag.snaps.find((s) => Math.abs(s - off) < 0.25);
            onMoveInsulator?.(drag.poleId, drag.attId, near !== undefined ? near : Math.round(off * 100) / 100, false);
          }}
          onPointerUp={(e) => { e.stopPropagation(); onMoveInsulator?.(drag.poleId, drag.attId, NaN, true); setDrag(null); }}
          onPointerLeave={() => setDrag(null)}
        >
          <planeGeometry args={[800, 800]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} depthTest={false} side={THREE.DoubleSide} />
        </mesh>
      )}

      <OrbitControls
        makeDefault enableDamping dampingFactor={0.08}
        mouseButtons={DESIGN_MOUSE_BUTTONS} touches={DESIGN_TOUCHES}
        enabled={!drag}
        rotateSpeed={0.7} panSpeed={0.9} zoomSpeed={0.8} screenSpacePanning
        minDistance={1}
        maxDistance={plsScene
          ? Math.max(maxHeight * 8 + 200, plsScene.radius_ft * 12)
          : Math.max(maxHeight * 8 + 200, 20000)}
        minPolarAngle={0}
        maxPolarAngle={Math.PI}
      />
      <CameraRig poles={poles} selectedPoleIds={selectedPoleIds ?? []} activePoleId={activePoleId} />
      {appearance.colors.panel && <UnifiedNavigation activePoleId={activePoleId} colors={appearance.colors} />}
    </>
  );
}

// ---------- Palette ----------
const PALETTE: { kind: AttachmentKind; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { kind: "crossarm", label: "Cross Arm", icon: Layers },
  { kind: "transformer", label: "Transformer", icon: Zap },
  { kind: "insulator", label: "Insulator", icon: Radio },
  { kind: "arrester", label: "Lightning Arrester", icon: ArresterSymbol },
  { kind: "fuse", label: "Fuse Cutout", icon: FuseSymbol },
  { kind: "regulator", label: "Voltage Regulator", icon: RegulatorSymbol },
  { kind: "streetlight", label: "Street Light", icon: Lightbulb },
  { kind: "guy", label: "Guy Assembly", icon: Anchor },
  { kind: "conductor", label: "Conductor", icon: Cable },
  { kind: "groundwire", label: "Ground Wire", icon: Waypoints },
  { kind: "riser", label: "Riser", icon: CircleDot },
  { kind: "poletag", label: "Pole Tag", icon: PoleTagSymbol },
  { kind: "bolt", label: "Bolt", icon: Wrench },
];

// ---------- Main component ----------
function PoleDesigner() {
  const appearance = useCadAppearance();
  const [mode, setMode] = useState<"pole" | "tower">("pole");
  const [poles, setPoles] = useState<PoleState[]>([initPole("A", 0)]);
  const [spans, setSpans] = useState<Span[]>([]);
  const [pcSurface, setPcSurface] = useState<ClearanceSurface>("road_truck");
  const pcAnalysis = usePointCloudAnalysis(poles, spans, pcSurface);
  const [activePoleId, setActivePoleId] = useState<string>(poles[0].id);
  const designTerrain = usePointCloud();
  const lidarCount = designTerrain.datasets.length;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Multi-pole selection (QGIS-style): drives 3D highlight and bulk edits.
  const [selectedPoleIds, setSelectedPoleIds] = useState<string[]>([]);
  const [attrTableOpen, setAttrTableOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"3d" | "2d" | "profile">("3d");
  const [sub2dMode, setSub2dMode] = useState<"plan" | "elevation">("plan");
  const [planFeatures, setPlanFeatures] = useState<PlanFeature[]>([]);
  const [showMap2D, setShowMap2D] = useState(true);
  const [loadCase, setLoadCase] = useState<typeof LOAD_CASES[number]>("normal");
  const [findings, setFindings] = useState<Finding[]>([]);
  const [analysisScope, setAnalysisScope] = useState<"selected" | "all">("selected");
  const [photoOpen, setPhotoOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [imageKmzOpen, setImageKmzOpen] = useState(false);
  const [transmissionOpen, setTransmissionOpen] = useState(false);
  const [dxfSettingsOpen, setDxfSettingsOpen] = useState(false);
  const [dxfSettings, setDxfSettings] = useState<{ units: "feet" | "us-feet" | "inches" | "meters" | "millimeters" | "degrees"; symbolScale: number }>(() => {
    if (typeof window === "undefined") return { units: "feet", symbolScale: 1 };
    try {
      const raw = window.localStorage.getItem("pd:dxfSettings");
      if (raw) return { units: "feet", symbolScale: 1, ...JSON.parse(raw) };
    } catch { /* ignore */ }
    return { units: "feet", symbolScale: 1 };
  });
  useEffect(() => {
    try { window.localStorage.setItem("pd:dxfSettings", JSON.stringify(dxfSettings)); } catch { /* ignore */ }
  }, [dxfSettings]);

  const [autoFixOpen, setAutoFixOpen] = useState(false);
  const [clearanceOpen, setClearanceOpen] = useState(false);
  const [streetViewOn, setStreetViewOn] = useState(false);
  const [svPlacedKey, setSvPlacedKey] = useState(0);
  const placingRef = useRef(false);
  const pendingSaveRef = useRef<null | { ids: string[]; at: number; toastId?: string | number }>(null);
  // Bolt-class picker: opens whenever the user places a Bolt or Ring Bolt so
  // every bolt is typed (Primary/Secondary/Neutral/Communication) up front.
  const [boltPicker, setBoltPicker] = useState<null | { kind: "bolt" | "ringbolt" }>(null);
  const [importedDataset, setImportedDataset] = useState<ImportResult | null>(null);
  // PLS-CADD imported model: full asset list + hierarchy, with per-type layer
  // toggles and the currently inspected asset.
  const [plsModel, setPlsModel] = useState<PlsCaddModel | null>(null);
  const [plsVisibleTypes, setPlsVisibleTypes] = useState<Set<PlsAssetType>>(new Set(PLS_ASSET_TYPES));
  const [plsSelectedId, setPlsSelectedId] = useState<string | null>(null);
  // Imported PLS-CADD geometry, projected into the designer's local frame and
  // anchored to the first georeferenced pole so both networks line up in 3D.
  const plsAnchorPole = poles.find((p) => p.gpsLat != null && p.gpsLng != null);
  const plsScene = usePlsScene3D(
    plsModel,
    plsAnchorPole?.gpsLat != null && plsAnchorPole?.gpsLng != null
      ? { lat: plsAnchorPole.gpsLat, lng: plsAnchorPole.gpsLng }
      : null,
  );
  // OCalc Pro provenance: the original .pplx document plus node links, kept
  // so export can write edits back into the exact source nodes.
  const [ocalcSource, setOcalcSource] = useState<{ sourceXml: string; links: OcalcLink[] } | null>(null);

  const [networkOpen, setNetworkOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogMatchOpen, setCatalogMatchOpen] = useState(false);

  const [networkModel, setNetworkModel] = useState<NetworkModel | null>(null);
  const [photoRefs, setPhotoRefs] = useState<Record<string, string>>({});
  const [nescDistrict, setNescDistrict] = useState<NescDistrict>("medium");
  const [districtAuto, setDistrictAuto] = useState(true);
  // Latest NESC 2023 load-case panel state, included in the PDF report.
  const [loadCaseReport, setLoadCaseReport] = useState<LoadCaseReport | null>(null);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  const [constructionGrade, setConstructionGrade] = useState<ConstructionGrade>("C");
  const [soilClass, setSoilClass] = useState<SoilClass>("average");
  const [concurrent, setConcurrent] = useState<ConcurrentRow[]>([]);
  const [criRows, setCriRows] = useState<CriLoadCaseResult[]>([]);
  const [coordPrompt, setCoordPrompt] = useState<null | { type: PoleType; lidar?: LidarPlacement | null; editId?: string; sv?: { lat: number; lng: number; capture?: PoleState["streetViewCapture"] } }>(null);
  // PDF / image driven pole creation: extraction is always reviewed before
  // anything is generated, so no invented value ever reaches the design.
  const [extractionReview, setExtractionReview] = useState<
    null | { source: "pdf" | "photo"; name: string; data: AssemblyExtraction }
  >(null);
  const bgColor = appearance.colors.workspace;
  const [elevBusy, setElevBusy] = useState(false);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [secondarySpanId, setSecondarySpanId] = useState<string | null>(null);
  const [transferTarget, setTransferTarget] = useState<TransferTarget | null>(null);
  const [hasClipboard, setHasClipboard] = useState(false);
  useEffect(() => { setHasClipboard(Boolean(readClipboard())); }, []);

  // ---- Project session: undo/redo history + manual & automatic saving -----
  const [projectId, setProjectId] = useState<string | null>(null);
  const [exportAudit, setExportAudit] = useState<AuditSession | null>(null);
  const [cloudSaveAsOpen, setCloudSaveAsOpen] = useState(false);
  // Handle of the file on the user's computer, once they've chosen one.
  const localFileHandle = useRef<FileSystemFileHandleLike | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  // Kept current each render so keyboard shortcuts always save the latest design.
  const localSaveActions = useRef<{ save: () => Promise<void>; saveAs: () => Promise<void>; hasFile: () => boolean }>({
    save: async () => {}, saveAs: async () => {}, hasFile: () => false,
  });
  const { data: project } = useProject(projectId ?? undefined);
  useEffect(() => {
    try { setProjectId(window.localStorage.getItem("pd:activeProject")); } catch { /* ignore */ }
  }, []);
  const [userCrs, setUserCrsState] = useState<string>(() => loadUserCrs());
  useTerrainAlignment(poles, userCrs);
  const setUserCrs = useCallback((code: string) => { setUserCrsState(code); saveUserCrs(code); }, []);
  const [projectCrs, setProjectCrsState] = useState<ProjectCrsConfig | null>(() => loadProjectCrsConfig());
  const [crsDialogOpen, setCrsDialogOpen] = useState(false);
  const setProjectCrs = useCallback((cfg: ProjectCrsConfig) => {
    setProjectCrsState(cfg);
    saveProjectCrsConfig(cfg);
    if (cfg.id && cfg.id !== "UNKNOWN") setUserCrs(cfg.id);
  }, [setUserCrs]);
  const handleQuickCrsChange = useCallback((code: string) => {
    setUserCrs(code);
    const rec = getBuiltInRecord(code);
    const opt = CRS_OPTIONS.find((o) => o.code === code);
    if (rec || opt) {
      const isUsFt = opt?.units === "us-ft" || Boolean(rec?.proj4.includes("+units=us-ft"));
      const cfg: ProjectCrsConfig = {
        id: code,
        name: opt?.label ?? rec?.name ?? code,
        units: opt?.units === "degrees" ? "degree" : isUsFt ? "US survey foot" : "metre",
        us_survey_foot: isUsFt,
        grid_file_id: projectCrs?.grid_file_id ?? null,
        wkt2: rec?.wkt1 ?? null,
        proj4: rec?.proj4 ?? null,
        category: rec?.category ?? "EPSG",
      };
      setProjectCrsState(cfg);
      saveProjectCrsConfig(cfg);
    }
  }, [projectCrs?.grid_file_id, setUserCrs]);

  const designSnapshot = useMemo(
    () => ({ poles, spans, planFeatures, crs: userCrs, projectCrs, exportAudit, importedDataset, nescDistrict, constructionGrade, libraryEntries: loadCatalog(), savedAt: Date.now() }),
    [poles, spans, planFeatures, userCrs, projectCrs, exportAudit, importedDataset, nescDistrict, constructionGrade],
  );
  // `savedAt` must not participate in change detection.
  const historySnapshot = useMemo(
    () => ({ poles, spans, planFeatures, exportAudit }),
    [poles, spans, planFeatures, exportAudit],
  );

  const applySnapshot = useCallback((s: { poles: PoleState[]; spans: Span[]; planFeatures: PlanFeature[]; exportAudit?: AuditSession | null }) => {
    if (Array.isArray(s.poles)) setPoles(s.poles);
    if (Array.isArray(s.spans)) setSpans(s.spans);
    if (Array.isArray(s.planFeatures)) setPlanFeatures(s.planFeatures);
    setExportAudit(s.exportAudit ?? null);
  }, []);

  const history = useHistory(historySnapshot, applySnapshot);
  const persistence = useDesignPersistence(projectId, designSnapshot);

  // Report a placed pole as created only once the design save that contains it succeeds.
  useEffect(() => {
    const pend = pendingSaveRef.current; if (!pend) return;
    const present = pend.ids.every((id) => poles.some((p) => p.id === id));
    if (persistence.state === "error") {
      toast.error(`Pole was added to the design but saving failed: ${persistence.error ?? "unknown error"}. It will retry on the next save (Ctrl+S).`, { id: pend.toastId });
      pendingSaveRef.current = null; return;
    }
    if (present && persistence.state === "saved" && (persistence.lastSavedAt ?? 0) >= pend.at) {
      const labels = poles.filter((p) => pend.ids.includes(p.id)).map((p) => p.label).join(", ");
      toast.success(`Pole created successfully — ${labels}`, { id: pend.toastId, description: `${poles.length} pole(s) in the design` });
      pendingSaveRef.current = null;
    }
  }, [persistence.state, persistence.lastSavedAt, persistence.error, poles]);

  // Restore the last saved design once per project.
  const restored = useRef<string | null>(null);
  const historyResetRef = useRef(history.reset);
  historyResetRef.current = history.reset;
  useEffect(() => {
    const key = projectId ?? "scratch";
    // The persistence hook resolves the local mirror in an effect, including
    // for scratch projects. Do not consume the one-time restore guard while
    // that result is still null, or the real saved/imported design is skipped.
    if (persistence.loading || persistence.loaded == null || restored.current === key) return;
    restored.current = key;
    const d = persistence.loaded as import('@/lib/project-hub').HubDesign;
    if (!Array.isArray(d.poles)) return;
    if (d.importedDataset) {
      setImportedDataset(d.importedDataset);
      const model = (d.importedDataset.metadata as { plscadd?: PlsCaddModel }).plscadd;
      const reference = model ?? ((d.importedDataset.format === 'kml' || d.importedDataset.format === 'kmz') ? classifyKmlAssets(d.importedDataset).model : null);
      if (reference) { setPlsModel(reference); setPlsVisibleTypes(new Set(PLS_ASSET_TYPES.filter(t => reference.report.counts[t] > 0))); }
    }
    if (d.libraryEntries?.length) {
      const entries = mergeCatalog(loadCatalog(), d.libraryEntries);
      try { localStorage.setItem('polex:attribution-library:v1', JSON.stringify(entries)); } catch { toast.error('Imported library could not be cached locally.'); }
    }
    if (d.nescDistrict === 'light' || d.nescDistrict === 'medium' || d.nescDistrict === 'heavy') { setNescDistrict(d.nescDistrict); setDistrictAuto(false); }
    if (d.constructionGrade === 'B' || d.constructionGrade === 'C' || d.constructionGrade === 'N') setConstructionGrade(d.constructionGrade);
    if (typeof d.crs === 'string' && d.crs) setUserCrs(d.crs);
    if (d.projectCrs && typeof d.projectCrs.id === 'string') setProjectCrs(d.projectCrs);
    const nextPoles = d.poles as PoleState[]; const nextSpans = d.spans as Span[]; const nextPlan = (d.planFeatures ?? []) as PlanFeature[];
    applySnapshot({ poles: nextPoles, spans: nextSpans, planFeatures: nextPlan, exportAudit: d.exportAudit ?? null });
    if (nextPoles[0]) setActivePoleId(nextPoles[0].id);
    historyResetRef.current({ poles: nextPoles, spans: nextSpans, planFeatures: nextPlan, exportAudit: d.exportAudit ?? null });
    toast.success("Restored your last saved design");
  }, [persistence.loading, persistence.loaded, projectId, applySnapshot, setUserCrs, setProjectCrs]);

  // Project handed over by a .poleshight extension ("Open in Pole Designer").
  const applyProjectFileRef = useRef<(p: ReturnType<typeof parseLocalProjectFile>) => number>(() => 0);
  useEffect(() => {
    if (persistence.loading || persistence.loaded == null) return;
    const raw = sessionStorage.getItem(PENDING_PROJECT_KEY);
    if (!raw) return;
    sessionStorage.removeItem(PENDING_PROJECT_KEY);
    try {
      const n = applyProjectFileRef.current(parseLocalProjectFile(raw));
      localFileHandle.current = null;
      setLocalFileName(null);
      toast.success(`Loaded shared project from extension — ${n} pole(s)`);
    } catch (e) {
      toast.error(e instanceof LocalProjectFileError ? e.message : `Could not load the shared project: ${(e as Error).message}`);
    }
  }, [persistence.loading, persistence.loaded]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (e.altKey) { setCloudSaveAsOpen(true); return; }
        if (e.shiftKey) {
          void localSaveActions.current.saveAs();
          return;
        }
        void persistence.saveNow();
        if (localSaveActions.current.hasFile()) void localSaveActions.current.save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [persistence]);

  // ---- Auto Sag -----------------------------------------------------------
  // Spans flagged `sagAuto` recompute their span length from the pole
  // geometry and their sag/tension from the NESC catenary engine (conductor
  // weight, ice/wind load case, temperature, rated strength). The result is
  // written back into the span, so the 3D curve, the profile sheet and every
  // clearance check all use the true sagged conductor position.
  const activeCriteria = useActiveCriteria();
  const activeCaseId: LoadCaseId = normalizeCaseId(nescDistrict);
  const activeCustomLoadCase = activeCriteria?.spec;
  useEffect(() => {
    if (activeCriteria && !activeCriteria.spec) return; // incomplete criteria: never guess
    setSpans((prev) => {
      const { spans: next, changed } = recalculateAutoSpans(prev, poles, {
        caseId: activeCaseId,
        ...(activeCustomLoadCase ? { loadCase: activeCustomLoadCase } : {}),
      });
      return changed ? next : prev;
    });
  }, [poles, spans, activeCaseId, activeCriteria, activeCustomLoadCase]);


  async function manualSave() {
    await persistence.saveNow();
  }

  const selectedSpan = spans.find((s) => s.id === selectedSpanId) ?? null;
  // Look up the attachment behind a "kind:id[:slot]" endpoint ref.
  function attachmentForRef(poleId: string, ref: string): Attachment | undefined {
    const p = poles.find((x) => x.id === poleId);
    if (!p || !ref) return undefined;
    const [, id] = ref.split(":");
    return p.attachments.find((a) => a.id === id);
  }
  function updateSpan(patch: Partial<Span>) {
    if (!selectedSpanId) return;
    const cur = spans.find((s) => s.id === selectedSpanId);
    if (cur) {
      const next: Span = { ...cur, ...patch };
      const fromAtt = attachmentForRef(next.fromPoleId, next.fromRef);
      const toAtt = attachmentForRef(next.toPoleId, next.toRef);
      const errA = validateBoltForConductor(fromAtt, next.conductorType);
      const errB = validateBoltForConductor(toAtt, next.conductorType);
      const err = errA || errB;
      if (err) return toast.error(err);
    }
    // Any user edit locks the span from being clobbered by future auto-wires.
    setSpans((prev) => prev.map((s) => (s.id === selectedSpanId ? { ...s, ...patch, _manualEdit: true } : s)));
  }
  function setSpanSagMode(spanId: string, mode: "auto" | "manual") {
    const cur = spans.find((s) => s.id === spanId);
    if (!cur) return;
    if (mode === "auto") {
      const { patch, computed } = buildEnableAutoSagPatch(cur, poles, {
        caseId: activeCaseId,
        ...(activeCustomLoadCase ? { loadCase: activeCustomLoadCase } : {}),
      });
      setSpans((prev) => prev.map((s) => (s.id === spanId ? { ...s, ...patch, _manualEdit: true } : s)));
      if (!computed.ok) {
        const msg = computed.issues.find((i) => i.level === "error")?.message ?? "Cannot auto-calculate sag for this conductor/span.";
        toast.warning(msg);
      } else {
        toast.success(`Auto sag enabled · ${computed.sag_ft?.toFixed(2)} ft · ${computed.tension_lb?.toLocaleString()} lb`);
      }
      return;
    }
    const res = buildManualSagOverridePatch(cur, {});
    if (!res.ok) return toast.error(res.error);
    setSpans((prev) => prev.map((s) => (s.id === spanId ? { ...s, ...res.patch } : s)));
    toast.info("Manual sag override enabled — edit Sag or Tension directly");
  }
  function selectSpan(id: string, additive: boolean) {
    if (additive && selectedSpanId && selectedSpanId !== id) {
      setSecondarySpanId(id);
    } else {
      setSelectedSpanId(id);
      setSecondarySpanId(null);
    }
    setSelectedId(null);
  }
  const crossings = useMemo(() => geometricCrossings(poles, spans), [poles, spans]);
  const crossedIds = useMemo(() => {
    const s = new Set<string>();
    for (const c of crossings) { s.add(c.aId); s.add(c.bId); }
    return s;
  }, [crossings]);
  function swapSelectedConductors() {
    if (!selectedSpanId || !secondarySpanId) {
      return toast.error("Select two spans (Shift+click a second span in the list) to swap");
    }
    const next = swapSpans(spans, selectedSpanId, secondarySpanId);
    if (next === spans) return toast.error("Selected spans must share the same pole pair");
    setSpans(next.map((s) => (s.id === selectedSpanId || s.id === secondarySpanId ? { ...s, _manualEdit: true } : s)));
    toast.success("Swapped attachments — phase order preserved");
  }
  function swipeConductors(id: string, mode: "mirror" | "cycle" = "mirror") {
    const next = swipeOutSpans(poles, spans, id, mode);
    if (next === spans) return toast.info("Select a bundle with at least two connected pins");
    setSpans(next);
    toast.success(mode === "mirror" ? "Pin mapping mirrored; conductor properties preserved" : "Pin mapping cycled; conductor properties preserved");
  }
  function autoFixCrossingsNow() {
    const result = autoUntangleCircuit(poles, spans);
    setSpans(result.spans);
    if (result.unresolved.length) toast.warning(`${result.changed} endpoint changes; ${result.unresolved.length} conflicts require framing review`, { description: result.unresolved.slice(0, 3).join(" · ") });
    else toast.success(`${result.changed} endpoint changes; no detected pole or conductor conflicts`);
  }
  function alignArms(poleIds: string[], armId?: string) {
    setPoles(prev => prev.map(p => poleIds.includes(p.id) ? { ...p, attachments: p.attachments.map(a => a.kind === "crossarm" && (!armId || a.id === armId) ? { ...a, props: { ...a.props, autoAlignWithConductors: 1, _manualRotation: 0 } } : a) } : p));
  }
  function cleanupCircuit() {
    const unlocked = poles.map(p => ({ ...p, attachments: p.attachments.map(a => a.kind === "crossarm" && !Number(a.props._manualRotation) ? { ...a, props: { ...a.props, autoAlignWithConductors: 1 } } : a) }));
    const result = autoUntangleCircuit(unlocked, spans);
    setPoles(unlocked); setSpans(result.spans);
    if (result.unresolved.length) toast.warning(`${result.unresolved.length} conflicts need review; locked crossarms retained`);
    else toast.success("Crossarms aligned and conductor mapping checked");
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target;
      if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable=true]") || target.closest("[role=dialog]"))) return;
      if (!selectedSpanId || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.key.toLowerCase() !== "x") return;
      e.preventDefault(); swipeConductors(selectedSpanId, e.shiftKey ? "cycle" : "mirror");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSpanId, poles, spans]);

  // Empty reference/library projects have no engineering pole until explicitly created.
  const emptySelection = useMemo(() => ({ ...initPole('No pole selected', 0), id: 'empty-selection', attachments: [] }), []);
  const activePole = poles.find((p) => p.id === activePoleId) ?? poles[0] ?? emptySelection;
  const above = aboveGroundHeight(activePole);
  const selected = activePole.attachments.find((a) => a.id === selectedId) ?? null;
  const targetPoleIds = selectedPoleIds.length ? selectedPoleIds : (activePole.id !== "empty-selection" ? [activePole.id] : []);
  const analysisTargetIds = useMemo(() => {
    const valid = new Set(poles.map((p) => p.id));
    const picked = selectedPoleIds.filter((id) => valid.has(id));
    if (picked.length) return picked;
    return activePole.id !== "empty-selection" && valid.has(activePole.id) ? [activePole.id] : [];
  }, [poles, selectedPoleIds, activePole.id]);
  const analysisPoles = useMemo(() => {
    if (analysisScope === "all" || !analysisTargetIds.length) return poles;
    const set = new Set(analysisTargetIds);
    return poles.filter((p) => set.has(p.id));
  }, [analysisScope, analysisTargetIds, poles]);
  const analysisPole = analysisPoles.length === 1 ? analysisPoles[0] : activePole;
  const isSinglePoleAnalysis = analysisScope === "selected" && analysisPoles.length === 1;
  const analysisScopeIds = analysisScope === "selected" && analysisTargetIds.length ? analysisTargetIds : null;
  const analysisScopeLabel = isSinglePoleAnalysis ? analysisPoles[0]?.label : analysisScope === "selected" && analysisPoles.length > 1 && analysisPoles.length < poles.length ? `${analysisPoles.length} selected poles` : undefined;
  const analysisSpans = useMemo(() => {
    if (!analysisScopeIds) return spans;
    const set = new Set(analysisScopeIds);
    return spans.filter((s) => set.has(s.fromPoleId) || set.has(s.toPoleId));
  }, [analysisScopeIds, spans]);

  // When a single pole is selected, automatically scope NESC analysis to that pole.
  useEffect(() => {
    if (selectedPoleIds.length === 1) setAnalysisScope("selected");
  }, [selectedPoleIds]);

  function duplicatePolesNow(ids: string[], suffix: "Copy" | "Clone" = "Copy") {
    try {
      const res = clonePolesBundle(poles, spans, ids, { offset: { dx_ft: 25, dz_ft: 0 }, labelSuffix: suffix });
      const nextPoles = [...poles, ...res.poles];
      const nextSpans = [...spans, ...res.spans];
      const errs = validateAssetIntegrity(nextPoles, nextSpans);
      if (errs.length) throw new Error(errs[0]);
      setPoles(nextPoles);
      setSpans(nextSpans);
      const newIds = res.poles.map((p) => p.id);
      if (newIds[0]) setActivePoleId(newIds[0]);
      setSelectedPoleIds(newIds);
      setSelectedId(null);
      toast.success(`${suffix === "Clone" ? "Cloned" : "Duplicated"} ${res.poles.length} pole(s)${res.spans.length ? ` and ${res.spans.length} span(s)` : ""}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not duplicate poles.");
    }
  }

  function copyPolesNow(ids: string[]) {
    try {
      const payload = copyPolesToClipboard(poles, spans, ids, projectId);
      setHasClipboard(true);
      if (payload.kind === "poles") {
        toast.success(`Copied ${payload.poles.length} pole(s) to clipboard — paste here or in another project.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not copy poles.");
    }
  }

  function duplicateEquipmentNow(attId: string) {
    if (activePole.id === "empty-selection") return;
    try {
      const res = transferAttachments(activePole, activePole, spans, [attId], { mode: "copy", heightOffset_ft: 2 });
      const nextPoles = poles.map((p) => (p.id === activePole.id ? res.targetPole : p));
      const errs = validateAssetIntegrity(nextPoles, spans);
      if (errs.length) throw new Error(errs[0]);
      setPoles(nextPoles);
      setSelectedId(res.createdAttachmentIds[0] ?? null);
      toast.success(`Duplicated ${res.createdAttachmentIds.length} equipment item(s) on ${activePole.label}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not duplicate equipment.");
    }
  }

  function copyEquipmentNow(attId: string) {
    if (activePole.id === "empty-selection") return;
    try {
      const payload = copyEquipmentToClipboard(activePole, [attId], projectId);
      setHasClipboard(true);
      if (payload.kind === "equipment") {
        toast.success(`Copied ${payload.attachments.length} equipment item(s) to clipboard.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not copy equipment.");
    }
  }

  function pasteClipboardNow() {
    const payload = readClipboard();
    if (!payload) { toast.info("Clipboard is empty. Copy a pole or equipment item first."); return; }
    try {
      if (payload.kind === "poles") {
        const res = clonePolesBundle(payload.poles, payload.spans, payload.poles.map((p) => p.id), {
          existingLabels: poles.map((p) => p.label),
          offset: { dx_ft: 25, dz_ft: 0 },
          labelSuffix: "Copy",
        });
        const nextPoles = [...poles, ...res.poles];
        const nextSpans = [...spans, ...res.spans];
        const errs = validateAssetIntegrity(nextPoles, nextSpans);
        if (errs.length) throw new Error(errs[0]);
        setPoles(nextPoles);
        setSpans(nextSpans);
        if (res.poles[0]) setActivePoleId(res.poles[0].id);
        setSelectedPoleIds(res.poles.map((p) => p.id));
        toast.success(`Pasted ${res.poles.length} pole(s) with ${res.spans.length} span(s).`);
        return;
      }
      if (activePole.id === "empty-selection") { toast.error("Select a destination pole before pasting equipment."); return; }
      const syntheticSource: PoleState = {
        ...activePole,
        id: payload.sourcePoleId === activePole.id ? "__clip_src__" : payload.sourcePoleId,
        attachments: payload.attachments,
        hangingCables: payload.hangingCables,
        assets: payload.assets,
      };
      const res = transferAttachments(syntheticSource, activePole, [], payload.attachments.map((a) => a.id), {
        mode: "copy",
        heightOffset_ft: payload.sourcePoleId === activePole.id ? 2 : 0,
      });
      const nextPoles = poles.map((p) => (p.id === activePole.id ? res.targetPole : p));
      const errs = validateAssetIntegrity(nextPoles, spans);
      if (errs.length) throw new Error(errs[0]);
      setPoles(nextPoles);
      setSelectedId(res.createdAttachmentIds[0] ?? null);
      toast.success(`Pasted ${res.createdAttachmentIds.length} equipment item(s) onto ${activePole.label}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not paste clipboard contents.");
    }
  }

  useEffect(() => {
    const onClipboardKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.closest("input, textarea, select, [contenteditable=true]") || t.closest("[role=dialog]"))) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "c") {
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        if (selected) copyEquipmentNow(selected.id);
        else if (targetPoleIds.length) copyPolesNow(targetPoleIds);
      } else if (k === "v") {
        if (!readClipboard()) return;
        e.preventDefault();
        pasteClipboardNow();
      } else if (k === "d") {
        e.preventDefault();
        if (selected) duplicateEquipmentNow(selected.id);
        else if (targetPoleIds.length) duplicatePolesNow(targetPoleIds, "Copy");
      }
    };
    window.addEventListener("keydown", onClipboardKey);
    return () => window.removeEventListener("keydown", onClipboardKey);
  });

  // Unified Escape (ESC) command: cancel active prompts/tools first, then clear selections.
  useEscapeHandler(ESCAPE_PRIORITY.MODAL, () => {
    if (boltPicker) { setBoltPicker(null); return "Cancelled bolt placement"; }
    if (coordPrompt) { setCoordPrompt(null); return "Cancelled pole placement"; }
    if (extractionReview) { setExtractionReview(null); return "Closed extraction review"; }
    if (transferTarget) { setTransferTarget(null); return "Cancelled asset transfer"; }
    if (clearanceOpen) { setClearanceOpen(false); return "Exited clearance tool"; }
    if (dxfSettingsOpen) { setDxfSettingsOpen(false); return "Closed export options"; }
    if (pdfPreviewOpen) { setPdfPreviewOpen(false); return "Closed PDF preview"; }
    if (cloudSaveAsOpen) { setCloudSaveAsOpen(false); return "Cancelled Save As"; }
    if (autoFixOpen) { setAutoFixOpen(false); return "Closed auto-fix wizard"; }
    if (transmissionOpen) { setTransmissionOpen(false); return "Closed transmission dialog"; }
    if (photoOpen) { photoSeq.current = 0; setPhotoOpen(false); return "Closed photo upload"; }
    if (importOpen) { setImportOpen(false); return "Closed import dialog"; }
    if (imageKmzOpen) { setImageKmzOpen(false); return "Closed image KMZ dialog"; }
    if (networkOpen) { setNetworkOpen(false); return "Closed network import"; }
    if (catalogMatchOpen) { setCatalogMatchOpen(false); return "Closed catalog matching"; }
    if (catalogOpen) { setCatalogOpen(false); return "Closed catalog manager"; }
    if (crsDialogOpen) { setCrsDialogOpen(false); return "Closed coordinate system selection"; }
    return false;
  });
  useEscapeHandler(ESCAPE_PRIORITY.SELECTION, () => {
    const hadHanging = Boolean(getSelectedHangingCable());
    const hadLidarPole = Boolean(getPoleSel());
    const hadSelection = Boolean(selectedId || selectedSpanId || secondarySpanId || selectedPoleIds.length || plsSelectedId || hadHanging || hadLidarPole);
    if (!hadSelection) return false;
    if (selectedId) setSelectedId(null);
    if (selectedSpanId) setSelectedSpanId(null);
    if (secondarySpanId) setSecondarySpanId(null);
    if (selectedPoleIds.length) setSelectedPoleIds([]);
    if (plsSelectedId) setPlsSelectedId(null);
    if (hadHanging) selectHangingCable(null);
    if (hadLidarPole) selectDetectedPole(null);
    return "Selection cleared";
  });
  const endpoints = useMemo(() => listEndpoints(activePole.attachments), [activePole.attachments]);
  const allEndpoints = useMemo(() => {
    const list: { poleId: string; label: string; ref: string }[] = [];
    for (const p of poles) for (const e of listEndpoints(p.attachments)) list.push({ poleId: p.id, label: `${p.label} · ${e.label}`, ref: e.id });
    return list;
  }, [poles]);

  // Auto-detect NESC loading district from active pole GPS.
  useEffect(() => {
    if (!districtAuto) return;
    const d = detectNescDistrict(activePole.gpsLat, activePole.gpsLng);
    setNescDistrict(d);
    setLoadCase(loadCaseForDistrict(d));
  }, [districtAuto, activePole.gpsLat, activePole.gpsLng]);

  function updatePole(patch: Partial<PoleState>) {
    if (patch.groundEmbed_ft !== undefined && (patch.groundEmbed_ft < 0 || patch.groundEmbed_ft > (patch.height_ft ?? activePole.height_ft) - 5)) { toast.error("Embedment must leave at least 5 ft above ground."); return; }
    setPoles((prev) => prev.map((p) => (p.id === activePoleId ? applyPolePropertyPatch(p, patch) : p)));
  }
  function addPole(preset?: { type?: PoleType }) {
    // Enterprise flow: prompt for GPS coordinates before placement.
    setCoordPrompt({ type: preset?.type ?? "wood" });
  }
  function createPoleAt(
    coords: { lat: number; lng: number } | null,
    type: PoleType,
    plan?: UnitPlacementPlan | null,
    extra?: Partial<PoleState>,
  ): string[] {
    const spacing = 200;
    // Unit-driven placement: the selected assembly unit supplies spacing,
    // height, class and framing. Without a unit we fall through to the
    // original single-pole behaviour below — nothing else changes.
    if (plan) {
      const startX = poles.length * spacing;
      const created = generateUnitPoles({
        unitCode: plan.unitCode,
        profile: plan.profile,
        count: plan.count,
        headingDeg: plan.headingDeg,
        span_ft: plan.span_ft,
        startX_ft: startX,
        startZ_ft: 0,
        startLat: coords?.lat,
        startLng: coords?.lng,
        labelStartIndex: poles.length,
      });
      created.forEach((p) => { p.type = type; });
      setPoles((prev) => withExtra(syncPoleLayoutFromGps([...prev, ...created]), created.map((p) => p.id), extra));
      if (created[0]) setActivePoleId(created[0].id);
      setCoordPrompt(null);
      toast.success(
        `${created.length} pole(s) placed per unit ${plan.unitCode} · ${plan.span_ft} ft spans · ${plan.profile.source === "reference" ? "reference-learned" : "unit default"} rules — move, delete or edit any of them`,
      );
      return created.map((p) => p.id);
    }
    const letter = String.fromCharCode(65 + poles.length);
    const p = initPole(letter, poles.length * spacing);
    p.type = type;
    if (coords) { p.gpsLat = coords.lat; p.gpsLng = coords.lng; }
    // Poles carrying placement metadata (Street View / LiDAR) are positioned
    // from their coordinates; plain manual poles keep the original behaviour.
    setPoles((prev) => extra ? withExtra(syncPoleLayoutFromGps([...prev, p]), [p.id], extra) : [...prev, p]);
    setActivePoleId(p.id);
    setSelectedPoleIds([p.id]);
    setCoordPrompt(null);
    if (!extra) {
      if (coords) toast.success(`${p.label} placed at ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
      else toast.success(`${p.label} added — set coordinates in the map panel to snap to a location`);
    }
    return [p.id];
  }

  const withExtra = withPlacementExtra;


  /**
   * Create poles from reviewed assembly configurations. Dimensions come
   * exclusively from the configs, so the 3D model matches the source drawing
   * (or the user's corrections) exactly.
   */
  function createPolesFromAssemblies(configs: PoleAssemblyConfig[], extra?: Partial<PoleState>): string[] {
    if (!configs.length) return [];
    const created = configs.map((cfg, i) =>
      assemblyToPoleState(cfg, { layoutX_ft: (poles.length + i) * 200 }));
    setPoles((prev) => withExtra(syncPoleLayoutFromGps([...prev, ...created]), created.map((p) => p.id), extra));
    if (created[0]) setActivePoleId(created[0].id);
    setExtractionReview(null);
    setCoordPrompt(null);
    const parts = created.reduce(
      (acc, p) => {
        for (const a of p.attachments) {
          if (a.kind === "crossarm") acc.arms++;
          else if (a.kind === "insulator") acc.ins++;
          else acc.eq++;
        }
        return acc;
      },
      { arms: 0, ins: 0, eq: 0 },
    );
    toast.success(
      `${created.length} pole(s) generated · ${parts.arms} crossarm(s), ${parts.ins} insulator(s), ${parts.eq} equipment item(s) — every component is editable`,
    );
    return created.map((p) => p.id);
  }
  function togglePoleSelected(id: string) {
    setSelectedPoleIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length === 1 && next[0]) setActivePoleId(next[0]);
      return next;
    });
  }
  function selectByType(type: PoleType) {
    const ids = poles.filter((p) => p.type === type).map((p) => p.id);
    setSelectedPoleIds(ids);
    if (!ids.length) toast.info(`No ${type} poles in this design`);
  }
  function bulkUpdatePoles(ids: string[], patch: Partial<PoleState>) {
    const set = new Set(ids);
    setPoles((prev) => prev.map((p) => (set.has(p.id) ? applyPolePropertyPatch(p, patch) : p)));
    toast.success(`Updated ${ids.length} pole(s) · ${Object.keys(patch).length} field(s)`);
  }
  function removePole(id: string) {
    if (poles.length === 1) return toast.error("At least one pole required");
    setPoles((prev) => prev.filter((p) => p.id !== id));
    setSpans((prev) => prev.filter((s) => s.fromPoleId !== id && s.toPoleId !== id));
    setSelectedPoleIds((prev) => prev.filter((x) => x !== id));
    if (activePoleId === id) setActivePoleId(poles[0].id);
  }
  function finalizeBoltAdd(kind: "bolt" | "ringbolt", bc: BoltClass) {
    const base = DEFAULTS[kind]();
    const a: Attachment = {
      ...base,
      id: uid(),
      name: `${BOLT_LABELS[bc]}${kind === "ringbolt" ? " (Ring)" : ""}`,
      props: { ...base.props, boltClass: bc, phase: BOLT_DEFAULT_PHASE[bc] },
    };
    setPoles((prev) => prev.map((p) => (p.id === activePoleId ? { ...p, attachments: [...p.attachments, a] } : p)));
    setSelectedId(a.id);
    setBoltPicker(null);
    toast.success(`${BOLT_LABELS[bc]} added`);
  }
  function addAttachment(kind: AttachmentKind, insulatorType?: string) {
    // Bolts must be typed at placement time via the picker modal.
    if (kind === "bolt" || kind === "ringbolt") {
      setBoltPicker({ kind });
      return;
    }
    const base = DEFAULTS[kind]();
    const a: Attachment = { ...base, id: uid() };
    if (kind === "insulator" && insulatorType === "Spool Insulator") {
      a.name = "Spool Insulator";
      a.heightFromTop = Math.min(8, aboveGroundHeight(activePole) / 2);
      a.props = { ...a.props, ...propsForType(insulatorType), profileKind: "porcelain-spool", crossarmId: "", mount: "pole-side", phase: "N" };
    }
    if (kind === "insulator" && insulatorType !== "Spool Insulator") {
      const arm = (selected?.kind === "crossarm" ? selected : undefined)
        ?? activePole.attachments.find((candidate) => candidate.kind === "crossarm");
      if (arm) {
        const used = new Set(activePole.attachments
          .filter((candidate) => candidate.kind === "insulator" && String(candidate.props.crossarmId) === arm.id)
          .map((candidate) => Number(candidate.props.slot)));
        const currentSlots = armSlotCount(arm);
        const freeSlot = Array.from({ length: currentSlots }, (_, i) => i).find((i) => !used.has(i));
        const slot = freeSlot !== undefined ? freeSlot : Math.min(5, used.size);
        const needsMoreSlots = freeSlot === undefined && slot >= currentSlots;
        a.heightFromTop = arm.heightFromTop;
        a.props = {
          ...a.props,
          mount: "crossarm",
          crossarmId: arm.id,
          mountSide: arm.props.mountSide ?? "front",
          slot,
          phase: SLOT_PHASES[slot] ?? "A",
        };
        if (needsMoreSlots) {
          setPoles((prev) => prev.map((p) => (p.id === activePoleId ? {
            ...p,
            attachments: [
              ...p.attachments.map((x) => x.id === arm.id ? { ...x, props: { ...x.props, armSlots: slot + 1 } } : x),
              a,
            ],
          } : p)));
          setSelectedId(a.id);
          toast.success(`${base.name} added`);
          return;
        }
      } else {
        a.props = { ...a.props, mount: "pole-top", crossarmId: "" };
      }
    }
    setPoles((prev) => prev.map((p) => (p.id === activePoleId ? { ...p, attachments: [...p.attachments, a] } : p)));
    setSelectedId(a.id);
    // Conductor class → auto-typed ring bolt matching the conductor network.
    if (kind === "conductor") {
      const cls = a.props.class as ConductorClass;
      if (cls === "secondary" || cls === "neutral" || cls === "communication") {
        const dist = window.prompt(`Distance below Pole Top (ft) for ${cls} conductor?`, "3");
        const d = Number(dist);
        if (!isNaN(d) && d > 0) {
          const bc = boltClassForConductor(cls);
          const rb = { ...DEFAULTS.ringbolt(), id: uid() };
          rb.heightFromTop = snap(d);
          rb.name = `${BOLT_LABELS[bc]} (Ring)`;
          rb.props = { ...rb.props, boltClass: bc, phase: BOLT_DEFAULT_PHASE[bc] };
          setPoles((prev) => prev.map((p) => (p.id === activePoleId ? { ...p, attachments: [...p.attachments, rb] } : p)));
          a.props.fromRef = `ring:${rb.id}`;
          a.props.distanceBelowTop_ft = d;
          a.props.approxHeight = d;
          setPoles((prev) => prev.map((p) => (p.id === activePoleId
            ? { ...p, attachments: p.attachments.map((x) => x.id === a.id ? a : x) }
            : p)));
          toast.success(`${BOLT_LABELS[bc]} created at ${d} ft below pole top`);
        }
      }
    }
    toast.success(`${base.name} added`);
  }
  function updateSelected(patch: Partial<Attachment>) {
    if (!selected) return;
    if (patch.heightFromTop !== undefined && !["crossarm", "insulator", "guy", "conductor", "bolt", "ringbolt", "groundwire", "poletag"].includes(selected.kind) && equipmentBottomFt(activePole, { ...selected, ...patch }) < 0.5) { toast.error("Equipment must remain above the 0.5 ft ground margin."); return; }
    setPoles((prev) => prev.map((p) => p.id === activePoleId
      ? { ...p, attachments: p.attachments.map((a) => {
          if (a.id === selected.id) return { ...a, ...patch, props: a.kind === "crossarm" && (patch.rotation_deg !== undefined || patch.mountingAngle_deg !== undefined)
            ? { ...a.props, ...patch.props, _manualRotation: 1, autoAlignWithConductors: 0 } : patch.props ?? a.props };
          if (selected.kind === "crossarm" && patch.heightFromTop !== undefined
              && a.kind === "insulator" && String(a.props.crossarmId) === selected.id) {
            return { ...a, heightFromTop: patch.heightFromTop };
          }
          return a;
        }) }
      : p));
  }
  function updateSelectedProp(key: string, value: string | number) {
    if (!selected) return;
    setPoles((prev) => prev.map((p) => p.id === activePoleId
      ? { ...p, attachments: p.attachments.map((a) => {
          if (selected.kind === "crossarm" && key === "mountSide"
              && a.kind === "insulator" && String(a.props.crossarmId) === selected.id) {
            return { ...a, props: { ...a.props, mountSide: value } };
          }
          if (a.id !== selected.id) return a;
          const props = a.kind === "guy" ? applyGuyPatch(a.props, { [key]: value }) : { ...a.props, [key]: value };
          if (a.kind === "crossarm" && key === "autoAlignWithConductors") props._manualRotation = Number(value) ? 0 : 1;
          if (a.kind === "crossarm" && key === "mountSide") { props._manualRotation = 1; props.autoAlignWithConductors = 0; }
          if (a.kind === "insulator" && key === "mount" && value !== "crossarm") props.crossarmId = "";
          if (a.kind === "insulator" && key === "crossarmId") {
            const arm = p.attachments.find((candidate) => candidate.kind === "crossarm" && candidate.id === String(value));
            if (arm) return {
              ...a,
              heightFromTop: arm.heightFromTop,
              props: { ...props, mount: "crossarm", mountSide: arm.props.mountSide ?? "front", offsetX_ft: "" },
            };
          }
          return { ...a, props };
        }) }
      : p));
  }
  function deleteSelected() {
    if (!selected) return;
    const removedIds = new Set([selected.id]);
    if (selected.kind === "crossarm") {
      for (const attachment of activePole.attachments) {
        if (attachment.kind === "insulator" && String(attachment.props.crossarmId) === selected.id) removedIds.add(attachment.id);
      }
    }
    const removedRefs = new Set(Array.from(removedIds, (id) => `ins:${id}`));
    if (selected.kind === "crossarm") {
      const slots = armSlotCount(selected);
      for (let i = 0; i < slots; i++) removedRefs.add(`arm:${selected.id}:${i}`);
    }
    setPoles((prev) => prev.map((p) => p.id === activePoleId
      ? {
          ...p,
          attachments: p.attachments.filter((a) => {
            if (removedIds.has(a.id)) return false;
            if (a.kind !== "conductor") return true;
            return !removedRefs.has(String(a.props.fromRef)) && !removedRefs.has(String(a.props.toRef));
          }),
        }
      : p));
    setSpans((prev) => prev.filter((span) => !removedRefs.has(span.fromRef) && !removedRefs.has(span.toRef)));
    setSelectedId(null);
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    const kind = e.dataTransfer.getData("attachment/kind") as AttachmentKind | "";
    if (kind) addAttachment(kind, e.dataTransfer.getData("attachment/insulator-type"));
  }
  function addSpan(targetId?: string) {
    if (poles.length < 2) return toast.error("No other pole available. Add a hanging cable instead.");
    const dist = (p: PoleState) => Math.hypot(p.layoutX_ft - activePole.layoutX_ft, (p.layoutZ_ft ?? 0) - (activePole.layoutZ_ft ?? 0));
    const other = poles.find((p) => p.id === targetId && p.id !== activePoleId) ?? poles.filter((p) => p.id !== activePoleId).sort((a, b) => dist(a) - dist(b))[0];
    const fromE = listEndpoints(activePole.attachments)[0];
    const toE = listEndpoints(other.attachments)[0];
    if (!fromE || !toE) return toast.error("Both poles need at least one connection endpoint (insulator, ring bolt, transformer, or crossarm slot)");
    const s: Span = {
      id: uid(),
      fromPoleId: activePoleId, toPoleId: other.id,
      fromRef: fromE.id, toRef: toE.id,
      conductorType: "primary", size: "336 ACSR",
      sag_ft: 2, tension_lb: 2500,
      span_ft: dist(other),
      color: "#111827",
      sagAuto: true,
    };
    setSpans((prev) => [...prev, s]);
    toast.success(`Span created between ${activePole.label} and ${other.label}`);
  }

  function runAnalysis(silent = false) {
    const target = analysisPole;
    const targetAbove = aboveGroundHeight(target);
    // Project data is read strictly: a missing / blank / non-numeric value is
    // passed through as null so the engine reports NEEDS REVIEW. Substituting
    // a plausible default here previously turned real FAILs into PASSes.
    const n = (v: unknown) => toFiniteNumber(v);
    const input: NescInput = {
      height_ft: n(target.height_ft),
      aboveGround_ft: n(targetAbove),
      poleClass: target.poleClass,
      poleType: target.type,
      attachments: target.attachments as any,
      conductors: target.attachments.filter((a) => a.kind === "conductor").map((c) => ({
        id: c.id,
        type: String(c.props.class ?? "").trim(),
        voltage_kV: n(c.props.voltage_kV),
        heightFromTop: n(c.props.distanceBelowTop_ft) ?? n(c.heightFromTop),
        sag_ft: n(c.props.sag_ft),
        span_ft: n(c.props.span_ft),
      })),
      guys: target.attachments.filter((a) => a.kind === "guy").map((g) => ({
        id: g.id,
        angle_deg: n(g.props.angle_deg),
        leadLength_ft: n(g.props.leadLength_ft),
        tension_lb: n(g.props.tension_lb),
      })),
      loadCase,
      district: nescDistrict === "light" ? "light" : nescDistrict === "heavy" ? "heavy" : "medium",
      constructionGrade,
      soilClass,
      settingDepth_ft: n(target.groundEmbed_ft),
    };
    const f = analyze(input);
    setFindings(f);
    setConcurrent(analyzeConcurrent(input));
    const criStrength = poleClassStrength(target.poleClass);
    const criConductors = input.conductors
      .map((c) => ({ type: c.type, span_ft: toFiniteNumber(c.span_ft) }))
      .filter((c): c is { type: string; span_ft: number } => c.span_ft !== null);
    setCriRows(
      criStrength === null || input.aboveGround_ft == null || criConductors.length !== input.conductors.length
        ? []
        : evaluateCriLoadCases({
            aboveGround_ft: input.aboveGround_ft,
            poleStrength_lb: criStrength,
            height_ft: input.height_ft ?? 0,
            grade: constructionGrade === "B" ? "B" : "C",
            lineAngle_deg: 0,
            conductors: criConductors.map((c) => ({
              type: c.type,
              span_ft: c.span_ft,
              diameter_in: 0.72,
              weight_lbft: 0.4,
              tension_lb: 2500,
            })),
          }),
    );
    if (silent) return;
    const s = summarize(f);
    if (s.pass) toast.success(`${target.label}: Analysis passed — ${s.passes}/${s.total} rules · Grade ${constructionGrade} · ${SOIL_CLASSIFICATIONS[soilClass].label} soil`);
    else if (s.fails > 0) toast.error(`${target.label}: ${s.fails} fail · ${s.warns} warn · ${s.needsReview} needs review`);
    else toast.warning(`${target.label}: ${s.needsReview} rule(s) need review — compliance not determined`);
  }

  // Keep NESC 2023 findings synchronized to the currently selected pole once analysis has been run.
  useEffect(() => {
    if (findings.length > 0 && analysisPole.id !== "empty-selection") {
      runAnalysis(true);
    }
  }, [analysisPole, loadCase, nescDistrict, constructionGrade, soilClass]);


  async function refreshActiveElevation() {
    if (activePole.gpsLat == null || activePole.gpsLng == null) {
      return toast.error("Set pole coordinates first");
    }
    setElevBusy(true);
    try {
      const res = await fetchElevation({
        data: { points: [{ lat: activePole.gpsLat, lng: activePole.gpsLng }] },
      });
      if (res.error || !res.results.length) {
        toast.error(`Elevation fetch failed: ${res.error ?? "no results"}`);
        return;
      }
      const e = res.results[0];
      updatePole({
        groundElevation_ft: +e.elevation_ft.toFixed(2),
        elevationSource: "google",
        elevationUpdatedAt: new Date().toISOString(),
      });
      toast.success(`Elevation updated: ${e.elevation_ft.toFixed(1)} ft (Google Earth, ±${e.resolution_m.toFixed(0)} m)`);
    } catch (err) {
      toast.error(`Elevation error: ${(err as Error).message}`);
    } finally {
      setElevBusy(false);
    }
  }


  // ── Auto-fetch ground elevation ─────────────────────────────────────────
  // Whenever a pole has GPS coords but no elevation (and it was never entered
  // manually), silently fetch it from Google Earth so ground reference is
  // always populated without user action. Runs once per pole coordinate pair.
  useEffect(() => {
    const targets = poles.filter(
      (p) => p.gpsLat != null && p.gpsLng != null
        && p.groundElevation_ft == null
        && p.elevationSource !== "manual",
    );
    if (!targets.length) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchElevation({
          data: { points: targets.map((p) => ({ lat: p.gpsLat!, lng: p.gpsLng! })) },
        });
        if (cancelled || res.error || !res.results.length) return;
        const now = new Date().toISOString();
        setPoles((prev) => prev.map((p) => {
          const i = targets.findIndex((t) => t.id === p.id);
          if (i < 0) return p;
          const r = res.results[i];
          if (!r) return p;
          return {
            ...p,
            groundElevation_ft: +r.elevation_ft.toFixed(2),
            elevationSource: "google",
            elevationUpdatedAt: now,
          };
        }));
      } catch { /* silent — user can Refresh manually */ }
    })();
    return () => { cancelled = true; };
    // key on the (lat,lng) tuple of every pole so we retry on coordinate edits
  }, [poles.map((p) => `${p.id}:${p.gpsLat ?? ""},${p.gpsLng ?? ""}:${p.groundElevation_ft ?? ""}`).join("|")]);

  // Keep the designer's local Cartesian frame (layoutX_ft east, layoutZ_ft
  // north) locked to real-world GPS so a pole entered/imported at a given
  // lat/lng appears at exactly that location in the 2D plan editor, the 3D
  // scene, and every CAD/GIS export. Anchored to the first georeferenced pole.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPoles((prev) => {
      const next = syncPoleLayoutFromGps(prev);
      return next === prev ? prev : next;
    });
  }, [poles.map((p) => `${p.id}:${p.gpsLat ?? ""},${p.gpsLng ?? ""}`).join("|")]);

  // Live coordinate derivation for the active pole — recomputes on any change.
  const activeGeometry = useMemo(() => computePoleGeometry(activePole), [activePole]);
  const activeCrsCoord = useMemo(() =>
    activePole.gpsLat != null && activePole.gpsLng != null
      ? formatCrsCoord(activePole.gpsLat, activePole.gpsLng, userCrs)
      : null,
    [activePole.gpsLat, activePole.gpsLng, userCrs],
  );



  function autoFix() {
    if (!findings.length) return;
    let changes: string[] = [];
    setPoles((prev) => prev.map((p) => {
      if (p.id !== activePoleId) return p;
      let pole = { ...p };
      for (const f of findings) {
        if (!f.autoFixable) continue;
        if (f.id === "pole-strength") {
          const idx = POLE_CLASSES.indexOf(pole.poleClass);
          if (idx > 0) { pole.poleClass = POLE_CLASSES[idx - 1]; changes.push(`Upgraded pole to ${pole.poleClass}`); }
        }
        if (f.id.startsWith("gc-")) {
          const cid = f.id.slice(3);
          pole.attachments = pole.attachments.map((a) => {
            if (a.id !== cid) return a;
            const newDist = Math.max(0, Number(a.props.distanceBelowTop_ft) - 2);
            changes.push(`Raised ${a.name} by 2 ft`);
            return { ...a, heightFromTop: newDist, props: { ...a.props, distanceBelowTop_ft: newDist } };
          });
        }
        if (f.id.startsWith("guy-")) {
          const gid = f.id.slice(4);
          pole.attachments = pole.attachments.map((a) => a.id === gid
            ? { ...a, props: { ...a.props, angle_deg: 45, leadLength_ft: Math.max(25, Number(a.props.leadLength_ft) || 20) } }
            : a);
          changes.push(`Adjusted guy angle to 45° / lead ≥ 25 ft`);
        }
        if (f.id.startsWith("sep-")) {
          const [, upperId, lowerId] = f.id.split("-");
          pole.attachments = pole.attachments.map((a) => a.id === lowerId
            ? { ...a, heightFromTop: snap((a.heightFromTop) + 1.5) }
            : a);
          changes.push(`Increased separation ${upperId}/${lowerId} by 1.5 ft`);
        }
      }
      return pole;
    }));
    setTimeout(() => {
      runAnalysis();
      toast.success(`Auto-fix applied: ${changes.length} change(s)`);
    }, 100);
  }

  function download(name: string, mime: string, content: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  }

  // ---- Save to / open from a folder on the user's computer ---------------
  function currentDesignPayload() {
    return { mode, poles, spans, planFeatures, crs: userCrs, projectCrs, nescDistrict, findings, exportAudit };
  }

  /** Save As… — always asks where to put the file. */
  async function saveToLocalFolder() {
    const name = project?.name ?? "pole-project";
    const file = buildLocalProjectFile(currentDesignPayload(), name);
    try {
      if (supportsLocalFilePicker()) {
        const handle = await pickSaveHandle(name);
        if (!handle) return;
        await writeToHandle(handle, file);
        localFileHandle.current = handle;
        setLocalFileName(handle.name);
        toast.success(`Saved to ${handle.name}`);
        return;
      }
      const fallbackName = downloadProjectFile(file, name);
      setLocalFileName(fallbackName);
      toast.success(`Saved ${fallbackName} to your downloads folder`);
    } catch (e) {
      if (isAbortError(e)) return;
      try {
        const fallbackName = downloadProjectFile(file, name);
        setLocalFileName(fallbackName);
        toast.success(`Saved ${fallbackName} to your downloads folder`);
      } catch {
        toast.error(`Could not save the file: ${(e as Error).message}`);
      }
    }
  }

  /** Save — writes straight back to the chosen file when we already have one. */
  async function saveLocalFileNow() {
    const handle = localFileHandle.current;
    if (!handle) return saveToLocalFolder();
    try {
      await writeToHandle(handle, buildLocalProjectFile(currentDesignPayload(), project?.name ?? undefined));
      toast.success(`Saved to ${handle.name}`);
    } catch (e) {
      if (isAbortError(e)) return;
      toast.error(`Could not save the file: ${(e as Error).message}`);
    }
  }

  /** Load a parsed project file into the scene (shared by Open Local File and extension hand-off). */
  function applyProjectFile(parsed: ReturnType<typeof parseLocalProjectFile>) {
    const d = parsed.design;
    const nextPoles = d.poles as unknown as PoleState[];
    applySnapshot({
      poles: nextPoles,
      spans: (d.spans ?? []) as unknown as Span[],
      planFeatures: (d.planFeatures ?? []) as unknown as PlanFeature[],
      exportAudit: d.exportAudit ?? null,
    });
    if (nextPoles[0]?.id) setActivePoleId(nextPoles[0].id);
    if (d.mode === "pole" || d.mode === "tower") setMode(d.mode);
    if (typeof d.crs === "string" && d.crs) setUserCrs(d.crs);
    const savedCrs = (d as unknown as { projectCrs?: ProjectCrsConfig | null }).projectCrs;
    if (savedCrs && typeof savedCrs.id === "string") setProjectCrs(savedCrs);
    if (d.nescDistrict === "light" || d.nescDistrict === "medium" || d.nescDistrict === "heavy") {
      setNescDistrict(d.nescDistrict);
    }
    history.reset({
      poles: nextPoles,
      spans: (d.spans ?? []) as unknown as Span[],
      planFeatures: (d.planFeatures ?? []) as unknown as PlanFeature[],
      exportAudit: d.exportAudit ?? null,
    });
    return nextPoles.length;
  }

  /** Open a previously saved project file from the computer. */
  async function openLocalFile() {
    try {
      const picked = await pickOpenFile();
      if (!picked) return;
      const parsed = parseLocalProjectFile(await picked.file.text());
      const poleCount = applyProjectFile(parsed);
      localFileHandle.current = picked.handle;
      setLocalFileName(picked.file.name);
      toast.success(`Opened ${picked.file.name} — ${poleCount} pole(s)`);
    } catch (e) {
      if (isAbortError(e)) return;
      toast.error(e instanceof LocalProjectFileError ? e.message : `Could not open that file: ${(e as Error).message}`);
    }
  }

  applyProjectFileRef.current = applyProjectFile;

  localSaveActions.current = {
    save: saveLocalFileNow,
    saveAs: saveToLocalFolder,
    hasFile: () => localFileHandle.current != null,
  };


  function exportJSON() {
    download(`pole-design-${Date.now()}.json`, "application/json",
      JSON.stringify({ mode, poles, spans, findings }, null, 2));
    toast.success("Exported JSON");
  }

  function exportPPLX() {
    const envelope = buildPplxEnvelope({
      mode,
      poles: poles as unknown as PplxPayload["poles"],
      spans: spans as unknown as PplxPayload["spans"],
      findings: findings as unknown as PplxPayload["findings"],
    });
    download(`pole-design-${Date.now()}.pplx`, "application/json",
      JSON.stringify(envelope, null, 2));
    toast.success("Exported PPLX (lossless round-trip)");
  }

  async function exportBAK() {
    try {
      const { exportBak } = await import("@/lib/plscadd/bak/export");
      const out = await exportBak(poles, spans, project?.name ?? localFileName?.replace(/\.[^.]+$/, "") ?? undefined);
      const url = URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: "application/octet-stream" }));
      const a = document.createElement("a"); a.href = url; a.download = out.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (out.generated) toast[out.notes.length ? "warning" : "success"](`Exported backup ${out.name} built from this design${out.notes.length ? ` — ${out.notes.length} note(s): ${out.notes[0]}` : ""}`);
      else if (out.notes.length) toast.warning(`Exported backup — all original records preserved and verified; ${out.notes.length} design change(s) not written into it: ${out.notes[0]}`);
      else toast.success("Exported backup — all original records preserved and verified byte-for-byte");
    } catch (e) { toast.error(`.bak export failed: ${(e as Error).message}`); }
  }

  function exportSPIDA() {
    try {
      const out = exportSpidaProject(poles, spans, `POLE X PRO project ${new Date().toLocaleDateString()}`);
      download(`POLE_X_PRO-${Date.now()}.spida`, "application/json", out.json);
      const msg = `Exported .spida — ${out.stats.poles} pole(s), ${out.stats.spans} span(s)`;
      if (out.warnings.length) toast.warning(`${msg}; ${out.warnings.length} note(s): ${out.warnings[0]}`); else toast.success(msg);
    } catch (e) { toast.error(`.spida export failed: ${(e as Error).message}`); }
  }

  /** OCalc Pro-compatible XML .pplx — preserves the imported document. */
  function exportOcalcPPLX() {
    try {
      const out = exportPplxProject({
        source: ocalcSource,
        poles,
        spans,
        projectName: `POLE X PRO project ${new Date().toLocaleDateString()}`,
      });
      download(`POLE_X_PRO-${Date.now()}.pplx`, "application/xml", out.xml);
      if (out.warnings.length) {
        toast.warning(`Exported Engineering PPLX with ${out.warnings.length} note(s): ${out.warnings[0]?.message}`);
      } else {
        toast.success(
          ocalcSource
            ? `Exported Engineering PPLX Model — ${out.stats.poles} pole(s), ${out.stats.spans} span(s), original data preserved`
            : `Exported Engineering PPLX Model — ${out.stats.poles} pole(s), ${out.stats.spans} span(s)`,
        );
      }
    } catch (e) {
      toast.error(`Engineering PPLX export failed: ${(e as Error).message}`);
    }
  }



  function buildNescReportBlob() {
    return buildNescPdf(analysisPoles, analysisSpans, findings, concurrent, {
      project: `Pole Loading Analysis ${new Date().toLocaleDateString()}`,
      engineer: "PF2",
      licensee: "POLE X PRO",
      opCo: "RUS",
      district: "Light",
      grade: constructionGrade,
      soil: SOIL_CLASSIFICATIONS[soilClass].label,
      rule: "250B",
      edition: "2023",
      loadCase: loadCaseReport,
      filePath: `P1_250B_Analysis_${new Date().toISOString().replace(/[:T]/g, "_").slice(0, 19)}.pdf`,
    });
  }

  async function exportNescPdfFile() {
    // Ensure findings are current
    if (findings.length === 0) runAnalysis();
    const blob = buildNescReportBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `nesc-report-${Date.now()}.pdf`; a.click();
    URL.revokeObjectURL(url);
    toast.success("NESC pass/fail PDF report generated");
  }

  function openNescPdfPreview() {
    if (findings.length === 0) runAnalysis();
    setPdfPreviewOpen(true);
  }


  // Auto-connect matching cross-arm insulators / endpoints across adjacent
  // poles. For each adjacent pole pair (sorted by layout X), pair endpoints
  // by phase and create one span per matched pair. Skips pairs already wired.
  function autoWireSpans() {
    if (poles.length < 2) return toast.error("Need at least two poles to auto-wire");
    const sorted = [...poles].sort((a, b) => a.layoutX_ft - b.layoutX_ft);
    const existing = new Set(spans.map((s) => `${s.fromPoleId}:${s.fromRef}->${s.toPoleId}:${s.toRef}`));
    const created: Span[] = [];
    // Preserve conductor order across poles — never swap phases. Endpoints
    // are grouped by phase (from listEndpoints, which walks attachments in
    // slot order), then matched by ordinal within the phase group so slot 1
    // on A always wires to slot 1 on B, slot 2↔slot 2, etc.
    const groupByPhase = (eps: Endpoint[]) => {
      const m = new Map<string, Endpoint[]>();
      for (const e of eps) {
        const arr = m.get(e.phase) ?? [];
        arr.push(e); m.set(e.phase, arr);
      }
      return m;
    };
    for (let i = 0; i < sorted.length - 1; i++) {
      const A = sorted[i]; const B = sorted[i + 1];
      const aE = listEndpoints(A.attachments);
      const bE = listEndpoints(B.attachments);
      if (aE.length === 0 || bE.length === 0) continue;
      const gA = groupByPhase(aE);
      const gB = groupByPhase(bE);
      const phases = Array.from(new Set([...gA.keys(), ...gB.keys()])).sort();
      for (const ph of phases) {
        const listA = gA.get(ph) ?? [];
        const listB = gB.get(ph) ?? [];
        const n = Math.min(listA.length, listB.length);
        for (let k = 0; k < n; k++) {
          const eA = listA[k]; const eB = listB[k];
          const key = `${A.id}:${eA.id}->${B.id}:${eB.id}`;
          if (existing.has(key)) continue;
          const conductor: ConductorClass = ph === "N" ? "neutral" : "primary";
          const size = conductor === "neutral" ? "1/0 ACSR" : "336 ACSR";
          created.push({
            id: uid(),
            fromPoleId: A.id, toPoleId: B.id,
            fromRef: eA.id, toRef: eB.id,
            conductorType: conductor,
            size,
            sag_ft: 2,
            tension_lb: conductor === "neutral" ? 1500 : 2500,
            span_ft: Math.abs(B.layoutX_ft - A.layoutX_ft),
            color: conductorColor(size),
            phase: ph,
            sagAuto: true,
            _autoGenerated: true,
          });
        }
      }
    }
    if (created.length === 0) return toast.info("No new connections — every matching endpoint is already wired");
    setSpans((prev) => [...prev, ...created]);
    toast.success(`Auto-wired ${created.length} conductor span(s) — phase order preserved`);
  }

  async function exportDXF() {
    const { buildDxf, validateForDxf, DxfExportError } = await import("@/lib/exporters");
    const exportOptions = { ...dxfSettings, crs: userCrs };
    const validation = validateForDxf(poles, spans, exportOptions);
    if (!validation.ok) return toast.error(validation.issues.find((i) => i.severity === "error")?.message ?? "DXF export validation failed");
    try {
      const dxf = buildDxf(poles, spans, exportOptions);
      download(`pole-design-${Date.now()}.dxf`, "application/dxf", dxf);
      toast.success(`Exported AutoCAD 2018 DXF in ${userCrs} (×${dxfSettings.symbolScale} symbols)`);
    } catch (err) {
      const msg = err instanceof DxfExportError
        ? err.message
        : `DXF export failed: ${(err as Error).message}`;
      toast.error(msg, { duration: 12000 });
    }
  }

  async function exportDWG() {
    const { buildDwgFallback } = await import("@/lib/exporters");
    try {
      const { blob, filename, note } = buildDwgFallback(poles, spans, { ...dxfSettings, crs: userCrs });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
      toast.info(note, { duration: 8000 });
    } catch (err) {
      toast.error(`DWG export failed: ${(err as Error).message}`, { duration: 12000 });
    }
  }


  async function exportKMZ() {
    const { buildKmzWithReport } = await import("@/lib/exporters");
    const { validateForKmz } = await import("@/lib/exporters/kmz");
    const pre = validateForKmz(poles, spans);
    if (pre.polesWithGps === 0) {
      return toast.error("No poles have valid GPS coordinates — set lat/lng before exporting for Google Earth");
    }
    const errors = pre.issues.filter((i) => i.severity === "error" && i.code !== "no_gps");
    if (errors.length) {
      return toast.error(`KMZ validation failed: ${errors[0].message}`);
    }
    const { blob, report } = await buildKmzWithReport(poles, spans, `Pole Design ${new Date().toLocaleDateString()}`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `pole-design-${Date.now()}.kmz`; a.click();
    URL.revokeObjectURL(url);
    const clean = report.coordinateErrors === 0 && report.missingObjects === 0 && report.geometryErrors === 0;
    const lines = [
      `Application objects: ${report.appObjects}`,
      `KMZ objects: ${report.kmzObjects}`,
      `Poles ${report.poles.kmz}/${report.poles.app} · Cross-arms ${report.crossarms.kmz}/${report.crossarms.app} · Insulators ${report.insulators.kmz}/${report.insulators.app}`,
      `Conductors ${report.conductors.kmz}/${report.conductors.app} · Equipment ${report.equipment.kmz}/${report.equipment.app}`,
      `Coordinate errors: ${report.coordinateErrors} · Missing objects: ${report.missingObjects} · Geometry errors: ${report.geometryErrors}`,
    ].join("\n");
    if (clean) toast.success(`Exported KMZ\n${lines}`, { duration: 10000 });
    else toast.warning(`Exported KMZ with issues\n${lines}`, { duration: 14000 });
  }



  async function exportSHP() {
    const withGps = poles.filter((p) => p.gpsLat != null && p.gpsLng != null).length;
    if (withGps === 0) return toast.error("No poles have GPS coordinates — SHP export requires georeferenced poles");
    try {
      const { buildShpZip } = await import("@/lib/exporters");
      const blob = await buildShpZip(poles, spans, { crs: userCrs });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `pole-design-shp-${Date.now()}.zip`; a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported Shapefile bundle in ${userCrs} (poles + cables + equipment)`);

    } catch (e) {
      toast.error(`SHP export failed: ${(e as Error).message}`);
    }
  }

  function exportStub(fmt: string) {
    toast.info(`${fmt} export uses a proprietary CAD schema — round-trip parser coming. JSON/DXF/KML are ready today.`);
  }

  function handleNetworkCommit(c: NetworkImportCommit) {
    if (c.importResult) setImportedDataset(c.importResult);

    // Pole Schedule automation: the wizard already built a complete design
    // (poles + equipment + guys + conductors) from the uploaded workbook.
    if (c.schedule) {
      const sp = c.schedule.poles.map((p) => ({ ...p, sourceCrs: c.crs }));
      const insCount = sp.reduce((n, p) => n + p.attachments.filter((a) => a.kind === "insulator").length, 0);
      setPoles((prev) => syncPoleLayoutFromGps([...prev, ...sp]));
      setSpans((prev) => [...prev, ...c.schedule!.spans]);
      if (sp[0]) setActivePoleId(sp[0].id);
      toast.success(
        `${c.schedule.filename}: ${sp.length} pole(s), ${insCount} insulator(s), ${c.schedule.spans.length} conductor(s) placed`,
      );
      return;
    }

    if (!c.model) return;
    const model = c.model;
    setNetworkModel(model);
    const startIdx = poles.length;
    const newPoles: PoleState[] = model.poles.map((np, i) => {

      const p = initPole(String.fromCharCode(65 + ((startIdx + i) % 26)), (startIdx + i) * 200);
      p.label = np.poleNumber;
      p.gpsLat = np.lat; p.gpsLng = np.lng;
      p.sourceGpsLat = np.lat; p.sourceGpsLng = np.lng;
      p.sourceCrs = c.crs;
      if (np.z != null) { p.groundElevation_ft = np.z; p.elevationSource = "manual"; }
      const a = np.attributes;
      if (typeof a.height_ft === "number") {
        const patched = applyPolePropertyPatch(p, { height_ft: a.height_ft });
        p.height_ft = patched.height_ft;
        p.groundEmbed_ft = patched.groundEmbed_ft;
      }
      if (typeof a.poleClass === "string") p.poleClass = a.poleClass;
      const mat = typeof a.material === "string" ? a.material.toLowerCase() : "";
      if (mat.includes("steel")) p.type = "steel";
      else if (mat.includes("concrete")) p.type = "concrete";
      const dynamicAttrs: Record<string, string | number> = { ...(p.attributes ?? {}) };
      for (const [k, v] of Object.entries(a)) {
        if (v !== "" && v != null) dynamicAttrs[k] = v;
      }
      if (Object.keys(dynamicAttrs).length) p.attributes = dynamicAttrs;
      return p;
    });
    // Insulators detected in the drawing and kept selected in the wizard are
    // added as independent, individually selectable attachments.
    let insulatorCount = 0;
    if (c.insulators?.length) {
      const byNetworkId = new Map(model.poles.map((np, i) => [np.id, newPoles[i]]));
      const attByPole = attachmentsForDrawingInsulators(c.insulators, uid);
      for (const [networkPoleId, atts] of attByPole) {
        const target = byNetworkId.get(networkPoleId);
        if (!target) continue;
        target.attachments.push(...atts);
        insulatorCount += atts.length;
      }
      // Never lose a kept insulator silently — report any that had no pole to
      // attach to instead of dropping them without a trace.
      const missed = c.insulators.length - insulatorCount;
      if (missed > 0) {
        toast.warning(`${missed} selected insulator(s) could not be matched to a pole and were not placed`);
      }
    }
    setPoles((prev) => syncPoleLayoutFromGps([...prev, ...newPoles]));
    if (newPoles[0]) setActivePoleId(newPoles[0].id);
    toast.success(
      `Network import: ${newPoles.length} pole(s), ${model.routes.length} route(s)${insulatorCount ? `, ${insulatorCount} insulator(s)` : ""} in ${c.crs}`,
    );

  }

  function exportNetworkCsv() {
    if (!networkModel) { toast.error("Run a network import first"); return; }
    downloadBlob(buildNetworkCsv(networkModel, { crs: userCrs }), "network-poles.csv", "text/csv");
    downloadBlob(buildRouteCsv(networkModel, { crs: userCrs }), "network-routes.csv", "text/csv");
    toast.success("Exported pole schedule + route CSV");
  }

  function exportNetworkDxf() {
    if (!networkModel) { toast.error("Run a network import first"); return; }
    downloadBlob(buildNetworkDxf(networkModel, { crs: userCrs }), "network.dxf", "image/vnd.dxf");
    toast.success(`Exported network DXF in ${userCrs}`);
  }

  function handleImported(result: ImportResult) {
    setImportedDataset(result);
    // Drop any previously imported asset model so legacy cables/equipment from
    // an earlier file can never be rendered against the new import.
    setPlsModel(null);
    setPlsSelectedId(null);



    // OCalc Pro provenance (native XML .pplx) — retained for export.
    const ocalc = (result.metadata?.ocalc ?? null) as { sourceXml: string; links: OcalcLink[] } | null;
    setOcalcSource(ocalc && ocalc.sourceXml ? { sourceXml: ocalc.sourceXml, links: ocalc.links ?? [] } : null);



    // PPLX round-trip: hydrate authoring state directly, skip point→pole heuristic.
    if (result.format === "pplx") {
      const payload = (result.metadata?.pplx ?? null) as PplxPayload | null;
      if (payload) {
        if (typeof payload.mode === "string" && (payload.mode === "pole" || payload.mode === "tower")) {
          setMode(payload.mode);
        }
        if (Array.isArray(payload.poles)) {
          const hydrated = payload.poles as unknown as PoleState[];
          setPoles(hydrated);
          if (hydrated[0]?.id) setActivePoleId(hydrated[0].id);
        }
        if (Array.isArray(payload.spans)) setSpans(payload.spans as unknown as Span[]);
        if (Array.isArray(payload.findings)) setFindings(payload.findings as unknown as Finding[]);

        // Round-trip drift check: rebuild payload from the state we just
        // hydrated and diff against the source. Any mismatch is a bug in
        // the round-trip pipeline and gets surfaced to the user.
        const hydratedPayload: PplxPayload = {
          mode: payload.mode,
          poles: (payload.poles ?? []) as unknown[],
          spans: (payload.spans ?? []) as unknown[],
          findings: (payload.findings ?? []) as unknown[],
        };
        const diff = diffPplxRoundTrip(payload, hydratedPayload);
        if (!diff.identical) {
          const firstErr = diff.differences.find((d) => d.severity === "error");
          toast.warning(
            firstErr
              ? `Round-trip drift: ${firstErr.message}`
              : `Round-trip drift: ${diff.differences.length} attribute difference(s)`,
          );
          console.warn("[pplx] round-trip drift", diff);
        } else {
          toast.success(`Restored PPLX: ${(payload.poles ?? []).length} pole(s), ${(payload.spans ?? []).length} span(s) — lossless round-trip verified`);
        }
        if (result.warnings.length) toast.warning(`${result.warnings.length} warning(s) — see import dialog`);
        return;
      }
    }

    // PDF import: use AI-extracted poles/spans directly.
    if (result.format === "pdf") {
      const extraction = (result.metadata?.pdfExtraction ?? null) as PdfExtractionResult | null;
      if (extraction) {
        const startIdx = poles.length;
        const labelToId = new Map<string, string>();
        const newPoles: PoleState[] = extraction.poles.map((ep, i) => {
          const p = initPole(String.fromCharCode(65 + ((startIdx + i) % 26)), (startIdx + i) * 200);
          p.label = ep.label || p.label;
          if (ep.material) p.type = ep.material;
          if (ep.height_ft) p.height_ft = ep.height_ft;
          if (ep.poleClass) p.poleClass = ep.poleClass;
          if (ep.gpsLat != null) p.gpsLat = ep.gpsLat;
          if (ep.gpsLng != null) p.gpsLng = ep.gpsLng;
          p.attachments = ep.attachments.map((a) => {
            const kind = (a.kind in DEFAULTS ? a.kind : "insulator") as AttachmentKind;
            const base = DEFAULTS[kind]();
            return { ...base, id: uid(), name: a.name || base.name, heightFromTop: a.heightFromTop_ft || base.heightFromTop };
          });
          labelToId.set(p.label, p.id);
          return p;
        });
        setPoles((prev) => [...prev, ...newPoles]);
        if (newPoles[0]) setActivePoleId(newPoles[0].id);

        const newSpans: Span[] = [];
        for (const es of extraction.spans) {
          const fromId = labelToId.get(es.fromLabel);
          const toId = labelToId.get(es.toLabel);
          if (!fromId || !toId) continue;
          newSpans.push({
            id: uid(),
            fromPoleId: fromId, toPoleId: toId,
            fromRef: "", toRef: "",
            conductorType: es.conductorType ?? "primary",
            size: es.size ?? "336 ACSR",
            sag_ft: es.sag_ft ?? 2,
            tension_lb: es.tension_lb ?? 2500,
            span_ft: es.span_ft ?? 180,
            color: "#111827",
          });
        }
        if (newSpans.length > 0) setSpans((prev) => [...prev, ...newSpans]);
        toast.success(`PDF import: ${newPoles.length} pole(s), ${newSpans.length} span(s) · AI confidence ${Math.round(extraction.confidence * 100)}%`);
        if (result.warnings.length) toast.warning(`${result.warnings.length} warning(s) — see import dialog`);
        return;
      }
    }

    // PLS-CADD KMZ/KML: keep every utility asset (structures, cross-arms,
    // insulators, conductors, shield wires, guys, hardware) with its original
    // hierarchy and attributes, and drive the asset browser from it.
    const plsCandidate = (result.metadata as { plscadd?: PlsCaddModel } | undefined)?.plscadd;
    if (plsCandidate) {
      setPlsModel(plsCandidate);
      setPlsSelectedId(null);
      setPlsVisibleTypes(new Set(PLS_ASSET_TYPES.filter((t) => plsCandidate.report.counts[t] > 0)));
      const c = plsCandidate.report.counts;
      toast.success(
        `CAD Network Import: ${plsCandidate.report.structures ? plsCandidate.report.structures.filter((x) => !x.meshOnly).length : c.structure} located structure(s)${plsCandidate.report.structures?.some((x) => x.meshOnly) ? ` + ${plsCandidate.report.structures.filter((x) => x.meshOnly).length} 3D-only structure(s) for review` : ""}, ${c.conductor} conductor(s), ` +
        `${c.insulator} insulator(s), ${c.crossarm} cross-arm(s), ${c.groundwire} shield wire(s), ` +
        `${c.transformer} transformer(s), ${c.guy} guy(s) — ${plsCandidate.report.totalAssets} objects total`,
      );
      if (plsCandidate.report.missingResources.length) {
        toast.warning(`${plsCandidate.report.missingResources.length} referenced resource(s) missing from the KMZ — see the import report.`);
      }
      return;
    }

    // KML / KMZ authored by this app: rebuild the full network (poles,
    // cross-arms, insulators, equipment, conductors) as editable objects.
    if ((result.format === "kmz" || result.format === "kml")
        && hasKmzNetwork(result.featureCollection)) {
      const rebuilt = reconstructNetworkFromKml(result.featureCollection, uid);
      if (rebuilt.poles.length) {
        setPoles((prev) => syncPoleLayoutFromGps([...prev, ...rebuilt.poles]));
        if (rebuilt.spans.length) setSpans((prev) => [...prev, ...rebuilt.spans]);
        setActivePoleId(rebuilt.poles[0].id);
        const r = rebuilt.report;
        toast.success(
          `Imported KMZ network: ${r.poles} pole(s), ${r.crossarms} cross-arm(s), ` +
          `${r.insulators} insulator(s), ${r.conductors} wire(s)` +
          (r.equipment ? `, ${r.equipment} equipment item(s)` : ""),
        );
        if (r.issues.length) {
          toast.warning(`${r.issues.length} import note(s): ${r.issues[0]}`);
          console.warn("[kmz import]", r.issues);
        }
        return;
      }
    }

    // Generic Google Earth KML/KMZ: classify every feature by its real asset
    // type first. Lines stay cables, equipment stays equipment, and only true
    // pole/structure points become editable poles.
    const classified = (result.format === "kml" || result.format === "kmz")
      ? classifyKmlAssets(result)
      : null;
    if (classified) {
      setPlsModel(classified.model);
      setPlsVisibleTypes(new Set(PLS_ASSET_TYPES.filter((t) => classified.counts[t] > 0)));
    }
    const pointFeats = classified
      ? classified.poleFeatures
      : result.featureCollection.features.filter((f) => {
          if (f.geometry?.type !== "Point") return false;
          const attrs = (f.properties?.attributes ?? {}) as Record<string, unknown>;
          return attrs.attachmentId == null;
        });
    if (pointFeats.length > 0) {

      const startIdx = poles.length;
      const newPoles = pointFeats.slice(0, 500).map((f: EngineeringFeature, i: number) => {
        const coords = (f.geometry as { coordinates: number[] }).coordinates;
        const attrs = (f.properties?.attributes ?? {}) as Record<string, unknown>;
        const p = initPole(String.fromCharCode(65 + ((startIdx + i) % 26)), (startIdx + i) * 200);
        p.gpsLng = coords[0]; p.gpsLat = coords[1];
        p.sourceGpsLng = coords[0]; p.sourceGpsLat = coords[1];
        p.sourceCrs = result.sourceCrs ?? "EPSG:4326";
        const label = (attrs.label as string | undefined) ??
                      (f.properties?.labels?.name as string | undefined) ??
                      (attrs.name as string | undefined);
        if (label) p.label = label;
        const h = attrs.height_ft ?? attrs.height ?? attrs.PoleHeight;
        if (typeof h === "number" && isFinite(h)) p.height_ft = h;
        else if (typeof h === "string" && !isNaN(parseFloat(h))) p.height_ft = parseFloat(h);
        const t = attrs.type ?? attrs.material;
        if (typeof t === "string" && (["wood","steel","concrete","iron"] as string[]).includes(t)) {
          p.type = t as PoleType;
        }

        const cls = attrs.class ?? attrs.poleClass;
        if (typeof cls === "string" && cls) p.poleClass = cls;
        const species = attrs.species;
        if (typeof species === "string" && species) p.species = species;
        const gElev = attrs.groundElevation_ft ?? attrs.elev_ft ?? attrs.elevation_ft;
        if (typeof gElev === "number" && isFinite(gElev)) p.groundElevation_ft = gElev;
        else if (typeof gElev === "string" && !isNaN(parseFloat(gElev))) p.groundElevation_ft = parseFloat(gElev);
        const src = attrs.elevationSource;
        if (typeof src === "string") p.elevationSource = src as PoleState["elevationSource"];
        const hdg = attrs.headingDeg;
        if (typeof hdg === "number" && isFinite(hdg)) p.headingDeg = hdg;
        else if (typeof hdg === "string" && !isNaN(parseFloat(hdg))) p.headingDeg = parseFloat(hdg);
        const embed = attrs.groundEmbed_ft;
        if (typeof embed === "number" && isFinite(embed)) p.groundEmbed_ft = embed;
        if (coords[2] != null && p.groundElevation_ft == null) p.groundElevation_ft = Number(coords[2]);
        return p;
      });
      setPoles((prev) => syncPoleLayoutFromGps([...prev, ...newPoles]));
      if (newPoles[0]) setActivePoleId(newPoles[0].id);
      const c = classified?.counts;
      toast.success(
        `Imported ${result.format.toUpperCase()}: ${newPoles.length} pole(s)` +
        (c ? `, ${c.conductor + c.groundwire + c.guy} cable(s), ${c.transformer + c.hardware} equipment item(s), ${c.insulator} insulator(s), ${c.crossarm} cross-arm(s)` : "") +
        ` — each drawn as its own asset type`,
      );
    } else if (classified && classified.model.assets.length) {
      const c = classified.counts;
      toast.success(
        `Imported ${result.format.toUpperCase()}: ${classified.model.assets.length} asset(s) — ` +
        `${c.conductor + c.groundwire + c.guy} cable(s), ${c.transformer + c.hardware} equipment item(s). No poles found in the file.`,
      );
    } else {
      toast.success(`Imported ${result.format.toUpperCase()}: ${result.featureCollection.features.length} feature(s) rendered as map overlay`);
    }

    if (result.warnings.length) {
      toast.warning(`${result.warnings.length} warning(s) — see import dialog for details`);
    }
  }


  const photoSeq = useRef(0);
  function handlePhotoCreate(r: PhotoUploadResult) {
    // Several photos may be created in one batch before state flushes.
    const idx = poles.length + photoSeq.current++;
    const letter = String.fromCharCode(65 + (idx % 26));
    const p = initPole(letter, idx * 200);
    p.label = r.poleNumber || `Pole ${letter}`;
    p.type = r.material;
    p.height_ft = r.height_ft;
    p.gpsLng = r.x || undefined;
    p.gpsLat = r.y || undefined;
    const result = r.analysis;
    if (result && result.attachments.length > 0) {
      if (result.height_ft && Math.abs(result.height_ft - p.height_ft) > 2) p.height_ft = result.height_ft;
      if (result.material) p.type = result.material;
      if (result.poleClass) p.poleClass = result.poleClass;
      p.attachments = result.attachments.map((a) => {
        const kind = a.kind as AttachmentKind;
        const base = DEFAULTS[kind]();
        const att: Attachment = { ...base, id: uid(), name: a.name || base.name, heightFromTop: a.heightFromTop_ft || base.heightFromTop };
        if (a.mountSide && "mountSide" in att.props) att.props.mountSide = a.mountSide;
        return att;
      });
    } else {
      // Standard placement when the photo could not be analysed.
      const crossarm: Attachment = { ...DEFAULTS.crossarm(), id: uid() };
      crossarm.heightFromTop = 1.5;
      const xfmr: Attachment = { ...DEFAULTS.transformer(), id: uid() };
      xfmr.heightFromTop = Math.max(6, r.height_ft * 0.28);
      const gw: Attachment = { ...DEFAULTS.groundwire(), id: uid() };
      gw.heightFromTop = 0;
      const tag: Attachment = { ...DEFAULTS.poletag(), id: uid() };
      tag.heightFromTop = Math.max(7, r.height_ft * 0.18);
      tag.props.text = r.poleNumber;
      const arr: Attachment = { ...DEFAULTS.arrester(), id: uid() };
      arr.heightFromTop = 3;
      p.attachments = [crossarm, xfmr, gw, tag, arr];
    }
    if (r.imageDataUrl) {
      p.assets = [{
        id: createUniqueId(),
        kind: "image",
        name: `${r.poleNumber || p.label}-source-photo.jpg`,
        mimeType: "image/jpeg",
        dataUrl: r.imageDataUrl,
        category: "front",
        addedAt: new Date().toISOString(),
      }];
    }
    setPoles((prev) => [...prev, p]);
    setActivePoleId(p.id);
    setPhotoRefs((prev) => ({ ...prev, [p.id]: r.imageDataUrl }));
    if (result && result.attachments.length > 0) {
      toast.success(`${p.label}: ${result.attachments.length} item(s) detected · ${Math.round(result.confidence * 100)}% confidence`);
    } else {
      toast.warning(`${p.label}: equipment not detected — standard placement used, please review.`);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" style={appearance.style}>
      <CadWorkspace
        panels={{
          "poles": <>
          {/* Poles */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Poles ({poles.length})</h3>
              <button onClick={() => addPole()} className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"><Plus className="w-3 h-3" /> Add</button>
            </div>

            {/* Selection tools */}
            <div className="mb-2 rounded-md border border-border p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-muted-foreground">Selection ({selectedPoleIds.length})</span>
                <button onClick={() => setAttrTableOpen(true)} className="inline-flex items-center gap-1 text-primary hover:underline">
                  <Table2 className="w-3 h-3" /> Attribute table
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                <button onClick={() => setSelectedPoleIds(poles.map((p) => p.id))} className="px-1.5 py-0.5 rounded border border-border text-[10px] hover:bg-accent">All poles</button>
                {POLE_TYPES.map(({ id, label }) => (
                  <button
                    key={id}
                    onClick={() => selectByType(id)}
                    className="px-1.5 py-0.5 rounded border border-border text-[10px] hover:bg-accent"
                  >
                    All {label}
                  </button>
                ))}
                <button onClick={() => setSelectedPoleIds([])} className="px-1.5 py-0.5 rounded border border-border text-[10px] hover:bg-accent">Clear</button>
              </div>
              {targetPoleIds.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1 border-t border-border">
                  <button onClick={() => duplicatePolesNow(targetPoleIds, "Copy")} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border text-[10px] hover:bg-accent" title="Duplicate selected pole(s) (Ctrl+D)"><CopyPlus className="w-3 h-3" /> Duplicate</button>
                  <button onClick={() => copyPolesNow(targetPoleIds)} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border text-[10px] hover:bg-accent" title="Copy selected pole(s) (Ctrl+C)"><Copy className="w-3 h-3" /> Copy</button>
                  <button onClick={() => setTransferTarget({ entity: "poles", poleIds: targetPoleIds, initialOp: "move" })} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border text-[10px] hover:bg-accent" title="Copy, Move, or Clone to another location or project"><Move className="w-3 h-3" /> Move / Transfer</button>
                  {hasClipboard && <button onClick={pasteClipboardNow} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-primary/40 text-primary text-[10px] hover:bg-primary/10" title="Paste from clipboard (Ctrl+V)"><ClipboardPaste className="w-3 h-3" /> Paste</button>}
                </div>
              )}
            </div>

            <div className="space-y-1">
              {poles.map((p) => (
                <ContextMenu key={p.id}><ContextMenuTrigger asChild><div className={cn("flex items-center gap-1 rounded-md border p-1.5",
                  selectedPoleIds.includes(p.id) ? "border-success bg-success/10" : p.id === activePoleId ? "border-primary bg-primary/5" : "border-border")}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${p.label}`}
                    checked={selectedPoleIds.includes(p.id)}
                    onChange={() => togglePoleSelected(p.id)}
                    className="shrink-0"
                  />
                  <Button variant="ghost" onClick={() => { setActivePoleId(p.id); setSelectedPoleIds([p.id]); }} onDoubleClick={() => { setActivePoleId(p.id); setSelectedPoleIds([p.id]); setViewMode("3d"); requestAnimationFrame(() => cameraCommand({ kind: "focus", poleId: p.id })); }} className="h-auto min-w-0 flex-1 flex-col items-start px-1 text-left text-xs">
                    <div className="font-medium">{p.label}</div>
                    <div className="text-[10px] text-muted-foreground">{p.type} · {p.height_ft}ft · {p.poleClass}</div>
                  </Button>
                  <button onClick={() => duplicatePolesNow([p.id], "Copy")} title={`Duplicate ${p.label}`} aria-label={`Duplicate ${p.label}`} className="p-1 text-muted-foreground hover:text-primary"><CopyPlus className="w-3.5 h-3.5" /></button>
                  <button onClick={() => setTransferTarget({ entity: "poles", poleIds: [p.id], initialOp: "move" })} title={`Copy or Move ${p.label}`} aria-label={`Transfer ${p.label}`} className="p-1 text-muted-foreground hover:text-primary"><Move className="w-3.5 h-3.5" /></button>
                  <button onClick={() => removePole(p.id)} className="p-1 text-muted-foreground hover:text-destructive"><Trash2 className="w-3.5 h-3.5" /></button>
                </div></ContextMenuTrigger><ContextMenuContent>
                  <ContextMenuItem onSelect={() => duplicatePolesNow([p.id], "Copy")}>Duplicate Pole</ContextMenuItem>
                  <ContextMenuItem onSelect={() => setTransferTarget({ entity: "poles", poleIds: [p.id], initialOp: "clone" })}>Clone Pole with Offset…</ContextMenuItem>
                  <ContextMenuItem onSelect={() => copyPolesNow([p.id])}>Copy Pole to Clipboard</ContextMenuItem>
                  <ContextMenuItem onSelect={() => setTransferTarget({ entity: "poles", poleIds: [p.id], initialOp: "move" })}>Move / Copy to Location or Project…</ContextMenuItem>
                  <ContextMenuItem onSelect={() => removePole(p.id)}>Delete Pole</ContextMenuItem>
                </ContextMenuContent></ContextMenu>
              ))}
            </div>
            <button onClick={() => addSpan()} className="mt-2 w-full inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-dashed border-border text-[11px] text-muted-foreground hover:text-primary hover:border-primary">
              <Cable className="w-3 h-3" /> Add inter-pole span
            </button>
          </section>


          </>,
          "pole-properties": <>
          {/* Pole config */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Configure {activePole.label}</h3>
            <Field label="Pole Type">
              <div className="grid grid-cols-4 gap-1">

                {POLE_TYPES.map(({ id, label, Icon }) => (
                  <button key={id} onClick={() => updatePole({ type: id })} className={cn("flex flex-col items-center gap-1 p-2 rounded-md border text-[11px]", activePole.type === id ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent")}>
                    <Icon className="w-4 h-4" /> {label}
                  </button>
                ))}
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <Field label="Label"><input value={activePole.label} onChange={(e) => updatePole({ label: e.target.value })} className={inputCx} /></Field>
              <Field label="Height (ft)">
                <select value={activePole.height_ft} onChange={(e) => updatePole({ height_ft: +e.target.value })} className={inputCx}>
                  {POLE_HEIGHTS.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </Field>
              <Field label="Class">
                <select value={activePole.poleClass} onChange={(e) => updatePole({ poleClass: e.target.value })} className={inputCx}>
                  {[...new Set([...POLE_CLASS_OPTIONS, activePole.poleClass].filter(Boolean))].map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              {activePole.type === "wood" && (
                <Field label="Species">
                  <select value={activePole.species} onChange={(e) => updatePole({ species: e.target.value })} className={inputCx}>
                    {WOOD_SPECIES.map((s) => <option key={s.code} value={s.code}>{s.code} — {s.name}</option>)}
                  </select>
                </Field>
              )}
              {activePole.type === "wood" && <PoleTableField pole={activePole} onApply={(patch) => updatePole(patch)} />}
              <Field label="Embed (ft)"><input type="number" min={0} step={0.5} value={activePole.groundEmbed_ft} onChange={(e) => updatePole({ groundEmbed_ft: +e.target.value })} className={inputCx} /></Field>
              <Field label="Orientation (°)"><input aria-label="Pole compass orientation" type="number" min={0} max={360} step={1} value={normalizePoleHeading(activePole.headingDeg ?? 0)} onChange={e => updatePole({ headingDeg: normalizePoleHeading(+e.target.value) })} className={inputCx} /></Field>
              <label className="col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={activePole.compassVisible !== false} onChange={e => updatePole({ compassVisible: e.target.checked })} />Compass for {activePole.label}</label>
              <div className="col-span-2">
                <PolePositionFields
                  poleId={activePole.id}
                  x={activePole.layoutX_ft}
                  y={activePole.layoutZ_ft ?? 0}
                  onApply={(x, y) => {
                    updatePole({ layoutX_ft: x, layoutZ_ft: y });
                    toast.success(`${activePole.label} moved to X ${x.toFixed(2)}, Y ${y.toFixed(2)} ft`);
                  }}
                />
              </div>

              <Field label="Above Ground"><input readOnly value={`${above.toFixed(1)} ft`} className={cn(inputCx, "bg-muted")} /></Field>
              <Field label="Load Case">
                <select value={loadCase} onChange={(e) => { setLoadCase(e.target.value as any); setDistrictAuto(false); }} className={inputCx}>
                  {LOAD_CASES.map((l) => <option key={l}>{l}</option>)}
                </select>
              </Field>
              <Field label={
                <span className="flex items-center gap-1">
                  NESC District
                  {districtAuto ? (
                    <span className="text-[9px] px-1 py-px rounded bg-primary/10 text-primary font-semibold">AUTO</span>
                  ) : (
                    <button type="button" onClick={() => setDistrictAuto(true)} className="text-[9px] px-1 py-px rounded border border-border hover:bg-accent">reset auto</button>
                  )}
                </span> as any
              }>
                <select
                  value={nescDistrict}
                  onChange={(e) => {
                    const d = e.target.value as NescDistrict;
                    setNescDistrict(d);
                    setDistrictAuto(false);
                    setLoadCase(loadCaseForDistrict(d));
                  }}
                  className={inputCx}
                >
                  {NESC_DISTRICTS.map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
                </select>
              </Field>
              <Field label="Construction Grade">
                <select value={constructionGrade} onChange={(e) => setConstructionGrade(e.target.value as ConstructionGrade)} className={inputCx}>
                  {(Object.values(NESC_CONSTRUCTION_GRADES)).map((g) => (
                    <option key={g.id} value={g.id}>{g.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Soil Class">
                <select value={soilClass} onChange={(e) => setSoilClass(e.target.value as SoilClass)} className={inputCx}>
                  {(Object.entries(SOIL_CLASSIFICATIONS) as [SoilClass, { label: string }][]).map(([id, s]) => (
                    <option key={id} value={id}>{s.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Recommended Embed">
                <input
                  readOnly
                  value={`${defaultSettingDepth_ft(activePole.height_ft)} ft (10% + 2)`}
                  className={cn(inputCx, "bg-muted")}
                />
              </Field>
            </div>

            {/* Geo & elevation */}
            <div className="mt-3 pt-3 border-t border-border">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Mountain className="w-3 h-3" /> Location & Elevation
                </span>
                <button
                  type="button"
                  onClick={refreshActiveElevation}
                  disabled={elevBusy || activePole.gpsLat == null || activePole.gpsLng == null}
                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-border hover:bg-accent disabled:opacity-40"
                  title="Fetch terrain elevation from Google Maps"
                >
                  <RefreshCw className={cn("w-3 h-3", elevBusy && "animate-spin")} /> Refresh
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Latitude">
                  <input type="number" step={0.00000001} min={-90} max={90} value={activePole.gpsLat ?? ""} onChange={(e) => updatePole({ gpsLat: e.target.value === "" ? undefined : +e.target.value })} className={inputCx} />
                </Field>
                <Field label="Longitude">
                  <input type="number" step={0.00000001} min={-180} max={180} value={activePole.gpsLng ?? ""} onChange={(e) => updatePole({ gpsLng: e.target.value === "" ? undefined : +e.target.value })} className={inputCx} />
                </Field>
                <Field label="Ground Elev (ft)">
                  <input
                    type="number" step={0.1}
                    value={activePole.groundElevation_ft ?? ""}
                    onChange={(e) => updatePole({
                      groundElevation_ft: e.target.value === "" ? undefined : +e.target.value,
                      elevationSource: "manual",
                      elevationUpdatedAt: new Date().toISOString(),
                    })}
                    className={inputCx}
                  />
                </Field>
                <Field label="Top Elev (ft)">
                  <input
                    readOnly
                    value={
                      activePole.groundElevation_ft != null
                        ? (activePole.groundElevation_ft + aboveGroundHeight(activePole)).toFixed(1)
                        : "—"
                    }
                    className={cn(inputCx, "bg-muted")}
                  />
                </Field>
                <Field label="Elev Source" className="col-span-2">
                  <input
                    readOnly
                    value={activePole.elevationSource
                      ? `${activePole.elevationSource === "google" ? "Google Earth" : activePole.elevationSource === "pointcloud" ? (activePole.elevationDatum || "LiDAR Point Cloud") : "Manual"}${activePole.elevationUpdatedAt ? ` · ${new Date(activePole.elevationUpdatedAt).toLocaleString()}` : ""}`
                      : "—"}
                    className={cn(inputCx, "bg-muted text-[10px]")}
                  />
                </Field>
              </div>
            </div>
            <EngineeringAttributesPanel key={activePole.id} poles={poles} spans={spans} poleId={activePole.id} onSave={(nextPoles, nextSpans) => { setPoles(nextPoles); setSpans(nextSpans); }} />
            <CalibrationStickPanel pole={activePole} onChange={(calibrationStick) => setPoles((prev) => prev.map((p) => (p.id === activePoleId ? { ...p, calibrationStick } : p)))} />
            <CableInstallPanel pole={activePole} poles={poles} onConnect={(id) => addSpan(id)} onChange={(hangingCables) => setPoles((prev) => prev.map((p) => (p.id === activePoleId ? { ...p, hangingCables } : p)))} />
            <PoleAssetsSection title="Pole Images & Documents" assets={activePole.assets ?? []} allPoleAssets={activePole.assets ?? []} onChange={(assets) => updatePole({ assets })} />
          </section>


          </>,
          "coordinates": <>
          {/* Auto-computed coordinates (read-only, live) */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
              <Ruler className="w-3.5 h-3.5" /> Coordinates (auto)
            </h3>
            <p className="text-[10px] text-muted-foreground mb-2">
              All X,Y and elevation values are derived automatically from pole layout,
              geometry, and Google Earth ground elevation. They update in real time
              whenever the pole, cables, or equipment move.
            </p>
            <div className="mb-2">
              <label className="text-[10px] uppercase tracking-wider text-muted-foreground block mb-1">
                User &amp; Export Coordinate System
              </label>
              <button
                type="button"
                onClick={() => setCrsDialogOpen(true)}
                className="w-full mb-1.5 text-[11px] px-2 py-1 rounded-md border border-primary/40 bg-primary/5 hover:bg-primary/10 text-left font-medium flex items-center justify-between gap-2"
              >
                <span className="truncate">{projectCrs ? `${projectCrs.id} — ${projectCrs.name}` : "World Coordinate System…"}</span>
                <span className="text-[10px] text-primary shrink-0">Select…</span>
              </button>

              <select
                value={userCrs}
                onChange={(e) => handleQuickCrsChange(e.target.value)}
                className="w-full text-[11px] px-2 py-1 rounded-md border border-border bg-surface"
                title="CRS used for on-screen coordinate previews AND written into every exported .prj (SHP). Internal storage stays WGS84."
              >
                {!CRS_OPTIONS.some((o) => o.code === userCrs) && (
                  <optgroup label="Selected Project CRS">
                    <option value={userCrs}>{projectCrs?.id === userCrs ? `${projectCrs.id} — ${projectCrs.name}` : userCrs}</option>
                  </optgroup>
                )}
                {Object.entries(
                  CRS_OPTIONS.reduce<Record<string, typeof CRS_OPTIONS>>((acc, o) => {
                    (acc[o.category] ??= []).push(o); return acc;
                  }, {}),
                ).map(([cat, opts]) => (
                  <optgroup key={cat} label={cat}>
                    {opts.map((o) => (
                      <option key={o.code} value={o.code}>{o.code} — {o.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {activeCrsCoord ? (
                <div className="text-[10px] mt-1 font-mono text-muted-foreground">
                  {userCrs}: <span className="text-foreground">X={activeCrsCoord.x}, Y={activeCrsCoord.y}</span>
                </div>
              ) : (
                <div className="text-[10px] mt-1 text-amber-500">Set pole GPS lat/lng to preview projected coordinates.</div>
              )}
              <div className="text-[10px] mt-1 text-muted-foreground">
                SHP exports reproject to this CRS and write a matching <code>.prj</code>.
              </div>

            </div>
            <div className="rounded-md border border-border bg-muted/30 divide-y divide-border text-[10px]">
              <div className="p-2">
                <div className="font-semibold text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Pole Ground</div>
                <div className="grid grid-cols-3 gap-1">
                  <div><span className="text-muted-foreground">X</span><div className="font-mono">{activeGeometry.ground.x.toFixed(2)} ft</div></div>
                  <div><span className="text-muted-foreground">Y</span><div className="font-mono">{activeGeometry.ground.y.toFixed(2)} ft</div></div>
                  <div>
                    <span className="text-muted-foreground">Elev</span>
                    <div className={cn("font-mono", activeGeometry.ground.elevation_ft == null && "text-amber-500")}>
                      {activeGeometry.ground.elevation_ft != null ? `${activeGeometry.ground.elevation_ft.toFixed(1)} ft` : "n/a"}
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-2">
                <div className="font-semibold text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Pole Top</div>
                <div className="grid grid-cols-3 gap-1">
                  <div><span className="text-muted-foreground">X</span><div className="font-mono">{activeGeometry.top.x.toFixed(2)} ft</div></div>
                  <div><span className="text-muted-foreground">Y</span><div className="font-mono">{activeGeometry.top.y.toFixed(2)} ft</div></div>
                  <div>
                    <span className="text-muted-foreground">Elev</span>
                    <div className="font-mono">
                      {activeGeometry.top.elevation_ft != null ? `${activeGeometry.top.elevation_ft.toFixed(1)} ft` : `+${activeGeometry.top.height_ft.toFixed(1)} ft`}
                    </div>
                  </div>
                </div>
              </div>
              {activeGeometry.cables.length > 0 && (
                <div className="p-2">
                  <div className="font-semibold text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Cable Attachments</div>
                  <div className="max-h-32 overflow-auto space-y-1">
                    {activeGeometry.cables.map((a) => (
                      <div key={a.id} className="flex justify-between gap-2">
                        <span className="truncate" title={a.name}>{a.name}</span>
                        <span className="font-mono text-muted-foreground whitespace-nowrap">
                          {a.x.toFixed(1)}, {a.y.toFixed(1)} · h {a.heightFromGround_ft.toFixed(1)} ft
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {activeGeometry.equipment.length > 0 && (
                <div className="p-2">
                  <div className="font-semibold text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Equipment</div>
                  <div className="max-h-24 overflow-auto space-y-1">
                    {activeGeometry.equipment.map((a) => (
                      <div key={a.id} className="flex justify-between gap-2">
                        <span className="truncate" title={a.name}>{a.name}</span>
                        <span className="font-mono text-muted-foreground whitespace-nowrap">
                          {a.x.toFixed(1)}, {a.y.toFixed(1)} · h {a.heightFromGround_ft.toFixed(1)} ft
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>







          </>,
          "palette": <>
          {/* Palette */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Attachment Palette</h3>
            <p className="text-[10px] text-muted-foreground mb-2">Drag onto canvas or click to add. Guy Assembly = wire + rod + anchor as one component.</p>
            <div className="grid grid-cols-2 gap-1.5">
              <Button variant="outline" draggable onDragStart={e => { e.dataTransfer.setData("attachment/kind", "insulator"); e.dataTransfer.setData("attachment/insulator-type", "Spool Insulator"); }} onClick={() => addAttachment("insulator", "Spool Insulator")} className="h-auto min-w-0 flex-col gap-1 p-2"><SpoolSymbol className="h-9 w-11 shrink-0 text-primary" /><span className="whitespace-normal text-[11px]">Spool Insulator</span></Button>
              {PALETTE.map(({ kind, label }) => (
                <Button key={kind} variant="outline" draggable
                  onDragStart={(e) => e.dataTransfer.setData("attachment/kind", kind)}
                  onClick={() => addAttachment(kind)}
                  className="h-auto min-w-0 flex-col gap-1 p-2 hover:border-primary">
                  <EquipmentSymbol kind={kind} className="h-9 w-11 shrink-0 text-primary" />
                  <span className="text-[11px] font-medium whitespace-normal">{label}</span>
                </Button>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-muted-foreground">Tip: click <span className="font-semibold text-primary">Create Pole</span> in the toolbar to choose Distribution or Transmission — the Transmission option opens the AI-assisted generator with cross-arms, insulators, bundled conductors, shield wire, and OPGW.</p>

          </section>


          </>,
          "map": <>
          {/* Google Maps */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" /> Location · Google Maps
            </h3>
            <GoogleMapPanel
              poles={poles.map((p) => ({
                id: p.id, label: p.label, lat: p.gpsLat, lng: p.gpsLng,
                sourceLat: p.sourceGpsLat, sourceLng: p.sourceGpsLng, sourceCrs: p.sourceCrs,
                poleNumber: p.label, type: p.type, height_ft: p.height_ft,
                status: p.poleClass, groundElevation_ft: p.groundElevation_ft,
                elevationSource: p.elevationSource,
              }))}
              activePoleId={activePoleId}
              onPickCoords={(id, c) => setPoles((prev) => prev.map((p) => p.id === id ? { ...p, gpsLat: c.lat, gpsLng: c.lng } : p))}
              importedDataset={importedDataset}
              plsVisibleTypes={plsModel ? (plsVisibleTypes as Set<string>) : null}
              plsSelectedId={plsSelectedId}
              onPlsSelect={setPlsSelectedId}
            />
            {plsModel && (
              <div className="mt-2">
                <PlsCaddPanel
                  model={plsModel}
                  visibleTypes={plsVisibleTypes}
                  onToggleType={(t) => setPlsVisibleTypes((prev) => {
                    const next = new Set(prev);
                    if (next.has(t)) next.delete(t); else next.add(t);
                    return next;
                  })}
                  selectedAssetId={plsSelectedId}
                  onSelectAsset={setPlsSelectedId}
                />
              </div>
            )}
          </section>

          </>,
          "attachments": <>
            <CableInstallPanel hangingOnly pole={activePole} poles={poles} onChange={(hangingCables) => setPoles((prev) => prev.map((p) => (p.id === activePoleId ? { ...p, hangingCables } : p)))} />
            {activePole.attachments.length === 0 && <p className="text-[11px] text-muted-foreground">Drag from palette to add.</p>}
            <ul className="space-y-0.5 max-h-56 overflow-y-auto">
              {activePole.attachments.map((a) => (
                <ContextMenu key={a.id}><ContextMenuTrigger asChild><li>
                  <button onClick={() => { setSelectedId(a.id); setSelectedSpanId(null); }}
                    className={cn("w-full text-left text-xs px-2 py-1 rounded",
                      selectedId === a.id ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>
                    {a.name} <span className="opacity-70">@ {a.heightFromTop}ft</span>
                  </button>
                </li></ContextMenuTrigger><ContextMenuContent>
                  <ContextMenuItem onSelect={() => duplicateEquipmentNow(a.id)}>Duplicate on This Pole</ContextMenuItem>
                  <ContextMenuItem onSelect={() => copyEquipmentNow(a.id)}>Copy Equipment</ContextMenuItem>
                  <ContextMenuItem onSelect={() => setTransferTarget({ entity: "equipment", poleId: activePole.id, attachmentIds: [a.id], initialOp: "move" })}>Move / Copy to Pole or Project…</ContextMenuItem>
                  {a.kind === "crossarm" && <>
                    <ContextMenuItem onSelect={() => alignArms([activePoleId], a.id)}>Orient Perpendicular to Conductors</ContextMenuItem>
                    <ContextMenuItem onSelect={() => {
                      setPoles(prev => prev.map(p => p.id === activePoleId ? {
                        ...p, attachments: p.attachments.map(arm => arm.id === a.id ? {
                          ...arm,
                          rotation_deg: (alignedAttachments(p, poles, spans).find(x => x.id === a.id)?.rotation_deg ?? arm.rotation_deg) + 180,
                          props: { ...arm.props, _manualRotation: 1, autoAlignWithConductors: 0 },
                        } : arm),
                      } : p));
                    }}>Flip Crossarm to Opposite Pole Face</ContextMenuItem>
                  </>}
                </ContextMenuContent></ContextMenu>
              ))}
            </ul>
            {spans.length > 0 && (
              <>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mt-2 mb-1 flex items-center justify-between">
                  <span>Spans ({spans.length})</span>
                  <Button size="icon" variant="ghost" title="Auto-Untangle & Align Crossarms" aria-label="Auto-Untangle & Align Crossarms" onClick={cleanupCircuit}><Sparkles className="size-3" /></Button>
                  {crossings.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-destructive normal-case font-medium">
                      <AlertTriangle className="w-3 h-3" /> {crossings.length} crossing
                    </span>
                  )}
                </div>
                {crossings.length > 0 && (
                  <div className="mb-1 rounded-md border border-destructive/40 bg-destructive/10 p-1.5 text-[10px] text-destructive space-y-1">
                    <div className="font-semibold">Conductor crossing detected.</div>
                    <div className="flex gap-1 flex-wrap">
                      <button onClick={autoFixCrossingsNow} className="px-1.5 py-0.5 rounded bg-destructive text-destructive-foreground hover:opacity-90">Auto Fix Crossing</button>
                      <button onClick={swapSelectedConductors} className="px-1.5 py-0.5 rounded border border-destructive/50 hover:bg-destructive/10" title="Requires two spans selected (Shift+click)">Swap Selected</button>
                      <button onClick={() => setSecondarySpanId(null)} className="px-1.5 py-0.5 rounded border border-destructive/30 hover:bg-destructive/10">Ignore</button>
                    </div>
                  </div>
                )}
                <ul className="space-y-0.5">
                  {spans.map((s) => {
                    const from = poles.find((p) => p.id === s.fromPoleId)?.label;
                    const to = poles.find((p) => p.id === s.toPoleId)?.label;
                    const active = selectedSpanId === s.id;
                    const secondary = secondarySpanId === s.id;
                    const crossed = crossedIds.has(s.id);
                    return (
                      <ContextMenu key={s.id}><ContextMenuTrigger asChild><li className={cn(
                        "text-[10px] flex items-center justify-between px-1 rounded border",
                        crossed ? "border-destructive/50 bg-destructive/5" : "border-transparent",
                        active ? "bg-primary/10 text-foreground" : secondary ? "bg-amber-500/10 text-foreground" : "text-muted-foreground hover:bg-accent",
                      )}>
                        <button
                          type="button"
                          onClick={(e) => selectSpan(s.id, e.shiftKey || e.metaKey || e.ctrlKey)}
                          className="flex-1 text-left py-0.5 flex items-center gap-1.5">
                          <span className="inline-block w-2 h-2 rounded-full" style={{ background: s.color }} />
                          <span>{from} → {to} · {s.size} · sag {s.sag_ft}ft</span>
                          {crossed && <AlertTriangle className="w-3 h-3 text-destructive" />}
                          <span className={cn(
                            "text-[9px] px-1 rounded font-medium",
                            s.sagAuto ? "bg-primary/15 text-primary" : "bg-warning/15 text-warning",
                          )}>
                            {s.sagAuto ? "auto sag" : "manual sag"}
                          </span>
                          {s._manualEdit && <span className="text-[9px] px-1 rounded bg-primary/15 text-primary">edited</span>}
                          {s._autoGenerated && !s._manualEdit && <span className="text-[9px] px-1 rounded bg-muted text-muted-foreground">auto</span>}
                        </button>
                        <Button size="icon" variant="ghost" title="Swipe Out Conductor" aria-label={`Swipe Out Conductor ${s.id}`} onClick={() => swipeConductors(s.id)}><ArrowLeftRight className="size-3" /></Button>
                        <button onClick={(e) => { e.stopPropagation(); setSpans((prev) => prev.filter((x) => x.id !== s.id)); if (selectedSpanId === s.id) setSelectedSpanId(null); if (secondarySpanId === s.id) setSecondarySpanId(null); }} className="text-destructive"><Trash2 className="w-3 h-3" /></button>
                      </li></ContextMenuTrigger><ContextMenuContent>
                        <ContextMenuItem onSelect={() => setSpanSagMode(s.id, s.sagAuto ? "manual" : "auto")}>
                          {s.sagAuto ? "Switch to Manual Sag Override" : "Enable Auto Sag (NESC Catenary)"}
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => swipeConductors(s.id)}>Swipe Out Cable (Reverse Pin Mapping)</ContextMenuItem>
                        <ContextMenuItem onSelect={() => swipeConductors(s.id, "cycle")}>Cycle Pins Forward</ContextMenuItem>
                        <ContextMenuItem onSelect={() => alignArms([s.fromPoleId, s.toPoleId])}>Align Crossarms on Both Poles</ContextMenuItem>
                      </ContextMenuContent></ContextMenu>
                    );
                  })}
                </ul>
              </>
            )}

          </>,
          "street-view": <>
{streetViewOn ? <>               <StreetViewPanel poles={poles} spans={spans} activePoleId={activePoleId} onCapture={(c) => {
                const letter = String.fromCharCode(65 + (poles.length % 26));
                const p = initPole(c.poleTag || letter, poles.length * 200);
                p.type = c.type; p.gpsLat = c.lat; p.gpsLng = c.lng;
                p.locationStatus = c.locationStatus; p.poleTag = c.poleTag || undefined;
                p.inspectionStatus = c.inspectionStatus; p.inspectionNotes = c.inspectionNotes || undefined;
                p.streetViewCapture = c.capture;
                setPoles((prev) => syncPoleLayoutFromGps([...prev, p]));
                setActivePoleId(p.id);
                toast.success(`Pole ${p.label} saved from Street View (${c.locationStatus} location).`);
              }} placedKey={svPlacedKey} onSelectPole={(id) => { setActivePoleId(id); setSelectedPoleIds([id]); }} onPlaceHere={(m) => setCoordPrompt({ type: "wood", lidar: m.lidar, sv: { lat: m.lat, lng: m.lng, capture: m.capture } })} />
 </> : <Button variant="outline" size="sm" onClick={() => setStreetViewOn(true)}>Enable Street View</Button>}
          </>,
          "point-cloud": <>
            <PointCloudPanel poles={poles} spans={spans} surface={pcSurface} onSurface={setPcSurface} onSetPoles={setPoles} selectedPoleIds={selectedPoleIds} projectCrs={userCrs} onCoordinateSystem={() => setCrsDialogOpen(true)} analysis={pcAnalysis}
              onApplyElevations={(m) => { setPoles((prev) => prev.map((p) => m[p.id] ? { ...p, groundElevation_ft: m[p.id].ft, elevationSource: "pointcloud", elevationDatum: m[p.id].datum, elevationUpdatedAt: new Date().toISOString() } : p)); toast.success(`Updated ${Object.keys(m).length} pole elevation(s) from the point cloud (NAVD88).`); }} />

          </>,
          "camera": <>
<CameraToolbar docked poles={poles} activePoleId={activePoleId} selectedPoleIds={selectedPoleIds} onSelectPole={(id) => { setActivePoleId(id); setSelectedPoleIds([id]); }} />          {/* Background switcher (3D only) */}
          <CadAppearancePanel settings={appearance.settings} colors={appearance.colors} onChange={appearance.setSettings} />


          </>,
          "downloads": <>
<LidarDownloadsPanel docked projectId={projectId} />
          </>,
          "viewport": <>
<div className="relative h-full w-full overflow-hidden bg-background" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
          {/* View mode controls live only in the ribbon's "View" section below. */}
          {viewMode === "profile" ? (
            <PlanProfileView
              terrainAnalysis={pcAnalysis}
              poles={poles}
              spans={spans}
              planFeatures={planFeatures}
              projectId={projectId}
              projectName={project?.name ?? undefined}
              selectedPoleId={activePoleId}
              onSelectPole={(id) => { if (id) setActivePoleId(id); setSelectedPoleIds(id ? [id] : []); }}
              onRenamePole={(id, label) => setPoles(prev => renamePole(prev, id, label))}
            />
          ) : viewMode === "3d" ? (
            <>
            <Canvas shadows frameloop="demand" onContextMenu={e => e.preventDefault()} camera={{ position: [30, 30, 40], fov: 40, near: 0.1, far: 3000 }} className="!absolute inset-0">
              <StructureCapture />
              <Suspense fallback={null}>
                <Scene
                  poles={poles} spans={spans} selectedId={selectedId} selectedSpanId={selectedSpanId}
                  onPickSpan={id => { selectSpan(id, false); showFloatingPanel("properties"); }}
                  activePoleId={activePoleId} bgColor={bgColor}
                  appearance={appearance}
                  onHeading={(id, degrees) => setPoles(prev => prev.map(p => p.id === id ? applyPolePropertyPatch(p, { headingDeg: normalizePoleHeading(degrees) }) : p))}
                  selectedPoleIds={selectedPoleIds}
                  plsScene={plsScene}
                  plsVisibleTypes={plsModel ? (plsVisibleTypes as Set<string>) : null}
                  plsSelectedId={plsSelectedId}
                  pcResults={pcAnalysis?.spans}


                  onPickPole={(id, additive) => {
                    setActivePoleId(id);
                    setSelectedId(null); setSelectedSpanId(null); setSecondarySpanId(null);
                    showFloatingPanel("pole-properties");
                    setSelectedPoleIds((prev) => {
                      if (!additive) return prev.length === 1 && prev[0] === id ? [] : [id];
                      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
                    });
                  }}
                  onPickAttachment={(poleId, attachmentId) => {
                    setActivePoleId(poleId);
                    setSelectedPoleIds([]);
                    setSelectedId(attachmentId); setSelectedSpanId(null); setSecondarySpanId(null);
                    showFloatingPanel("properties");
                  }}
                  onMoveInsulator={(poleId, attachmentId, offsetX_ft, done) => {
                    if (done) { toast.success("Insulator placed"); return; }
                    setActivePoleId(poleId);
                    setSelectedId(attachmentId);
                    setPoles((prev) => prev.map((p) => p.id !== poleId ? p : {
                      ...p,
                      attachments: p.attachments.map((x) => x.id !== attachmentId || isInsulatorPositionLocked(x) ? x : {
                        ...x, props: { ...x.props, offsetX_ft },
                      }),
                    }));
                  }}
                />
              </Suspense>
            </Canvas>
            <PoleContextMenu
              designPoles={poles.map((p) => ({ id: p.id, label: p.label, x: p.layoutX_ft, z: p.layoutZ_ft ?? 0 }))}
              onAddNew={(pt) => {
                const lp = lidarPlacement(pt);
                if (!lp) { toast.error("The point cloud is not positioned in the design yet, so the pole location can't be worked out."); return; }
                setCoordPrompt({ type: "wood", lidar: lp });
              }}
              onEdit={(id) => { const p = poles.find((x) => x.id === id); if (!p) return; setActivePoleId(id); setSelectedPoleIds([id]); setCoordPrompt({ type: p.type, editId: id }); }}
              onRemoveDesign={(id) => { removePole(id); toast.success("Pole removed — LiDAR points unchanged"); }}
            />
            </>
          ) : (
            <div className="absolute inset-0 flex">
              <div className={cn("h-full", showMap2D ? "flex-1" : "w-full")}>
                {sub2dMode === "plan" ? (
                  <PlanEditor2D
                    poles={poles}
                    spans={spans}
                    activePoleId={activePoleId}
                    selectedSpanId={selectedSpanId}
                    crossedSpanIds={crossedIds}
                    features={planFeatures}
                    onFeaturesChange={setPlanFeatures}
                    onSelectPole={(id) => { setActivePoleId(id); setSelectedSpanId(null); }}
                    onSelectSpan={(id, additive) => {
                      if (id === null) { setSelectedSpanId(null); setSecondarySpanId(null); return; }
                      selectSpan(id, !!additive);
                    }}
                    onAutoFixCrossings={autoFixCrossingsNow}
                    onReassignEndpoint={(spanId, which, newPoleId) => {
                      const target = poles.find((p) => p.id === newPoleId);
                      if (!target) return;
                      const ep = listEndpoints(target.attachments)[0];
                      if (!ep) return toast.error("Target pole has no connection endpoint");
                      setSpans((prev) => prev.map((s) => s.id === spanId
                        ? {
                            ...s,
                            _manualEdit: true,
                            ...(which === "from"
                              ? { fromPoleId: newPoleId, fromRef: ep.id }
                              : { toPoleId: newPoleId, toRef: ep.id }),
                          }
                        : s));
                      toast.success(`Endpoint reassigned to ${target.label}`);
                    }}
                    onMovePole={(id, x, z) =>
                      setPoles((prev) => prev.map((p) => p.id === id ? applyPolePropertyPatch(p, { layoutX_ft: x, layoutZ_ft: z }) : p))
                    }
                    onRotatePole={(id, deg) =>
                      setPoles((prev) => prev.map((p) => p.id === id ? applyPolePropertyPatch(p, { headingDeg: deg }) : p))
                    }
                    onAddPole={(x, z) => {
                      const letter = String.fromCharCode(65 + poles.length);
                      const p = initPole(letter, x);
                      p.layoutZ_ft = z;
                      setPoles((prev) => [...prev, p]);
                      setActivePoleId(p.id);
                      toast.success(`${p.label} placed at (${x}, ${z}) ft`);
                    }}
                    onAddSpan={(fromId, toId) => {
                      const from = poles.find((p) => p.id === fromId);
                      const to = poles.find((p) => p.id === toId);
                      if (!from || !to) return;
                      const fromE = listEndpoints(from.attachments)[0];
                      const toE = listEndpoints(to.attachments)[0];
                      if (!fromE || !toE) return toast.error("Both poles need at least one connection endpoint");
                      const dx = (to.layoutX_ft - from.layoutX_ft);
                      const dz = (to.layoutZ_ft ?? 0) - (from.layoutZ_ft ?? 0);
                      const s: Span = {
                        id: uid(), fromPoleId: fromId, toPoleId: toId,
                        fromRef: fromE.id, toRef: toE.id,
                        conductorType: "primary", size: "336 ACSR",
                        sag_ft: 2, tension_lb: 2500,
                        span_ft: Math.round(Math.hypot(dx, dz)),
                        color: conductorColor("336 ACSR"),
                        sagAuto: true,
                      };
                      setSpans((prev) => [...prev, s]);
                      toast.success(`Span ${from.label} → ${to.label} created`);
                    }}
                    onDeletePole={removePole}
                    onDeleteSpan={(id) => {
                      setSpans((prev) => prev.filter((s) => s.id !== id));
                      if (selectedSpanId === id) setSelectedSpanId(null);
                    }}
                  />
                ) : (
                  <View2D pole={activePole} attachments={activePole.attachments} selectedId={selectedId} onSelect={setSelectedId} />
                )}
              </div>
              {showMap2D && (
                <div className="w-[42%] border-l border-border p-3 overflow-y-auto bg-surface">
                  <GoogleMapPanel
                    poles={poles.map((p) => ({
                      id: p.id, label: p.label, lat: p.gpsLat, lng: p.gpsLng,
                      poleNumber: p.label, type: p.type, height_ft: p.height_ft,
                      status: p.poleClass, groundElevation_ft: p.groundElevation_ft,
                      elevationSource: p.elevationSource,
                    }))}
                    activePoleId={activePoleId}
                    onPickCoords={(id, c) => setPoles((prev) => prev.map((p) => p.id === id ? { ...p, gpsLat: c.lat, gpsLng: c.lng } : p))}
                    importedDataset={importedDataset}
                    plsVisibleTypes={plsModel ? (plsVisibleTypes as Set<string>) : null}
                    plsSelectedId={plsSelectedId}
                    onPlsSelect={setPlsSelectedId}
                  />
                  {plsModel && (
                    <div className="mt-2">
                      <PlsCaddPanel
                        model={plsModel}
                        visibleTypes={plsVisibleTypes}
                        onToggleType={(t) => setPlsVisibleTypes((prev) => {
                          const next = new Set(prev);
                          if (next.has(t)) next.delete(t); else next.add(t);
                          return next;
                        })}
                        selectedAssetId={plsSelectedId}
                        onSelectAsset={setPlsSelectedId}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="absolute bottom-3 right-3 text-[10px] text-muted-foreground bg-surface/80 backdrop-blur rounded px-2 py-1 border border-border">
            {viewMode === "3d" ? "3D View" : "2D View"}
          </div>

          {(selectedSpan || selected?.kind === "crossarm" || selected?.kind === "insulator") && (
            <div className="absolute top-3 left-3 z-20 flex flex-wrap max-w-[calc(100%-1.5rem)] gap-1 border border-border bg-surface/95 p-1 shadow-elevation-1 rounded-md">
              {selectedSpan ? <>
                <div className="flex items-center gap-1.5 px-1.5 py-0.5 text-[11px] border-r border-border pr-2 mr-0.5">
                  <span className="font-medium text-muted-foreground">Sag {selectedSpan.sag_ft.toFixed(2)} ft</span>
                  <div className="inline-flex rounded-md border border-border overflow-hidden text-[10px] font-medium" role="group" aria-label="Span Sag Mode">
                    <button
                      type="button"
                      aria-pressed={selectedSpan.sagAuto === true}
                      onClick={() => setSpanSagMode(selectedSpan.id, "auto")}
                      className={cn("px-2 py-0.5 transition-colors", selectedSpan.sagAuto === true ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
                    >
                      Auto
                    </button>
                    <button
                      type="button"
                      aria-pressed={selectedSpan.sagAuto !== true}
                      onClick={() => setSpanSagMode(selectedSpan.id, "manual")}
                      className={cn("px-2 py-0.5 transition-colors border-l border-border", selectedSpan.sagAuto !== true ? "bg-warning text-warning-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
                    >
                      Manual
                    </button>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => swipeConductors(selectedSpan.id)}><ArrowLeftRight className="size-3" />Swipe Out Cables</Button>
                <Button size="sm" variant="ghost" onClick={() => swipeConductors(selectedSpan.id, "cycle")}><RefreshCw className="size-3" />Cycle Pins</Button>
                <Button size="sm" variant="ghost" onClick={() => alignArms([selectedSpan.fromPoleId, selectedSpan.toPoleId])}><RotateCcw className="size-3" />Align Both Poles</Button>
                <Button size="sm" variant="ghost" onClick={autoFixCrossingsNow}><Sparkles className="size-3" />Auto-Untangle</Button>
              </> : selected?.kind === "crossarm" ? (
                <Button size="sm" variant="outline" onClick={() => alignArms([activePoleId], selected.id)}><RotateCcw className="size-3" />Auto-Orient to Cables</Button>
              ) : selected?.kind === "insulator" && (
                <div className="flex items-center gap-2 px-1.5 py-0.5 text-[11px]">
                  <span className="font-medium">Position Lock</span>
                  <div className="inline-flex rounded-md border border-border overflow-hidden text-[10px] font-medium" role="group" aria-label="Insulator Position Lock">
                    <button
                      type="button"
                      aria-pressed={isInsulatorPositionLocked(selected)}
                      onClick={() => updateSelectedProp("lockPosition", 1)}
                      className={cn("px-2 py-0.5 transition-colors", isInsulatorPositionLocked(selected) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
                    >
                      ON
                    </button>
                    <button
                      type="button"
                      aria-pressed={!isInsulatorPositionLocked(selected)}
                      onClick={() => updateSelectedProp("lockPosition", 0)}
                      className={cn("px-2 py-0.5 transition-colors border-l border-border", !isInsulatorPositionLocked(selected) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
                    >
                      OFF
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {(photoRefs[activePoleId] ?? activePole.assets?.find((a) => a.kind === "image" && !a.attachmentId && a.dataUrl)?.dataUrl) && (
            <div className="absolute bottom-16 left-3 w-24 rounded-md border border-border bg-surface/95 backdrop-blur p-1 shadow-elevation-1">
              <img src={photoRefs[activePoleId] ?? activePole.assets?.find((a) => a.kind === "image" && !a.attachmentId && a.dataUrl)?.dataUrl} alt="Source photo" className="w-full h-24 object-cover rounded" />
              <div className="text-[9px] text-center text-muted-foreground mt-0.5">Source photo</div>
            </div>
          )}
</div>
          </>,
          "load-cases": <>
          <LoadCasePanel
            lat={activePole.gpsLat}
            lng={activePole.gpsLng}
            span={selectedSpan}
            caseId={nescDistrict}
            caseAuto={districtAuto}
            onCaseChange={(id, auto) => {
              setNescDistrict(id);
              setDistrictAuto(auto);
              setLoadCase(loadCaseForDistrict(id));
            }}
            onApply={(payload) => {
              if (!selectedSpan) return;
              const applied = applySpanSagFromLoadCase(selectedSpan, payload);
              if (!applied.ok) return toast.error(applied.error);
              updateSpan(applied.patch);
              toast.success(
                payload.sagAuto
                  ? `Applied NESC ${nescDistrict} auto sag ${payload.sag_ft} ft · ${payload.tension_lb.toLocaleString()} lb`
                  : `Applied manual sag override ${payload.sag_ft} ft · ${payload.tension_lb.toLocaleString()} lb`,
              );
            }}
            onReportChange={setLoadCaseReport}
          />


          </>,
          "analysis": <>
          {poles.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2 py-1.5 text-xs">
              <span className="font-medium text-muted-foreground">Analysis Scope</span>
              <div className="inline-flex rounded border border-border bg-background p-0.5">
                <button type="button" onClick={() => setAnalysisScope("selected")} className={cn("rounded px-2 py-0.5 text-[11px] font-medium transition-colors", analysisScope === "selected" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                  {analysisTargetIds.length === 1 && analysisPole.id !== "empty-selection" ? `Selected: ${analysisPole.label}` : `Selected (${analysisTargetIds.length})`}
                </button>
                <button type="button" onClick={() => setAnalysisScope("all")} className={cn("rounded px-2 py-0.5 text-[11px] font-medium transition-colors", analysisScope === "all" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                  All Poles ({poles.length})
                </button>
              </div>
            </div>
          )}
          {analysisPole && analysisPole.id !== "empty-selection" && <div id="pole-design-checks"><PoleDesignPanel pole={analysisPole} spans={spans} poles={poles} district={nescDistrict === "light" ? "light" : nescDistrict === "heavy" ? "heavy" : "medium"} grade={constructionGrade} /></div>}
          <ExportAnalysisPanel poles={poles} spans={spans} opts={{ district: nescDistrict === 'heavy' ? 'heavy' : nescDistrict === 'light' ? 'light' : 'medium', grade: constructionGrade }} session={exportAudit} scopePoleIds={analysisScopeIds} scopeLabel={analysisScopeLabel} onSession={setExportAudit} onChange={(nextPoles, nextSpans) => { setPoles(nextPoles); setSpans(nextSpans); }} />
          <LineAnalysisPanel poles={analysisPoles} allPoles={poles} spans={spans} opts={{ district: nescDistrict === 'heavy' ? 'heavy' : nescDistrict === 'light' ? 'light' : 'medium', grade: constructionGrade }} scopeLabel={analysisScopeLabel} onSelect={({ poleId, attachmentId, spanId }) => {
            setActivePoleId(poleId); setSelectedPoleIds([poleId]); setSelectedId(attachmentId ?? null); setSelectedSpanId(spanId ?? null); setViewMode('3d');
            requestAnimationFrame(() => cameraCommand({ kind: 'focus', poleId }));
          }} />
          <div className="border-t border-border pt-4">
            {/* Analysis panel */}
            <AnalysisPanel poleLabel={analysisPole.id !== "empty-selection" ? analysisPole.label : undefined} findings={findings} concurrent={concurrent} criRows={criRows} onAutoFix={autoFix} onRun={() => runAnalysis()} />
          </div>




          </>,
          "properties": <>
          {selectedSpan && (
            <div className="border-t border-border pt-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Conductor / Span</h3>
                <button onClick={() => setSelectedSpanId(null)} className="text-[11px] text-muted-foreground hover:text-foreground">Close</button>
              </div>
              <div className="flex flex-wrap gap-1 mb-2">
                <Button size="sm" variant="outline" onClick={() => swipeConductors(selectedSpan.id)}><ArrowLeftRight className="size-3" />Mirror Pins</Button>
                <Button size="sm" variant="outline" onClick={() => swipeConductors(selectedSpan.id, "cycle")}><RefreshCw className="size-3" />Cycle Pins</Button>
                <Button size="sm" variant="ghost" onClick={() => alignArms([selectedSpan.fromPoleId, selectedSpan.toPoleId])}>Align Crossarms</Button>
              </div>
              <SpanEditor
                span={selectedSpan}
                poles={poles}
                allEndpoints={allEndpoints}
                caseId={activeCaseId}
                customLoadCase={activeCustomLoadCase}
                onChange={updateSpan}
                onSagModeChange={(mode) => setSpanSagMode(selectedSpan.id, mode)}
                onDelete={() => { setSpans((prev) => prev.filter((x) => x.id !== selectedSpan.id)); setSelectedSpanId(null); }}
              />
            </div>
          )}

          <div className="border-t border-border pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Properties</h3>
            {!selected ? (
              <p className="text-sm text-muted-foreground">Select an attachment or a span to edit its properties.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold">{selected.name}</div>
                    <div className="text-[11px] text-muted-foreground capitalize">{selected.kind}</div>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => duplicateEquipmentNow(selected.id)} title="Duplicate equipment (Ctrl+D)" aria-label="Duplicate equipment" className="p-1.5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
                      <CopyPlus className="w-4 h-4" />
                    </button>
                    <button onClick={() => copyEquipmentNow(selected.id)} title="Copy equipment (Ctrl+C)" aria-label="Copy equipment" className="p-1.5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
                      <Copy className="w-4 h-4" />
                    </button>
                    <button onClick={() => setTransferTarget({ entity: "equipment", poleId: activePole.id, attachmentIds: [selected.id], initialOp: "move" })} title="Copy or Move equipment to another pole or project" aria-label="Move or copy equipment" className="p-1.5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
                      <Move className="w-4 h-4" />
                    </button>
                    <button onClick={deleteSelected} className="p-1.5 rounded-md text-destructive hover:bg-destructive/10" aria-label="Delete equipment">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <Field label="Height below Pole Top (ft)">
                  <input type="number" step={SNAP} min={0} max={above}
                    value={selected.heightFromTop}
                    onChange={(e) => updateSelected({ heightFromTop: snap(Math.max(0, Math.min(above, +e.target.value))) })}
                    className={inputCx} />
                </Field>

                {selected.kind === "crossarm" && (
                  <div className="space-y-2">
                    <label className="flex gap-2 items-center text-xs"><input type="checkbox" checked={!Number(selected.props._manualRotation) && String(selected.props.autoAlignWithConductors ?? 1) !== "0"} onChange={e => updateSelectedProp("autoAlignWithConductors", e.target.checked ? 1 : 0)} />Auto-align with connected conductors</label>
                    <div className="text-xs font-mono text-muted-foreground">{(() => { const r = crossarmAlignment(activePole, poles, spans, selected); return r.yaw === null ? r.reason : `Auto Yaw: ${r.yaw.toFixed(1)}° (${r.mode})`; })()}</div>
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="outline" onClick={() => alignArms([activePoleId], selected.id)}>Align Crossarm to Spans</Button>
                      <Button size="sm" variant="ghost" onClick={() => { const current = alignedAttachments(activePole, poles, spans).find(a => a.id === selected.id); updateSelected({ rotation_deg: (current?.rotation_deg ?? selected.rotation_deg) + 180 }); }}><ArrowLeftRight className="size-3" />Flip Face</Button>
                    </div>
                  </div>
                )}
                {/* Rotation controls for all */}
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Rotation°"><input type="number" step={1} value={selected.rotation_deg} onChange={(e) => updateSelected({ rotation_deg: +e.target.value })} className={inputCx} /></Field>
                  <Field label="Tilt°"><input type="number" step={1} value={selected.tilt_deg} onChange={(e) => updateSelected({ tilt_deg: +e.target.value })} className={inputCx} /></Field>
                  <Field label="Mount°"><input type="number" step={1} value={selected.mountingAngle_deg} onChange={(e) => updateSelected({ mountingAngle_deg: +e.target.value })} className={inputCx} /></Field>
                </div>

                {/* 360° rotation dial — the part spins about its own mounting
                    axis, so an insulator turns in place on the crossarm. */}
                <div className="space-y-1">
                  <input
                    type="range" min={0} max={360} step={1}
                    value={((selected.rotation_deg % 360) + 360) % 360}
                    onChange={(e) => updateSelected({ rotation_deg: +e.target.value })}
                    className="w-full accent-primary"
                  />
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>0°</span>
                    <span className="font-mono">{(((selected.rotation_deg % 360) + 360) % 360).toFixed(0)}° about its own axis</span>
                    <span>360°</span>
                  </div>
                </div>

                {/* Bolt pivot dial — an insulator swings around its mounting
                    bolt on the crossarm: FRONT -> TOP -> BACK -> BOTTOM. */}
                {selected.kind === "insulator" && (
                  <div className="space-y-1">
                    <input
                      type="range" min={0} max={360} step={1}
                      value={((selected.tilt_deg % 360) + 360) % 360}
                      onChange={(e) => updateSelected({ tilt_deg: +e.target.value })}
                      className="w-full accent-primary"
                    />
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>Front</span>
                      <span className="font-mono">
                        {(((selected.tilt_deg % 360) + 360) % 360).toFixed(0)}° around mounting bolt
                      </span>
                      <span>Front</span>
                    </div>
                  </div>
                )}


                <KindProps a={selected} onProp={updateSelectedProp} onName={(n) => updateSelected({ name: n })} endpoints={endpoints} allEndpoints={allEndpoints} allAttachments={activePole.attachments} poleId={activePole.id} poleLabel={activePole.label} />
                {!["guy", "conductor", "bolt", "ringbolt", "groundwire", "poletag"].includes(selected.kind) && <EngineeringAttributesPanel key={`${activePole.id}/${selected.id}`} poles={poles} spans={spans} poleId={activePole.id} attachmentId={selected.id} onSave={(nextPoles, nextSpans) => { setPoles(nextPoles); setSpans(nextSpans); }} />}
                <PoleAssetsSection title="Equipment Images & Documents" assets={activePole.assets ?? []} allPoleAssets={activePole.assets ?? []} attachmentId={selected.id} onChange={(assets) => updatePole({ assets })} />
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-border">
              <button onClick={() => updatePole({ attachments: [] })} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-destructive">
                <RotateCcw className="w-3.5 h-3.5" /> Clear attachments on {activePole.label}
              </button>
            </div>
          </div>

          </>,
        }}
        ribbon={{
          "Home": <><button onClick={() => { setMode("pole"); addPole(); }} className="px-3 py-1 text-xs font-medium rounded-md bg-primary text-primary-foreground">Create Pole</button>
          <button
            onClick={openLocalFile}
            title="Open a saved project file from a folder on your computer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Open Local File…
          </button>
          <button onClick={() => setNetworkOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Enterprise DXF + CSV network import">
            <Upload className="w-3.5 h-3.5" /> Network Import
          </button>
          <ExportPanel
            sourcePreserved={Boolean(ocalcSource)}
            crs={userCrs}
            symbolScale={dxfSettings.symbolScale}
            onPplx={exportPPLX}
            onOcalc={exportOcalcPPLX}
            onSpida={exportSPIDA}
            onBak={() => void exportBAK()}
            onPreviewPdf={openNescPdfPreview}
            onPdf={exportNescPdfFile}
            onJson={exportJSON}
            onDxf={exportDXF}
            onDwg={exportDWG}
            onDxfOptions={() => setDxfSettingsOpen(true)}
            onNetworkCsv={exportNetworkCsv}
            onNetworkDxf={exportNetworkDxf}
            onShp={exportSHP}
            onKmz={exportKMZ}
            onImageKmz={() => setImageKmzOpen(true)}
            onStub={exportStub}
            onAttribution={() => exportAttribution(poles, spans, loadCatalog())}
          />
          <button onClick={() => setPhotoOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent">
            <Camera className="w-3.5 h-3.5" /> Upload Photo
          </button>
          <button onClick={autoWireSpans} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Quick auto-wire between adjacent poles (phase-preserving)">
            <Link2 className="w-3.5 h-3.5" /> Quick Wire
          </button>
          <button onClick={() => setAutoFixOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Guided Auto Fix — pick poles, networks, and confirm before wiring">
            <Sparkles className="w-3.5 h-3.5" /> Auto Fix Wire
          </button>
          <button onClick={() => setAttrTableOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Attribute table — filter, multi-select and bulk edit pole attributes">
            <Table2 className="w-3.5 h-3.5" /> Attributes{selectedPoleIds.length ? ` (${selectedPoleIds.length})` : ""}
          </button>
          <button onClick={() => setClearanceOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Measure clearances (wire-to-ground, wire-to-wire, NESC PASS/FAIL)">
            <Ruler className="w-3.5 h-3.5" /> Clearance
          </button>
          <button onClick={() => setCatalogMatchOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Import, match and reuse engineering catalogs">
            <Table2 className="w-3.5 h-3.5" /> Catalogs
          </button>
          <div className="flex rounded-md border border-border overflow-hidden">
            <button onClick={() => selected ? copyEquipmentNow(selected.id) : copyPolesNow(targetPoleIds)} disabled={!selected && !targetPoleIds.length} title="Copy selected pole(s) or equipment (Ctrl+C)" className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-surface hover:bg-accent disabled:opacity-40">
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
            <button onClick={pasteClipboardNow} disabled={!hasClipboard} title="Paste copied pole(s) or equipment (Ctrl+V)" className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-surface hover:bg-accent border-l border-border disabled:opacity-40">
              <ClipboardPaste className="w-3.5 h-3.5" /> Paste
            </button>
            <button onClick={() => selected ? duplicateEquipmentNow(selected.id) : duplicatePolesNow(targetPoleIds, "Copy")} disabled={!selected && !targetPoleIds.length} title="Duplicate selected pole(s) or equipment (Ctrl+D)" className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-surface hover:bg-accent border-l border-border disabled:opacity-40">
              <CopyPlus className="w-3.5 h-3.5" /> Duplicate
            </button>
            <button onClick={() => selected ? setTransferTarget({ entity: "equipment", poleId: activePole.id, attachmentIds: [selected.id], initialOp: "move" }) : setTransferTarget({ entity: "poles", poleIds: targetPoleIds, initialOp: "move" })} disabled={!selected && !targetPoleIds.length} title="Copy, Move, or Clone across locations or projects" className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-surface hover:bg-accent border-l border-border disabled:opacity-40">
              <Move className="w-3.5 h-3.5" /> Move / Clone
            </button>
          </div>
          {/* Undo / Redo / Save session controls */}
          <div className="flex rounded-md border border-border overflow-hidden">
            <button
              onClick={history.undo}
              disabled={!history.canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="px-2 py-1 text-xs bg-surface hover:bg-accent disabled:opacity-40 disabled:hover:bg-surface"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={history.redo}
              disabled={!history.canRedo}
              title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
              aria-label="Redo"
              className="px-2 py-1 text-xs bg-surface hover:bg-accent border-l border-border disabled:opacity-40 disabled:hover:bg-surface"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            onClick={manualSave}
            disabled={persistence.state === "saving"}
            title="Save design (Ctrl+S)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent disabled:opacity-60"
          >
            {persistence.state === "saving"
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
              : <Save className="w-3.5 h-3.5" />} Save
          </button>

          <span
            className={cn(
              "text-[11px] px-2 py-0.5 rounded",
              persistence.state === "error" && "text-destructive bg-destructive/10",
              persistence.state === "dirty" && "text-warning bg-warning/10",
              persistence.state === "saving" && "text-muted-foreground",
              (persistence.state === "saved" || persistence.state === "idle") && "text-muted-foreground",
            )}
            title={persistence.error ?? undefined}
          >
            {persistence.state === "saving" ? "Saving…"
              : persistence.state === "dirty" ? "Unsaved changes"
              : persistence.state === "error" ? `Auto save failed — ${persistence.error ?? "retry"}`
              : persistence.state === "saved" ? `Saved${persistence.lastSavedAt ? ` ${new Date(persistence.lastSavedAt).toLocaleTimeString()}` : ""}`
              : projectId ? "Auto save on" : "Auto save on (local)"}
          </span>
          <button
            onClick={saveToLocalFolder}
            title={`Save As… — choose a folder and file name (${LOCAL_FILE_EXT}), Ctrl+Shift+S`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent"
          >
            <HardDrive className="w-3.5 h-3.5" /> Save As…
          </button>
          {localFileName && (
            <span className="text-[11px] text-muted-foreground max-w-[160px] truncate" title={localFileName}>{localFileName}</span>
          )}
</>,
          "GIS & LiDAR": <>          <button onClick={() => showFloatingPanel("point-cloud")} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Show the Point Clouds & Ground Elevation panel (LiDAR download, stored files, classes, ground snap)">
            <Mountain className="w-3.5 h-3.5" /> Point Clouds
          </button>
          <Button variant="outline" size="sm" disabled={!lidarCount || !!designTerrain.busy} onClick={() => { showFloatingPanel("point-cloud"); void recalculateTerrain(); }}><Mountain className="size-3.5" />Rebuild TIN</Button>
          <Button variant="outline" size="sm" onClick={() => showFloatingPanel("point-cloud")}>Terrain &amp; Layers</Button>
          <button onClick={() => setCrsDialogOpen(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Open Coordinate System Selection dialog (PROJ / EPSG registry & accuracy verification)">
            <Globe className="w-3.5 h-3.5" /> Coordinate System
          </button>
          <button onClick={() => { setViewMode("3d"); requestAnimationFrame(() => cameraCommand({ kind: "fit", scope: "ground", dir: "iso", visibleOnly: false })); }} disabled={!lidarCount} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent disabled:opacity-40" title={lidarCount ? "Move the view to the LiDAR data location (coordinates are not changed)" : "Load LiDAR data first"}>
            <Mountain className="w-3.5 h-3.5" /> Go to LiDAR Location
          </button>
          <button onClick={() => {
            setViewMode("3d");
            requestAnimationFrame(() => cameraCommand(activePoleId ? { kind: "focus", poleId: activePoleId } : { kind: "fit", scope: "poles" }));
          }} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border hover:bg-accent" title="Move the view back to the pole location (coordinates are not changed)">
            <MapPin className="w-3.5 h-3.5" /> Go to Pole Location
          </button>
          <button onClick={() => { const on = !streetViewOn; setStreetViewOn(on); if (on) setTimeout(() => showFloatingPanel("street-view"), 0); }}
            aria-pressed={streetViewOn}
            className={"inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border " + (streetViewOn ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent")}
            title="Google Street View panel — inspect and capture poles">
            <Camera className="w-3.5 h-3.5" /> Street View: {streetViewOn ? "ON" : "OFF"}
          </button>
</>,
          "Analysis": <><Button variant="outline" size="sm" onClick={() => { runAnalysis(); showFloatingPanel("analysis"); setTimeout(() => document.getElementById("pole-design-checks")?.scrollIntoView({ block: "start" }), 50); }}>Pole Design &amp; NESC Checks</Button><Button variant="outline" size="sm" onClick={() => showFloatingPanel("load-cases")}>Load cases</Button></>,
          "View": <>          <div className="w-px h-5 bg-border mx-1" />

          <div className="flex rounded-md border border-border overflow-hidden">
            <Button variant={viewMode === "3d" ? "default" : "ghost"} size="sm" aria-pressed={viewMode === "3d"} onClick={() => setViewMode("3d")} className="rounded-none">3D View</Button>
            <button onClick={() => setViewMode("2d")} className={cn("px-3 py-1 text-xs font-medium", viewMode === "2d" ? "bg-primary text-primary-foreground" : "bg-surface hover:bg-accent")}>2D</button>
            <button onClick={() => setViewMode("profile")} className={cn("px-3 py-1 text-xs font-medium", viewMode === "profile" ? "bg-primary text-primary-foreground" : "bg-surface hover:bg-accent")}>Plan &amp; Profile</button>
          </div>
          {viewMode === "2d" && (
            <>
              <div className="flex rounded-md border border-border overflow-hidden">
                <button onClick={() => setSub2dMode("plan")} className={cn("px-2 py-1 text-xs font-medium", sub2dMode === "plan" ? "bg-primary text-primary-foreground" : "bg-surface hover:bg-accent")}>Plan</button>
                <button onClick={() => setSub2dMode("elevation")} className={cn("px-2 py-1 text-xs font-medium", sub2dMode === "elevation" ? "bg-primary text-primary-foreground" : "bg-surface hover:bg-accent")}>Elevation</button>
              </div>
              <button onClick={() => setShowMap2D((v) => !v)} className={cn("px-2 py-1 text-xs rounded-md border", showMap2D ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>
                Map {showMap2D ? "ON" : "OFF"}
              </button>
            </>
          )}
          <div className="w-px h-5 bg-border mx-1" />
<Button variant="outline" size="sm" onClick={() => showFloatingPanel("camera")}>Camera &amp; background</Button></>,
        }}
        status={<><span>{poles.length} poles · {spans.length} spans</span><span>{userCrs}</span><span>{viewMode === "3d" ? "3D VIEW" : viewMode.toUpperCase()}</span>{designTerrain.busy && <span role="status">Updating terrain…</span>}{designTerrain.terrain?.tin && <span>TIN · {designTerrain.terrain.tin.triangles.length / 3} triangles · {designTerrain.settings.units}</span>}{designTerrain.hover && <span>Ground {designTerrain.hover.z == null ? "No coverage" : designTerrain.hover.z.toFixed(2)} {designTerrain.settings.units}</span>}</>}
      />
          <SaveAsCloudDialog
            open={cloudSaveAsOpen}
            onOpenChange={setCloudSaveAsOpen}
            currentName={project?.name ?? null}
            getDesign={() => ({ ...designSnapshot, savedAt: Date.now() })}
            onSaved={(p) => {
              restored.current = p.id;
              try { window.localStorage.setItem("pd:activeProject", p.id); } catch { /* ignore */ }
              setProjectId(p.id);
            }}
          />
      <PhotoUploadModal open={photoOpen} onClose={() => { photoSeq.current = 0; setPhotoOpen(false); }} onCreate={handlePhotoCreate} suggestedNumber={`POLE-${String(poles.length + 1).padStart(3, "0")}`} />
      <NetworkImportWizard open={networkOpen} defaultCrs={userCrs} onClose={() => setNetworkOpen(false)} onCommit={handleNetworkCommit} />
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={handleImported} />
      <CoordinateSystemDialog
        open={crsDialogOpen}
        initialCrs={projectCrs}
        projectCrsId={projectCrs?.id ?? userCrs}
        onClose={() => setCrsDialogOpen(false)}
        onConfirm={(cfg) => {
          setProjectCrs(cfg);
          toast.success(`Project coordinate system set to ${cfg.id} (${cfg.name})`);
        }}
      />
      <CatalogManager open={catalogOpen} onClose={() => setCatalogOpen(false)} />
      <CatalogMatchingDialog open={catalogMatchOpen} onClose={() => setCatalogMatchOpen(false)} poles={poles} spans={spans} />
      <AssetTransferDialog
        target={transferTarget}
        currentProjectId={projectId}
        poles={poles}
        spans={spans}
        onClose={() => setTransferTarget(null)}
        onApplyLocal={(nextPoles, nextSpans, focusPoleId, focusAttId) => {
          setPoles(nextPoles);
          setSpans(nextSpans);
          if (focusPoleId) setActivePoleId(focusPoleId);
          if (focusAttId !== undefined) setSelectedId(focusAttId);
          setSelectedPoleIds(focusPoleId ? [focusPoleId] : []);
        }}
      />

      <ImageKmzDialog open={imageKmzOpen} onClose={() => setImageKmzOpen(false)} poles={poles} spans={spans} />

      {dxfSettingsOpen ? (
        <div role="dialog" aria-modal="true" data-escape-modal="true" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setDxfSettingsOpen(false)}>
          <div className="bg-surface border border-border rounded-lg shadow-elevation-3 p-5 w-[420px] max-w-[95vw]" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold mb-1">DXF / DWG export options</h3>
            <p className="text-[11px] text-muted-foreground mb-4">
              Plan exports use the selected project CRS below and write matching AutoCAD units; symbol scale changes block/text visibility without moving pole coordinates.
            </p>

            <label className="block text-xs font-medium mb-1">DXF output CRS</label>
            <select
              value={userCrs}
              onChange={(e) => handleQuickCrsChange(e.target.value)}
              className="w-full mb-4 px-2 py-1.5 rounded-md border border-border bg-background text-xs"
            >
              {!CRS_OPTIONS.some((o) => o.code === userCrs) && (
                <optgroup label="Selected Project CRS">
                  <option value={userCrs}>{projectCrs?.id === userCrs ? `${projectCrs.id} — ${projectCrs.name}` : userCrs}</option>
                </optgroup>
              )}
              {Object.entries(
                CRS_OPTIONS.reduce<Record<string, typeof CRS_OPTIONS>>((acc, o) => {
                  (acc[o.category] ??= []).push(o); return acc;
                }, {}),
              ).map(([cat, opts]) => (
                <optgroup key={cat} label={cat}>
                  {opts.map((o) => (
                    <option key={o.code} value={o.code}>{o.code} — {o.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>

            <label className="block text-xs font-medium mb-1">Drawing units</label>
            <select
              value={dxfSettings.units}
              onChange={(e) => setDxfSettings((s) => ({ ...s, units: e.target.value as typeof s.units }))}
              className="w-full mb-4 px-2 py-1.5 rounded-md border border-border bg-background text-xs"
            >
              <option value="feet">Feet — $INSUNITS 2</option>
              <option value="us-feet">US survey feet — $INSUNITS 21</option>
              <option value="inches">Inches — $INSUNITS 1</option>
              <option value="meters">Meters — $INSUNITS 6</option>
              <option value="millimeters">Millimeters — $INSUNITS 4</option>
              <option value="degrees">Decimal degrees — $INSUNITS 0</option>
            </select>
            <div className="-mt-3 mb-4 text-[10px] text-muted-foreground">
              Coordinate-accurate plan DXF derives units from {userCrs}; this manual unit is used for schematic/elevation exports.
            </div>

            <label className="block text-xs font-medium mb-1">
              Global symbol scale: <span className="text-primary">×{dxfSettings.symbolScale.toFixed(2)}</span>
            </label>
            <input
              type="range" min={0.25} max={5} step={0.05}
              value={dxfSettings.symbolScale}
              onChange={(e) => setDxfSettings((s) => ({ ...s, symbolScale: Number(e.target.value) }))}
              className="w-full mb-1"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mb-4">
              <span>0.25× (dense sites)</span>
              <span>1× (default)</span>
              <span>5× (schematic)</span>
            </div>

            <div className="flex gap-2 justify-end pt-2 border-t border-border">
              <button
                onClick={() => setDxfSettings({ units: "feet", symbolScale: 1 })}
                className="px-3 py-1.5 rounded-md text-xs border border-border hover:bg-accent"
              >Reset</button>
              <button
                onClick={() => setDxfSettingsOpen(false)}
                className="px-3 py-1.5 rounded-md text-xs bg-primary text-primary-foreground hover:bg-primary-hover"
              >Done</button>
            </div>
          </div>
        </div>
      ) : null}

      <AttributeTable
        open={attrTableOpen}
        poles={poles}
        spans={spans}
        selectedIds={selectedPoleIds}
        onClose={() => setAttrTableOpen(false)}
        onSelectionChange={setSelectedPoleIds}
        onBulkUpdate={bulkUpdatePoles}
        onUpdateDesign={(nextPoles, nextSpans) => { setPoles(nextPoles); setSpans(nextSpans); }}
        onSelectFeature={(row) => { if (row.poleId) setActivePoleId(row.poleId); if (row.attachmentId) setSelectedId(row.attachmentId); if (row.tab === 'spans') setSelectedSpanId(row.id); }}
        onFocus={(id) => { setActivePoleId(id); setViewMode('3d'); cameraCommand({ kind: 'focus', poleId: id }); }}
      />

      <AutoFixWizard
        open={autoFixOpen}
        onClose={() => setAutoFixOpen(false)}
        poles={poles}
        spans={spans}
        uid={uid}
        colorForSize={conductorColor}
        onApply={(next, summary) => {
          setSpans(next);
          toast.success(summary);
        }}
      />
      <PdfPreviewModal
        open={pdfPreviewOpen}
        onClose={() => setPdfPreviewOpen(false)}
        build={buildNescReportBlob}
        watchKey={JSON.stringify({ lc: loadCaseReport, f: findings.length, c: concurrent?.length ?? 0, g: constructionGrade, s: soilClass })}
        fileName={`nesc-report-${Date.now()}.pdf`}
      />
      {clearanceOpen && (
        <ClearanceTool poles={poles} spans={spans} onClose={() => setClearanceOpen(false)} />
      )}

      <BoltPickerModal
        open={!!boltPicker}
        kindLabel={boltPicker?.kind === "ringbolt" ? "Ring Bolt" : "Bolt"}
        onSelect={(c) => boltPicker && finalizeBoltAdd(boltPicker.kind, c)}
        onCancel={() => setBoltPicker(null)}
      />
      <CoordPromptModal
        open={!!coordPrompt}
        defaultType={coordPrompt?.type ?? "wood"}
        nextLabel={`Pole ${String.fromCharCode(65 + poles.length)}`}
        onCancel={() => setCoordPrompt(null)}
        initialLat={coordPrompt?.sv ? coordPrompt.sv.lat : coordPrompt?.lidar ? coordPrompt.lidar.lat : coordPrompt?.editId ? poles.find((p) => p.id === coordPrompt.editId)?.gpsLat ?? null : null}
        initialLng={coordPrompt?.sv ? coordPrompt.sv.lng : coordPrompt?.lidar ? coordPrompt.lidar.lng : coordPrompt?.editId ? poles.find((p) => p.id === coordPrompt.editId)?.gpsLng ?? null : null}
        lidar={coordPrompt?.lidar ?? null}
        editLabel={coordPrompt?.editId ? poles.find((p) => p.id === coordPrompt.editId)?.label : undefined}
        onConfirm={(type, coords, plan, assembly) => {
          const lp = coordPrompt?.lidar ?? null; const editId = coordPrompt?.editId; const sv = coordPrompt?.sv;
          if (editId) {
            setPoles((prev) => syncPoleLayoutFromGps(prev.map((p) => (p.id === editId ? { ...p, type, gpsLat: coords?.lat ?? p.gpsLat, gpsLng: coords?.lng ?? p.gpsLng } : p))));
            setCoordPrompt(null); toast.success("Pole updated"); return;
          }
          if (lp || sv) {
            // One-shot guard: a second click on the dialog's confirm can't create a duplicate.
            if (placingRef.current) return;
            placingRef.current = true;
            setTimeout(() => { placingRef.current = false; }, 500);
            const now = new Date().toISOString();
            // LiDAR point → native position + measured base elevation; map/Street View only → lat/lng, no elevation.
            const extra = buildPlacementExtra(sv, lp, now);
            const ids = assembly
              ? createPolesFromAssemblies([{ ...assembly, type, gpsLat: coords?.lat, gpsLng: coords?.lng }], extra)
              : createPoleAt(coords, type, plan, extra);
            if (!ids.length) { placingRef.current = false; toast.error("No pole was created — check the pole details and try again."); return; }
            if (ids[0]) setSelectedPoleIds([ids[0]]);
            if (sv) setSvPlacedKey((k) => k + 1);
            pendingSaveRef.current = { ids, at: Date.now() };
            const toastId = toast.loading("Saving pole…");
            pendingSaveRef.current.toastId = toastId;
            if (lp) toast.message(`From LiDAR point X ${lp.X.toFixed(3)} Y ${lp.Y.toFixed(3)} Z ${lp.Z.toFixed(3)} ${lp.unit}`, { description: coords ? `${coords.lat.toFixed(7)}, ${coords.lng.toFixed(7)}` : "No latitude/longitude — placed from the native point cloud position" });
            else if (sv && !getPointCloudState().datasets.length) toast.message("No point cloud loaded — the pole is saved at its map-selected location without a LiDAR elevation.");
            return;
          }
          if (assembly) {
            createPolesFromAssemblies([
              { ...assembly, type, gpsLat: coords?.lat, gpsLng: coords?.lng },
            ]);
            return;
          }
          createPoleAt(coords, type, plan);
        }}
        onExtracted={(data, source, name) => { setCoordPrompt(null); setExtractionReview({ data, source, name }); }}
        onChooseTransmission={() => { setCoordPrompt(null); setTransmissionOpen(true); }}
      />
      <ExtractionReviewDialog
        open={!!extractionReview}
        source={extractionReview?.source ?? "pdf"}
        sourceName={extractionReview?.name}
        extraction={extractionReview?.data ?? null}
        onCancel={() => setExtractionReview(null)}
        onConfirm={createPolesFromAssemblies}
      />

      <TransmissionPoleDialog
        open={transmissionOpen}
        onClose={() => setTransmissionOpen(false)}
        defaultLabel={`Pole ${String.fromCharCode(65 + poles.length)}`}
        defaultLayoutX_ft={poles.length * 200}
        onGenerate={(pole) => {
          setPoles((prev) => [...prev, pole]);
          setActivePoleId(pole.id);
        }}
      />
    </div>
  );
}

// ---------- Analysis panel ----------
const SEVERITY_ORDER: Record<Finding["severity"], number> = { fail: 0, needs_review: 1, warn: 2, pass: 3 };

function AnalysisPanel({ poleLabel, findings, concurrent, criRows, onRun, onAutoFix }: { poleLabel?: string; findings: Finding[]; concurrent: ConcurrentRow[]; criRows: CriLoadCaseResult[]; onRun: () => void; onAutoFix: () => void }) {
  // The panel renders exactly what the engine returned — it never re-derives
  // a pass/fail decision of its own.
  const s = summarize(findings);
  const ordered = [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const overall = s.fails > 0 ? "FAIL" : s.needsReview > 0 ? "NEEDS REVIEW" : "PASS";
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">NESC 2023 Analysis{poleLabel ? ` · ${poleLabel}` : ""}</h3>
        {findings.length > 0 && (
          <span className={cn("text-[11px] font-semibold px-2 py-0.5 rounded",
            s.fails > 0 ? "bg-destructive/15 text-destructive"
            : s.needsReview > 0 ? "bg-warning/15 text-warning"
            : "bg-success/15 text-success")}>
            {overall}
            {s.fails ? ` · ${s.fails} fail` : ""}
            {s.needsReview ? ` · ${s.needsReview} review` : ""}
            {s.warns ? ` · ${s.warns} warn` : ""}
            {` · ${s.passes}/${s.total} pass`}
          </span>
        )}
      </div>
      {findings.length === 0 ? (
        <button onClick={onRun} className="w-full py-2 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary-hover">
          Run analysis
        </button>
      ) : (
        <>
          <ul className="space-y-1.5 max-h-64 overflow-y-auto">
            {ordered.map((f) => (
              <li key={f.id} className={cn("rounded-md border p-2 text-[11px]",
                f.severity === "fail" ? "border-destructive/40 bg-destructive/5"
                : f.severity === "warn" ? "border-warning/40 bg-warning/5"
                : f.severity === "needs_review" ? "border-warning/60 bg-warning/10"
                : "border-success/40 bg-success/5")}>
                <div className="flex items-center gap-1.5 font-semibold">
                  {f.severity === "fail" ? <XCircle className="w-3.5 h-3.5 text-destructive" />
                   : f.severity === "warn" ? <AlertTriangle className="w-3.5 h-3.5 text-warning" />
                   : f.severity === "needs_review" ? <HelpCircle className="w-3.5 h-3.5 text-warning" />
                   : <CheckCircle2 className="w-3.5 h-3.5 text-success" />}
                  {f.component} <span className="ml-auto text-muted-foreground font-normal">{f.rule}</span>
                </div>
                {f.severity === "needs_review" && (
                  <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide text-warning">Needs review — compliance not determined</div>
                )}
                <div className="mt-1 text-muted-foreground">{f.message}</div>
                {f.evaluation?.formula && (
                  <div className="mt-1 text-[9px] text-muted-foreground/80 font-mono">{f.evaluation.formula}</div>
                )}
                {f.recommendation && <div className="mt-1 text-foreground/80"><b>Fix:</b> {f.recommendation}</div>}
              </li>
            ))}
          </ul>

          <div className="flex gap-1.5 mt-2">
            <button onClick={onRun} className="flex-1 py-1.5 rounded-md border border-border text-xs hover:bg-accent">Re-run</button>
            {findings.some((f) => f.autoFixable) && (
              <button onClick={onAutoFix} className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary-hover">
                <Sparkles className="w-3.5 h-3.5" /> Auto-Fix
              </button>
            )}
          </div>
          {concurrent.length > 0 && (
            <div className="mt-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Concurrent Wind Analysis · NESC 250B / C / D
              </div>
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-[10px]">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left px-1.5 py-1">Rule</th>
                      <th className="text-left px-1.5 py-1">Wind</th>
                      <th className="text-right px-1.5 py-1">Ice"</th>
                      <th className="text-right px-1.5 py-1">Pole-H</th>
                      <th className="text-right px-1.5 py-1">Pole-V</th>
                      <th className="text-right px-1.5 py-1">Fram.</th>
                      <th className="text-right px-1.5 py-1">Guy</th>
                      <th className="text-center px-1.5 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {concurrent.map((r) => {
                      const pct = (v: number | null) => (v == null ? "—" : `${v}%`);
                      return (
                      <tr key={r.rule} className="border-t border-border" title={r.note}>
                        <td className="px-1.5 py-1 font-medium">{r.rule}</td>
                        <td className="px-1.5 py-1">{r.wind}</td>
                        <td className="px-1.5 py-1 text-right">{r.ice_in.toFixed(2)}</td>
                        <td className="px-1.5 py-1 text-right">{pct(r.poleH_pct)}</td>
                        <td className="px-1.5 py-1 text-right">{pct(r.poleV_pct)}</td>
                        <td className="px-1.5 py-1 text-right">{pct(r.framings_pct)}</td>
                        <td className="px-1.5 py-1 text-right">{pct(r.guying_pct)}</td>
                        <td className="px-1.5 py-1 text-center">
                          <span className={cn("px-1.5 py-0.5 rounded font-semibold",
                            r.status === "fail" ? "bg-destructive/15 text-destructive"
                            : r.status === "warn" || r.status === "needs_review" ? "bg-warning/15 text-warning"
                            : "bg-success/15 text-success")}>
                            {r.status === "fail" ? "RED" : r.status === "needs_review" ? "REV" : r.status === "warn" ? "YEL" : "GRN"}
                          </span>
                        </td>
                      </tr>
                      );
                    })}

                  </tbody>
                </table>
              </div>
              <div className="text-[9px] text-muted-foreground mt-1">
                Green &lt;90% · Yellow 90-99% · Red ≥100% (NESC utilization threshold)
              </div>
            </div>
          )}
          {criRows.length > 0 && (
            <div className="mt-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Criteria Load Cases · {CRI_METADATA.title}
              </div>
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-[10px]">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left px-1.5 py-1">Load case</th>
                      <th className="text-left px-1.5 py-1">Weather</th>
                      <th className="text-right px-1.5 py-1">Wind psf</th>
                      <th className="text-right px-1.5 py-1">Ice&quot;</th>
                      <th className="text-right px-1.5 py-1">LF V/W</th>
                      <th className="text-right px-1.5 py-1">SF</th>
                      <th className="text-right px-1.5 py-1">Util.</th>
                      <th className="text-center px-1.5 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {criRows.map((r) => (
                      <tr key={r.label} className="border-t border-border">
                        <td className="px-1.5 py-1 font-medium whitespace-nowrap">{r.label}</td>
                        <td className="px-1.5 py-1 whitespace-nowrap">{r.weatherCase}</td>
                        <td className="px-1.5 py-1 text-right">{r.wind_psf.toFixed(2)}</td>
                        <td className="px-1.5 py-1 text-right">{r.ice_in.toFixed(2)}</td>
                        <td className="px-1.5 py-1 text-right">{r.verticalLF}/{r.transverseWindLF}</td>
                        <td className="px-1.5 py-1 text-right">{r.strengthFactor}</td>
                        <td className="px-1.5 py-1 text-right">{r.utilization_pct}%</td>
                        <td className="px-1.5 py-1 text-center">
                          <span className={cn("px-1.5 py-0.5 rounded font-semibold",
                            r.status === "fail" ? "bg-destructive/15 text-destructive"
                            : r.status === "warn" ? "bg-warning/15 text-warning"
                            : "bg-success/15 text-success")}>
                            {r.status === "fail" ? "RED" : r.status === "warn" ? "YEL" : "GRN"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-[9px] text-muted-foreground mt-1">
                Rule 253 load factors · Rule 261 strength factors. Tension limits (Rule 261H1):{" "}
                {CRI_TENSION_LIMITS.map((t) => `${t.percentRTS}% ${t.label}`).join(" · ")}. Not valid above{" "}
                {CRI_METADATA.maxStructureHeight_ft} ft (Rules 250C/250D not applied).
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------- Pole position (coordinate entry only; no mouse dragging) ----------
function PolePositionFields({ poleId, x, y, onApply }: {
  poleId: string; x: number; y: number; onApply: (x: number, y: number) => void;
}) {
  const [xs, setXs] = useState(String(x));
  const [ys, setYs] = useState(String(y));
  useEffect(() => { setXs(String(x)); setYs(String(y)); }, [poleId, x, y]);
  const nx = Number(xs), ny = Number(ys);
  const valid = Number.isFinite(nx) && Number.isFinite(ny);
  const dirty = valid && (nx !== x || ny !== y);
  return (
    <div className="rounded-md border border-border p-2 space-y-2">
      <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
        <span>Pole ID</span><span className="truncate">{poleId}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Pole X location (ft)">
          <input type="number" step={0.01} value={xs} onChange={(e) => setXs(e.target.value)} className={inputCx} />
        </Field>
        <Field label="Pole Y location (ft)">
          <input type="number" step={0.01} value={ys} onChange={(e) => setYs(e.target.value)} className={inputCx} />
        </Field>
      </div>
      <button
        type="button"
        disabled={!dirty}
        onClick={() => onApply(nx, ny)}
        className={cn("w-full px-2 py-1.5 rounded-md text-[11px] font-medium",
          dirty ? "bg-primary text-primary-foreground hover:opacity-90" : "bg-muted text-muted-foreground cursor-not-allowed")}
      >
        Apply position
      </button>
      <p className="text-[10px] text-muted-foreground">
        Poles move only by exact coordinates — dragging is disabled. Only this pole moves.
      </p>
    </div>
  );
}

// ---------- Kind-specific fields ----------

function KindProps({ a, onProp, onName, endpoints, allEndpoints, allAttachments, poleId, poleLabel }: {
  a: Attachment; onProp: (k: string, v: string | number) => void; onName: (n: string) => void;
  endpoints: { id: string; label: string; phase?: string }[];
  allEndpoints: { poleId: string; label: string; ref: string }[];
  allAttachments: Attachment[];
  poleId?: string;
  poleLabel?: string;
}) {

  const p = a.props;
  switch (a.kind) {
    case "crossarm":
      return (
        <>
          <PartPicker category="crossarm" partId={String(p.partId ?? "")} onApply={(props, name) => { for (const [k, v] of Object.entries(props)) onProp(k, v); onName(name); }} />
          <Field label="Crossarm Type">
            <select value={String(p.armType || "Tangent")} onChange={(e) => {
              onProp("armType", e.target.value);
              onProp("phaseSpacing_in", e.target.value === "Dead-End" ? 40 : 30);
              onName(`${p.size_ft} ft ${e.target.value} Crossarm`);
            }} className={inputCx}>
              {CROSSARM_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Size (ft)">
              <select value={String(p.size_ft)} onChange={(e) => { onProp("size_ft", +e.target.value); onName(`${e.target.value} ft ${p.armType || "Tangent"} Crossarm`); }} className={inputCx}>
                {CROSSARM_SIZES.map((s) => <option key={s} value={s}>{s} ft</option>)}
              </select>
            </Field>
            <Field label="Mount Side">
              <select value={String(p.mountSide)} onChange={(e) => onProp("mountSide", e.target.value)} className={inputCx}>
                {MOUNT_SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Material">
              <select value={String(p.material)} onChange={(e) => onProp("material", e.target.value)} className={inputCx}>
                <option>Wood</option><option>Fiberglass</option><option>Steel</option>
              </select>
            </Field>
            <Field label={p.armSlots !== undefined ? "Insulator Slots" : "Insulator Qty"}>
              <input type="number" min={1} max={6}
                value={Number(p.armSlots !== undefined ? p.armSlots : p.insulatorQty)}
                onChange={(e) => {
                  const n = Math.max(1, +e.target.value);
                  if (p.armSlots !== undefined) onProp("armSlots", n); else onProp("insulatorQty", n);
                }}
                className={inputCx} />
            </Field>
            <Field label="Thickness (in)"><input type="number" step={0.25} value={p.thickness_in as number} onChange={(e) => onProp("thickness_in", +e.target.value)} className={inputCx} /></Field>
            <Field label="Phase Spacing (in)"><input type="number" value={p.phaseSpacing_in as number} onChange={(e) => onProp("phaseSpacing_in", +e.target.value)} className={inputCx} /></Field>
          </div>
          <label className="flex items-center gap-2 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={String(p.followRotation ?? 1) !== "0"}
              onChange={(e) => onProp("followRotation", e.target.checked ? 1 : 0)}
            />
            <span>Insulators follow crossarm rotation</span>
          </label>
          <div className="text-[10px] text-muted-foreground -mt-1">
            ON: the insulators swing with the arm and keep their spacing. OFF: only the arm
            rotates. Each insulator stays a separate, selectable object either way, and can
            override this in its own properties.
          </div>
        </>
      );
    case "insulator": {
      const unitCode = String(p.assemblyUnit ?? "");
      const unit = findAssemblyUnit(unitCode);
      const spec = findInsulatorSpec(String(p.type));
      const geo = resolveGeometry(p as Record<string, string | number>);

      const applyPatch = (patch: Record<string, string | number>) => {
        for (const [k, v] of Object.entries(patch)) onProp(k, v);
      };
      return (
        <>
          <PartPicker category="insulator" partId={String(p.partId ?? "")} onApply={(props, name) => { for (const [k, v] of Object.entries(props)) onProp(k, v); onName(name); }} />
          {/* Identity of THIS insulator only — never a combined arm summary. */}
          <div className="rounded-md border border-border bg-muted/40 px-2 py-1.5 space-y-0.5 text-[10px] font-mono">
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Insulator ID</span><span className="truncate">{a.id}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Pole</span><span className="truncate">{poleLabel ?? "—"}{poleId ? ` (${poleId})` : ""}</span></div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Crossarm ID</span>
              <span className="truncate">{String(p.crossarmId || "") || "— none —"}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Vertical position</span>
              <span>{a.heightFromTop.toFixed(2)} ft below top</span>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-2.5 py-1.5">
            <div>
              <div className="text-[11px] font-medium">Dimension Text Visibility</div>
              <div className="text-[10px] text-muted-foreground">
                {isInsulatorDimensionTextVisible(a) ? "Dimensions visible" : "Dimensions hidden"}
              </div>
            </div>
            <div className="inline-flex rounded-md border border-border overflow-hidden text-[10px] font-medium" role="group" aria-label="Dimension Text Visibility">
              <button
                type="button"
                aria-pressed={isInsulatorDimensionTextVisible(a)}
                onClick={() => onProp("showDimensionText", 1)}
                className={cn("px-2.5 py-1 transition-colors", isInsulatorDimensionTextVisible(a) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
              >
                ON
              </button>
              <button
                type="button"
                aria-pressed={!isInsulatorDimensionTextVisible(a)}
                onClick={() => onProp("showDimensionText", 0)}
                className={cn("px-2.5 py-1 transition-colors border-l border-border", !isInsulatorDimensionTextVisible(a) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
              >
                OFF
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-2.5 py-1.5">
            <div>
              <div className="text-[11px] font-medium">Position Lock</div>
              <div className="text-[10px] text-muted-foreground">
                {isInsulatorPositionLocked(a) ? "Locked — mouse drag disabled" : "Unlocked — drag along arm enabled"}
              </div>
            </div>
            <div className="inline-flex rounded-md border border-border overflow-hidden text-[10px] font-medium" role="group" aria-label="Position Lock">
              <button
                type="button"
                aria-pressed={isInsulatorPositionLocked(a)}
                onClick={() => onProp("lockPosition", 1)}
                className={cn("px-2.5 py-1 transition-colors", isInsulatorPositionLocked(a) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
              >
                ON
              </button>
              <button
                type="button"
                aria-pressed={!isInsulatorPositionLocked(a)}
                onClick={() => onProp("lockPosition", 0)}
                className={cn("px-2.5 py-1 transition-colors border-l border-border", !isInsulatorPositionLocked(a) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
              >
                OFF
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Condition / status">
              <select value={String(p.condition || "In service")} onChange={(e) => onProp("condition", e.target.value)} className={inputCx}>
                {["In service", "New", "Good", "Fair", "Damaged", "Cracked", "Contaminated", "Out of service", "Removed", "Proposed"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Phase">
              <input value={String(p.phase ?? "")} onChange={(e) => onProp("phase", e.target.value)} className={inputCx} />
            </Field>
          </div>
          <Field label="Type">
            <select
              value={String(p.type)}

              onChange={(e) => {
                // Type -> default unit + default spec. Everything stays editable.
                applyPatch({ profileKind: e.target.value === "Spool Insulator" ? "porcelain-spool" : "", partId: "", manufacturer: "", partSourceUrl: "" });
                applyPatch(propsForType(e.target.value));
                onName(e.target.value);
              }}
              className={inputCx}
            >
              {INSULATOR_TYPES.map((t) => <option key={t}>{t}</option>)}
              {!spec && <option value={String(p.type)}>{String(p.type)}</option>}
            </select>
          </Field>
          <Field label="Assembly Unit">
            <select
              value={unitCode}
              onChange={(e) => {
                const code = e.target.value;
                if (!code) { onProp("assemblyUnit", ""); return; } // no unit = normal drawing
                applyPatch({ profileKind: "", partId: "", manufacturer: "", partSourceUrl: "" });
                applyPatch(propsForUnit(code));
              }}
              className={inputCx}
            >
              <option value="">— none (standard drawing) —</option>
              {ASSEMBLY_UNITS.map((u) => (
                <option key={u.code} value={u.code}>{u.code} — {u.description}</option>
              ))}
              {unitCode && !unit && <option value={unitCode}>{unitCode} (custom)</option>}
            </select>
          </Field>
          <div className="text-[10px] text-muted-foreground -mt-1">
            {unit
              ? `${unit.phases}Φ · ${unit.insulatorQty} insulators · ${unit.mount}${unit.crossarm_ft ? ` · ${unit.crossarm_ft} ft arm` : ""}`
              : "No unit applied — drawing uses the standard insulator geometry."}
          </div>

          <Field label="Mount">
            <select value={String(p.mount)} onChange={(e) => onProp("mount", e.target.value)} className={inputCx}>
              <option value="pole-top">Pole top</option>
              <option value="pole-side">Pole side</option>
              <option value="crossarm">Crossarm</option>
            </select>
          </Field>
          {p.mount === "crossarm" && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Crossarm">
                <select value={String(p.crossarmId)} onChange={(e) => onProp("crossarmId", e.target.value)} className={inputCx}>
                  <option value="">— choose —</option>
                  {allAttachments.filter((x) => x.kind === "crossarm").map((x) => (
                    <option key={x.id} value={x.id}>{x.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Slot"><input type="number" min={0} value={p.slot as number} onChange={(e) => onProp("slot", Math.max(0, +e.target.value))} className={inputCx} /></Field>
            </div>
          )}
          {(() => {
            const onArm = p.mount === "crossarm";
            const arm = allAttachments.find((x) => x.kind === "crossarm" && x.id === String(p.crossarmId));
            const slotDefault = arm ? slotOffsetFt(arm, Math.max(0, Number(p.slot) || 0)) : 0;
            const raw = p.offsetX_ft;
            const manual = raw !== undefined && raw !== "" && raw !== null && Number.isFinite(Number(raw));
            const value = manual ? Number(raw) : slotDefault;
            return (
              <>
                <Field label="Horizontal distance from pole midpoint (ft)">
                  <input
                    type="number" step={0.1} value={Number(value.toFixed(3))}
                    disabled={!onArm}
                    onChange={(e) => onProp("offsetX_ft", e.target.value === "" ? "" : +e.target.value)}
                    className={cn(inputCx, !onArm && "bg-muted text-muted-foreground")}
                  />
                </Field>
                <div className="text-[10px] text-muted-foreground -mt-1 flex items-center gap-2">
                  <span>
                    Pole centerline = 0 · {value >= 0 ? "+" : "−"}{Math.abs(value).toFixed(2)} ft
                    {" "}({(value * 0.3048).toFixed(2)} m)
                    {onArm ? (manual ? " · manual" : " · from slot") : " · pole-mounted"}
                  </span>
                  {onArm && manual && (
                    <button className="underline" onClick={() => onProp("offsetX_ft", "")}>reset to slot</button>
                  )}
                </div>
                {onArm && (
                  <>
                    <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={followsArmRotation(a, arm)}
                        onChange={(e) => onProp("followArmRotation", e.target.checked ? 1 : 0)}
                      />
                      <span>Follow crossarm rotation</span>
                    </label>
                    <div className="text-[10px] text-muted-foreground -mt-1">
                      {followsArmRotation(a, arm)
                        ? "This insulator rotates with its crossarm and keeps its relative position."
                        : "This insulator holds its own position and orientation when the crossarm rotates."}
                    </div>
                  </>
                )}
              </>
            );
          })()}


          {p.mount === "pole-side" && (
            <Field label="Side">
              <select value={String(p.mountSide || "front")} onChange={(e) => onProp("mountSide", e.target.value)} className={inputCx}>
                {MOUNT_SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field label="Material">
              <select value={String(p.material)} onChange={(e) => onProp("material", e.target.value)} className={inputCx}>
                <option>Porcelain</option><option>Polymer</option><option>Glass</option>
              </select>
            </Field>
            <Field label="Voltage (kV)"><input type="number" value={p.voltageRating_kV as number} onChange={(e) => onProp("voltageRating_kV", +e.target.value)} className={inputCx} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Height (in)">
              <input type="number" min={0.5} step={0.25} value={Number(p.height_in ?? geo.height_in)}
                onChange={(e) => onProp("height_in", +e.target.value)} className={inputCx} />
            </Field>
            <Field label="Dia (in)">
              <input type="number" min={0.5} step={0.25} value={Number(p.diameter_in ?? geo.diameter_in)}
                onChange={(e) => onProp("diameter_in", +e.target.value)} className={inputCx} />
            </Field>
            <Field label="Sheds">
              <input type="number" min={0} max={12} value={Number(p.sheds ?? geo.sheds)}
                onChange={(e) => onProp("sheds", Math.max(0, +e.target.value))} className={inputCx} />
            </Field>
          </div>
          <Field label={p.strengthBasis ? `${String(p.strengthBasis)} (kN)` : "Strength (kN)"}>
            <input type="number" min={0} step={1} value={p.strength_kN === "" ? "" : Number(p.strength_kN ?? spec?.mechanicalStrength_kN ?? 0)}
              onChange={(e) => onProp("strength_kN", +e.target.value)} className={inputCx} />
          </Field>
        </>
      );
    }

    case "conductor":
      return (
        <>
          <Field label="Conductor Class">
            <select value={String(p.class)} onChange={(e) => {
              const cls = e.target.value as ConductorClass;
              onProp("class", cls);
              onProp("voltage_kV", CONDUCTOR_VOLTAGE[cls]);
              onName(`${p.size} ${cls}`);
            }} className={inputCx}>
              {CONDUCTOR_CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Size (conductor library)">
            <select
              value={String(p.size)}
              onChange={(e) => {
                const size = e.target.value;
                onProp("size", size);
                const custom = loadCustomCables().find((c) => c.name === size);
                if (custom) {
                  // Apply only values present in the user's datasheet file — never guessed.
                  if (custom.weight_lb_per_ft != null) onProp("weight_lb_per_ft", custom.weight_lb_per_ft);
                  if (custom.ratedStrength_lb != null) onProp("ratedStrength_lb", custom.ratedStrength_lb);
                  if (custom.diameter_in != null) onProp("diameter_in", custom.diameter_in);
                  if (custom.ampacity_A != null) onProp("ampacity_A", custom.ampacity_A);
                  onName(`${size} ${p.class}`);
                  return;
                }
                const spec = getConductorSpec(size);
                if (spec) {
                  // Auto-set color from library unless user has manually
                  // overridden it (tracked via _manualColor flag).
                  if (!p._manualColor) onProp("color", spec.color);
                  onProp("weight_lb_per_ft", spec.weight_lb_per_ft);
                  onProp("ratedStrength_lb", spec.ratedStrength_lb);
                  onProp("diameter_in", spec.diameter_in);
                  onProp("ampacity_A", spec.ampacity_A);
                  onProp("acResistance_ohm_per_ft", spec.acResistance_ohm_per_ft);
                }
                onName(`${size} ${p.class}`);
              }}
              className={inputCx}
            >
              <optgroup label="Standard (ASTM)">
              {CONDUCTOR_LIBRARY.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} · {c.codeWord} · {c.colorName}
                </option>
              ))}
              </optgroup>
              {(() => {
                const cc = typeof window === "undefined" ? [] : loadCustomCables();
                const names = new Set(CONDUCTOR_LIBRARY.map((c) => c.id));
                const list = cc.filter((c) => !names.has(c.name));
                if (!list.length && !cc.some((c) => c.name === String(p.size))) return null;
                return (
                  <optgroup label="Your cables (datasheet files)">
                    {list.map((c) => (
                      <option key={c.id} value={c.name}>{c.name}{c.codeWord ? ` · ${c.codeWord}` : ""}</option>
                    ))}
                  </optgroup>
                );
              })()}
            </select>
          </Field>
          <div className="text-[10px] text-muted-foreground -mt-1">
            {(() => {
              const s = getConductorSpec(String(p.size));
              if (!s) return null;
              return `${s.stranding} · ${s.weight_lb_per_ft} lb/ft · ${s.ratedStrength_lb} lb rated · Ø ${s.diameter_in}" · ${s.ampacity_A} A · ${s.acResistance_ohm_per_ft} Ω/ft`;
            })()}
          </div>
          <Field label="From (this pole)">
            <select value={String(p.fromRef)} onChange={(e) => onProp("fromRef", e.target.value)} className={inputCx}>
              <option value="">— choose —</option>
              {endpoints
                .filter((e) => !e.phase || !p.phase || e.phase === p.phase)
                .map((e) => <option key={e.id} value={e.id}>{e.label}{e.phase ? ` · Ph ${e.phase}` : ""}</option>)}
            </select>
          </Field>
          <Field label="To (this pole, optional)">
            <select value={String(p.toRef)} onChange={(e) => onProp("toRef", e.target.value)} className={inputCx}>
              <option value="">— open span —</option>
              {endpoints
                .filter((e) => !e.phase || !p.phase || e.phase === p.phase)
                .map((e) => <option key={e.id} value={e.id}>{e.label}{e.phase ? ` · Ph ${e.phase}` : ""}</option>)}
            </select>
          </Field>
          <p className="text-[10px] text-muted-foreground">Phase-matched: A↔A, B↔B, C↔C, N↔N. Endpoints without phase (guys, transformer bushings) are always shown.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Phase">
              <select value={String(p.phase)} onChange={(e) => onProp("phase", e.target.value)} className={inputCx}>
                {["A","B","C","N"].map((x) => <option key={x}>{x}</option>)}
              </select>
            </Field>
            <Field label="Voltage (kV)"><input type="number" step={0.1} value={p.voltage_kV as number} onChange={(e) => onProp("voltage_kV", +e.target.value)} className={inputCx} /></Field>
            <Field label="Sag (ft)"><input type="number" step={0.1} value={p.sag_ft as number} onChange={(e) => onProp("sag_ft", +e.target.value)} className={inputCx} /></Field>
            <Field label="Tension (lb)"><input type="number" step={50} value={p.tension_lb as number} onChange={(e) => onProp("tension_lb", +e.target.value)} className={inputCx} /></Field>
            <Field label="Span (ft)"><input type="number" step={10} value={p.span_ft as number} onChange={(e) => onProp("span_ft", +e.target.value)} className={inputCx} /></Field>
            <Field label="Dist below top (ft)"><input type="number" step={0.5} value={p.distanceBelowTop_ft as number} onChange={(e) => onProp("distanceBelowTop_ft", +e.target.value)} className={inputCx} /></Field>
            <Field label="Diameter (in)"><input type="number" step={0.01} value={(p.diameter_in as number) ?? 0} onChange={(e) => onProp("diameter_in", +e.target.value)} className={inputCx} /></Field>
            <Field label="Ampacity (A)"><input type="number" step={1} value={(p.ampacity_A as number) ?? 0} onChange={(e) => onProp("ampacity_A", +e.target.value)} className={inputCx} /></Field>
            <Field label="AC Resistance Ω/ft"><input type="number" step={0.0000001} value={(p.acResistance_ohm_per_ft as number) ?? 0} onChange={(e) => onProp("acResistance_ohm_per_ft", +e.target.value)} className={inputCx} /></Field>
            <Field label="Color">
              <input
                type="color"
                value={String(p.color)}
                onChange={(e) => { onProp("color", e.target.value); onProp("_manualColor", 1); }}
                className={cn(inputCx, "h-8 p-0.5")}
              />
            </Field>
          </div>
        </>
      );
    case "transformer":
      return (
        <>
          <Field label="KVA Rating">
            <select value={String(p.kva)} onChange={(e) => { onProp("kva", +e.target.value); onName(`${e.target.value} kVA Transformer`); }} className={inputCx}>
              {TRANSFORMER_KVA.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Mount Side">
              <select value={String(p.mountSide)} onChange={(e) => onProp("mountSide", e.target.value)} className={inputCx}>
                {MOUNT_SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Bushings"><input type="number" value={p.bushings as number} onChange={(e) => onProp("bushings", +e.target.value)} className={inputCx} /></Field>
            <Field label="Primary (V)"><input type="number" value={p.primaryVoltage_V as number} onChange={(e) => onProp("primaryVoltage_V", +e.target.value)} className={inputCx} /></Field>
            <Field label="Secondary (V)"><input type="number" value={p.secondaryVoltage_V as number} onChange={(e) => onProp("secondaryVoltage_V", +e.target.value)} className={inputCx} /></Field>
            <Field label="Weight (lb)"><input type="number" value={p.weight_lb as number} onChange={(e) => onProp("weight_lb", +e.target.value)} className={inputCx} /></Field>
          </div>
        </>
      );
    case "guy":
      return (
        <>
          <PartPicker category="guy" partId={String(p.partId ?? "")} onApply={(props, name) => { for (const [k, v] of Object.entries(props)) onProp(k, v); onName(name); }} />
          <p className="text-[10px] text-muted-foreground">Guy Assembly = Guy Wire + Anchor Rod + Ground Anchor as one connected component.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Lead Length (ft)"><input type="number" step={0.5} value={p.leadLength_ft as number} onChange={(e) => onProp("leadLength_ft", +e.target.value)} className={inputCx} /></Field>
            <Field label="Guy Angle°"><input type="number" value={p.angle_deg as number} onChange={(e) => onProp("angle_deg", +e.target.value)} className={inputCx} /></Field>
            <Field label="Direction°"><input type="number" value={p.direction_deg as number} onChange={(e) => onProp("direction_deg", +e.target.value)} className={inputCx} /></Field>
            <Field label="Offset (ft)"><input type="number" step={0.5} value={p.offset_ft as number} onChange={(e) => onProp("offset_ft", +e.target.value)} className={inputCx} /></Field>
            <Field label="Anchor Type">
              <select value={String(p.anchorType)} onChange={(e) => onProp("anchorType", e.target.value)} className={inputCx}>
                {optionsWithSelected(ANCHOR_TYPES, p.anchorType).map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Anchor Rod">
              <select value={String(p.anchorRodSize)} onChange={(e) => onProp("anchorRodSize", e.target.value)} className={inputCx}>
                {optionsWithSelected(ANCHOR_ROD_SIZES, p.anchorRodSize).map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Guy Wire">
              <select value={guySize(p)} onChange={(e) => onProp("guyWireSize", e.target.value)} className={inputCx}>
                {guyWireSizes(guySize(p)).map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Tension (lb)"><input type="number" step={50} value={p.tension_lb as number} onChange={(e) => onProp("tension_lb", +e.target.value)} className={inputCx} /></Field>
          </div>
        </>
      );
    case "poletag":
      return <div className="grid grid-cols-2 gap-2">
        <Field label="Pole number"><input value={String(p.text ?? "")} onChange={e => onProp("text", e.target.value)} className={inputCx} /></Field>
        <Field label="Circuit ID"><input value={String(p.circuitId ?? "")} onChange={e => onProp("circuitId", e.target.value)} className={inputCx} /></Field>
        <Field label="Owner utility code"><input value={String(p.ownerCode ?? "")} onChange={e => onProp("ownerCode", e.target.value)} className={inputCx} /></Field>
        <Field label="Fiber tag text"><input value={String(p.fiberText ?? "")} onChange={e => onProp("fiberText", e.target.value)} className={inputCx} /></Field>
        <Field label="Plate style"><select value={String(p.tagStyle ?? "horizontal")} onChange={e => onProp("tagStyle", e.target.value)} className={inputCx}><option value="horizontal">Circuit plate</option><option value="vertical">Vertical number strip</option><option value="fiber">Fiber warning plate</option></select></Field>
        <Field label="Mount Side"><select value={String(p.mountSide ?? "front")} onChange={e => onProp("mountSide", e.target.value)} className={inputCx}>{MOUNT_SIDES.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
      </div>;
    default:
      return (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Mount Side">
            <select value={String(p.mountSide || "front")} onChange={(e) => onProp("mountSide", e.target.value)} className={inputCx}>
              {MOUNT_SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          {"voltage_kV" in p && <Field label="Voltage (kV)"><input type="number" value={p.voltage_kV as number} onChange={(e) => onProp("voltage_kV", +e.target.value)} className={inputCx} /></Field>}
          {"size" in p && <Field label="Size"><input value={String(p.size)} onChange={(e) => onProp("size", e.target.value)} className={inputCx} /></Field>}
          {"text" in p && <Field label="Text"><input value={String(p.text)} onChange={(e) => onProp("text", e.target.value)} className={inputCx} /></Field>}
          {"wattage_W" in p && <Field label="Wattage (W)"><input type="number" value={p.wattage_W as number} onChange={(e) => onProp("wattage_W", +e.target.value)} className={inputCx} /></Field>}
          {"armLength_ft" in p && <Field label="Arm Length (ft)"><input type="number" step={0.5} value={p.armLength_ft as number} onChange={(e) => onProp("armLength_ft", +e.target.value)} className={inputCx} /></Field>}
          {"rating_A" in p && <Field label="Rating (A)"><input type="number" value={p.rating_A as number} onChange={(e) => onProp("rating_A", +e.target.value)} className={inputCx} /></Field>}
          {"kva" in p && <Field label="kVA"><input type="number" value={p.kva as number} onChange={(e) => onProp("kva", +e.target.value)} className={inputCx} /></Field>}
        </div>
      );
  }
}

const inputCx = "w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40";

function Field({ label, children, className }: { label: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="block text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">{label}</span>
      {children}
    </label>
  );
}

function initPole(letter: string, layoutX: number): PoleState {
  return {
    id: uid(),
    label: `Pole ${letter}`,
    type: "wood",
    height_ft: 40,
    poleClass: "Class 4",
    species: "SP",
    groundEmbed_ft: 6,
    layoutX_ft: layoutX,
    attachments: [],
  };
}

// ---------- Span (conductor) editor ----------
function SpanEditor({
  span, poles, allEndpoints, caseId, customLoadCase, onChange, onSagModeChange, onDelete,
}: {
  span: Span;
  poles: PoleState[];
  allEndpoints: { poleId: string; label: string; ref: string }[];
  caseId: LoadCaseId;
  customLoadCase?: LoadCaseSpec;
  onChange: (patch: Partial<Span>) => void;
  onSagModeChange: (mode: "auto" | "manual") => void;
  onDelete: () => void;
}) {
  const fromPole = poles.find((p) => p.id === span.fromPoleId);
  const toPole = poles.find((p) => p.id === span.toPoleId);
  const fromOpts = allEndpoints.filter((e) => e.poleId === span.fromPoleId);
  const toOpts = allEndpoints.filter((e) => e.poleId === span.toPoleId);
  const spec = getConductorSpec(span.size);
  const isAuto = span.sagAuto === true;
  const autoPreview = useMemo(
    () => computeSpanAutoSag(span, poles, { caseId, ...(customLoadCase ? { loadCase: customLoadCase } : {}) }),
    [span, poles, caseId, customLoadCase],
  );
  const [sagDraft, setSagDraft] = useState(String(span.sag_ft));
  const [tensionDraft, setTensionDraft] = useState(String(span.tension_lb));
  const [sagError, setSagError] = useState<string | null>(null);
  useEffect(() => {
    setSagDraft(String(span.sag_ft));
    setTensionDraft(String(span.tension_lb));
    setSagError(null);
  }, [span.id, span.sag_ft, span.tension_lb, isAuto]);

  const commitManualField = (field: "sag_ft" | "tension_lb", raw: string) => {
    if (field === "sag_ft") setSagDraft(raw);
    else setTensionDraft(raw);
    if (raw.trim() === "") {
      setSagError(field === "sag_ft" ? "Enter a sag of 0 ft or more." : "Enter a tension of 0 lb or more.");
      return;
    }
    const num = Number(raw);
    const res = buildManualSagOverridePatch(span, field === "sag_ft" ? { sag_ft: num } : { tension_lb: num });
    if (!res.ok) {
      setSagError(res.error);
      return;
    }
    setSagError(null);
    onChange(res.patch);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-semibold flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-full border border-border" style={{ background: span.color }} />
            {fromPole?.label} → {toPole?.label}
          </div>
          <div className="text-[11px] text-muted-foreground capitalize">{span.conductorType} · {span.size}</div>
        </div>
        <button onClick={onDelete} className="p-1.5 rounded-md text-destructive hover:bg-destructive/10">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label="From pole">
          <select value={span.fromPoleId} onChange={(e) => onChange({ fromPoleId: e.target.value })} className={inputCx}>
            {poles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Field label="To pole">
          <select value={span.toPoleId} onChange={(e) => onChange({ toPoleId: e.target.value })} className={inputCx}>
            {poles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Field label="From endpoint" className="col-span-2">
          <select value={span.fromRef} onChange={(e) => onChange({ fromRef: e.target.value })} className={inputCx}>
            <option value="">— select —</option>
            {fromOpts.map((e) => <option key={e.ref} value={e.ref}>{e.label}</option>)}
          </select>
        </Field>
        <Field label="To endpoint" className="col-span-2">
          <select value={span.toRef} onChange={(e) => onChange({ toRef: e.target.value })} className={inputCx}>
            <option value="">— select —</option>
            {toOpts.map((e) => <option key={e.ref} value={e.ref}>{e.label}</option>)}
          </select>
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label="Conductor type">
          <select value={span.conductorType} onChange={(e) => onChange({ conductorType: e.target.value as ConductorClass })} className={inputCx}>
            {(["primary","secondary","neutral","communication","transmission"] as ConductorClass[]).map((c) =>
              <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Size / conductor">
          <select
            value={span.size}
            onChange={(e) => {
              const size = e.target.value;
              onChange({ size, color: conductorColor(size, span.color) });
            }}
            className={inputCx}>
            {CONDUCTOR_IDS.map((id) => <option key={id} value={id}>{id}</option>)}
            {!CONDUCTOR_IDS.includes(span.size) && <option value={span.size}>{span.size} (custom)</option>}
          </select>
        </Field>
      </div>

      <div className="rounded-md border border-border bg-muted/30 p-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium">Sag Calculation</span>
          <div className="inline-flex rounded-md border border-border overflow-hidden text-[10px] font-medium" role="group" aria-label="Sag calculation mode">
            <button
              type="button"
              aria-pressed={isAuto}
              onClick={() => onSagModeChange("auto")}
              className={cn("px-2 py-0.5 transition-colors", isAuto ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
            >
              Auto (Catenary)
            </button>
            <button
              type="button"
              aria-pressed={!isAuto}
              onClick={() => onSagModeChange("manual")}
              className={cn("px-2 py-0.5 transition-colors border-l border-border", !isAuto ? "bg-warning text-warning-foreground" : "bg-background text-muted-foreground hover:bg-accent")}
            >
              Manual Override
            </button>
          </div>
        </div>

        <div className="text-[10px] text-muted-foreground leading-snug">
          {isAuto
            ? (span.sagBasis ?? "Sag and tension recalculate automatically from conductor weight, span length, NESC loading district, and temperature.")
            : (span.sagBasis ?? "Manual override active — automatic recalculation is paused for this span.")}
        </div>

        {!isAuto && autoPreview.ok && autoPreview.sag_ft != null && (
          <div className="flex items-center justify-between gap-2 rounded border border-border bg-background/80 px-2 py-1 text-[10px]">
            <span className="text-muted-foreground">
              Auto ref: <strong className="text-foreground">{autoPreview.sag_ft.toFixed(2)} ft</strong> · {autoPreview.tension_lb?.toLocaleString()} lb
            </span>
            <button
              type="button"
              onClick={() => onSagModeChange("auto")}
              className="text-primary font-medium hover:underline shrink-0"
            >
              Reset to Auto
            </button>
          </div>
        )}

        {isAuto && !autoPreview.ok && autoPreview.issues.length > 0 && (
          <div className="rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-[10px] text-destructive">
            {autoPreview.issues[0]?.message}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <Field label="Sag (ft)">
            <input
              type="number"
              step={0.1}
              min={0}
              value={sagDraft}
              disabled={isAuto}
              onChange={(e) => commitManualField("sag_ft", e.target.value)}
              className={cn(inputCx, isAuto && "bg-muted text-muted-foreground")}
            />
          </Field>
          <Field label="Tension (lb)">
            <input
              type="number"
              step={50}
              min={0}
              value={tensionDraft}
              disabled={isAuto}
              onChange={(e) => commitManualField("tension_lb", e.target.value)}
              className={cn(inputCx, isAuto && "bg-muted text-muted-foreground")}
            />
          </Field>
          <Field label="Span (ft)">
            <input
              type="number"
              step={0.5}
              min={0}
              value={span.span_ft}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0) onChange({ span_ft: v });
              }}
              className={inputCx}
            />
          </Field>
        </div>
        {sagError && <div className="text-[10px] text-destructive">{sagError}</div>}
      </div>


      <Field label="Color">
        <div className="flex items-center gap-2">
          <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(span.color) ? span.color : "#111827"}
            onChange={(e) => onChange({ color: e.target.value })}
            className="h-8 w-12 rounded border border-input bg-background" />
          <input type="text" value={span.color} onChange={(e) => onChange({ color: e.target.value })} className={inputCx} />
        </div>
      </Field>

      {spec && (
        <div className="rounded-md border border-border bg-background/50 p-2 text-[10px] text-muted-foreground grid grid-cols-2 gap-x-3 gap-y-0.5">
          <div>Code word</div><div className="text-foreground">{spec.codeWord}</div>
          <div>Weight (lb/ft)</div><div className="text-foreground">{spec.weight_lb_per_ft}</div>
          <div>Rated (lb)</div><div className="text-foreground">{spec.ratedStrength_lb.toLocaleString()}</div>
          <div>OD (in)</div><div className="text-foreground">{spec.diameter_in}</div>
          <div>Ampacity (A)</div><div className="text-foreground">{spec.ampacity_A}</div>
          <div>AC Ω/ft @50°C</div><div className="text-foreground">{spec.acResistance_ohm_per_ft}</div>
        </div>
      )}
    </div>
  );
}

// ---------- Coordinate Prompt Modal ----------
// Presents a two-step flow: (1) pick pole family — Distribution or
// Transmission — then (2) capture location. Transmission dispatches to
// the parametric Transmission Pole Generator.
export interface UnitPlacementPlan {
  unitCode: string;
  profile: UnitPlacementProfile;
  count: number;
  headingDeg: number;
  span_ft: number;
}

function CoordPromptModal({
  open, defaultType, nextLabel, onCancel, onConfirm, onExtracted, onChooseTransmission, initialLat = null, initialLng = null, lidar = null, editLabel,
}: {
  open: boolean;
  initialLat?: number | null; initialLng?: number | null; lidar?: LidarPlacement | null; editLabel?: string;
  defaultType: PoleType;
  nextLabel: string;
  onCancel: () => void;
  onConfirm: (
    type: PoleType,
    coords: { lat: number; lng: number } | null,
    plan: UnitPlacementPlan | null,
    assembly?: PoleAssemblyConfig | null,
  ) => void;
  onExtracted: (data: AssemblyExtraction, source: "pdf" | "photo", name: string) => void;
  onChooseTransmission: () => void;
}) {
  const families = useMemo(() => listDistributionFamilies(), []);
  const projectId = typeof window !== "undefined" ? window.localStorage.getItem("pd:activeProject") : null;

  const [family, setFamily] = useState<"distribution" | "transmission" | null>(null);
  const [type, setType] = useState<PoleType>(defaultType);
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Unit-driven placement (entirely optional — blank unit keeps the old flow).
  const [distId, setDistId] = useState<string>("");
  const [unitCode, setUnitCode] = useState<string>("");
  const [profile, setProfile] = useState<UnitPlacementProfile | null>(null);
  const [count, setCount] = useState("1");
  const [heading, setHeading] = useState("0");
  const [span, setSpan] = useState("");
  const [learning, setLearning] = useState(false);
  const [learnNotes, setLearnNotes] = useState<string[]>([]);

  // Creation mode: manual configuration, PDF drawing, or a site photograph.
  const [createMode, setCreateMode] = useState<"manual" | "pdf" | "photo">("manual");
  const [extracting, setExtracting] = useState(false);
  const [extractErr, setExtractErr] = useState<string | null>(null);
  // Manual framing (optional): phase configuration + dead-end arrangement.
  const [framingOn, setFramingOn] = useState(false);
  const [phases, setPhases] = useState<PhaseConfig>("three");
  const [neutral, setNeutral] = useState(true);
  const [deadEnd, setDeadEnd] = useState<DeadEndLayout>("none");
  const [armLen, setArmLen] = useState("");
  const [spacingIn, setSpacingIn] = useState("");

  useEffect(() => {
    if (!open) return;
    setFamily(null); setType(defaultType); setLat(""); setLng(""); setErr(null);
    setDistId(""); setUnitCode(""); setProfile(null);
    setCount("1"); setHeading("0"); setSpan(""); setLearnNotes([]);
    setCreateMode("manual"); setExtracting(false); setExtractErr(null);
    setFramingOn(false); setPhases("three"); setNeutral(true); setDeadEnd("none");
    setArmLen(""); setSpacingIn("");
    if (lidar || editLabel) setFamily("distribution");
    if (initialLat != null && initialLng != null) { setLat(initialLat.toFixed(8)); setLng(initialLng.toFixed(8)); }
  }, [open, defaultType]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selecting a unit resolves its rules (learned reference first, else default).
  useEffect(() => {
    if (!unitCode) { setProfile(null); setSpan(""); return; }
    const p = resolveProfile(unitCode, projectId);
    setProfile(p);
    if (p) { setSpan(String(p.span_ft)); setType(p.poleType); }
  }, [unitCode, projectId]);

  if (!open) return null;

  const units = families.find((f) => f.id === distId)?.units ?? [];
  const district = (() => {
    const la = parseFloat(lat), ln = parseFloat(lng);
    if (isNaN(la) || isNaN(ln)) return null;
    return detectNescDistrict(la, ln);
  })();

  function useGps() {
    if (!navigator.geolocation) { setErr("Geolocation not available"); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => { setLat(p.coords.latitude.toFixed(8)); setLng(p.coords.longitude.toFixed(8)); },
      (e) => setErr(e.message),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function learnFromPdf(file: File) {
    if (!unitCode) return;
    setLearning(true); setLearnNotes([]);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...Array.from(bytes.subarray(i, i + 0x8000)));
      const extraction = await extractFromPdf({ data: { filename: file.name, base64: btoa(s) } });
      const { profile: learned, notes } = learnProfileFromExtraction(unitCode, extraction);
      setLearnNotes(notes);
      if (learned) {
        saveUnitProfile(learned, projectId);
        setProfile(learned);
        setSpan(String(learned.span_ft));
        setType(learned.poleType);
        toast.success(`${unitCode}: placement rules learned from ${file.name}`);
      } else {
        toast.error("Nothing usable was recognised in that reference — unit defaults kept");
      }
    } catch (e) {
      toast.error(`Reference analysis failed: ${(e as Error).message}`);
    } finally {
      setLearning(false);
    }
  }

  async function runPdfExtraction(file: File) {
    setExtracting(true); setExtractErr(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + 0x8000)));
      const data = await extractPoleAssembliesFromPdf({ data: { filename: file.name, base64: btoa(bin) } });
      onExtracted(data, "pdf", file.name);
    } catch (e) {
      setExtractErr(`Could not read that PDF: ${(e as Error).message}`);
    } finally {
      setExtracting(false);
    }
  }

  async function runImageExtraction(file: File) {
    setExtracting(true); setExtractErr(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error("file could not be read"));
        r.readAsDataURL(file);
      });
      const data = await extractPoleAssemblyFromImage({ data: { imageDataUrl: dataUrl } });
      onExtracted(data, "photo", file.name);
    } catch (e) {
      setExtractErr(`Could not analyse that image: ${(e as Error).message}`);
    } finally {
      setExtracting(false);
    }
  }

  /** Manual framing -> an assembly config, or null when framing is off. */
  function buildManualAssembly(): PoleAssemblyConfig | null {
    if (!framingOn) return null;
    const cfg = emptyAssembly(nextLabel);
    cfg.type = type;
    if (profile) {
      cfg.height_ft = profile.poleHeight_ft;
      cfg.poleClass = profile.poleClass;
      cfg.groundEmbed_ft = profile.embed_ft;
    }
    cfg.phases = phases;
    cfg.neutral = neutral;
    cfg.deadEnd = deadEnd;
    if (unitCode) cfg.unitCode = unitCode;
    const framing = buildFraming({
      phases, neutral, deadEnd,
      crossarm_ft: Number(armLen) > 0 ? Number(armLen) : undefined,
      phaseSpacing_in: Number(spacingIn) > 0 ? Number(spacingIn) : undefined,
    });
    cfg.crossarms = framing.crossarms;
    cfg.insulators = framing.insulators;
    for (const k of ["type", "phases", "neutral", "deadEnd", "framing"]) cfg.provenance[k] = "manual";
    cfg.undetected = [];
    return cfg;
  }

  function buildPlan(): UnitPlacementPlan | null {
    if (!unitCode || !profile) return null;
    const n = Math.max(1, Math.round(Number(count) || 1));
    const sp = Number(span) > 0 ? Number(span) : profile.span_ft;
    return { unitCode, profile, count: n, headingDeg: Number(heading) || 0, span_ft: sp };
  }

  function submit(withCoords: boolean) {
    const assembly = buildManualAssembly();
    const plan = assembly ? null : buildPlan();
    if (!withCoords) return onConfirm(type, null, plan, assembly);
    const la = parseFloat(lat), ln = parseFloat(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln)) { setErr("Enter valid Latitude and Longitude"); return; }
    if (la < -90 || la > 90) { setErr(`Latitude ${la} is out of range (-90…+90). Did you swap X and Y?`); return; }
    if (ln < -180 || ln > 180) { setErr(`Longitude ${ln} is out of range (-180…+180). Did you swap X and Y?`); return; }
    // Coordinates are stored verbatim — no rounding — so the pole lands at the
    // exact real-world point and every export preserves full precision.
    onConfirm(type, { lat: la, lng: ln }, plan, assembly);
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 backdrop-blur-sm" onClick={onCancel}>
      <div className="w-[520px] max-w-[92vw] max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-surface shadow-elevation-2 p-5" onClick={(e) => e.stopPropagation()}>
        {family === null ? (
          <>
            <div className="mb-3">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">New Pole</div>
              <h3 className="text-base font-semibold">Choose a pole family</h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">Pick the class of structure to author. This determines geometry, hardware presets, and default clearances.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setFamily("distribution")}
                className="flex flex-col items-start gap-1 p-3 rounded-md border border-border hover:border-primary hover:bg-primary/5 text-left"
              >
                <div className="flex items-center gap-1.5 text-primary font-semibold text-sm"><Zap className="w-4 h-4" /> Distribution</div>
                <span className="text-[11px] text-muted-foreground">Wood / composite / steel distribution pole — cross-arms, insulators, transformers, secondary, communication.</span>
              </button>
              <button
                onClick={() => { setFamily("transmission"); onChooseTransmission(); }}
                className="flex flex-col items-start gap-1 p-3 rounded-md border border-border hover:border-primary hover:bg-primary/5 text-left"
              >
                <div className="flex items-center gap-1.5 text-primary font-semibold text-sm"><Sparkles className="w-4 h-4" /> Transmission</div>
                <span className="text-[11px] text-muted-foreground">H-frame, lattice, or monopole with bundled conductors, shield wire, and OPGW. Opens the AI-assisted generator.</span>
              </button>
            </div>
            <div className="flex items-center justify-end gap-2 mt-4">
              <button onClick={onCancel} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-accent">Cancel</button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between mb-3">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{editLabel ? `Edit pole ${editLabel}` : "New Distribution Pole"}</div>
                <h3 className="text-base font-semibold">Distribution, unit &amp; placement</h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">Choose the distribution and its construction unit. With a unit selected, poles are framed and spaced by that unit's rules — leave it blank to place a single pole exactly as before.</p>
              </div>
              <button onClick={() => setFamily(null)} className="text-[11px] text-primary hover:underline">← Change family</button>
            </div>

            {/* Creation mode: manual configuration, PDF drawing, or photo */}
            <div className="grid grid-cols-3 gap-1.5 mb-3">
              {([
                { id: "manual", label: "Manual configuration", hint: "Choose unit, framing & equipment yourself" },
                { id: "pdf", label: "Upload PDF", hint: "Read a dimensioned construction drawing" },
                { id: "photo", label: "Upload photo", hint: "Recreate an existing pole from an image" },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  onClick={() => setCreateMode(m.id)}
                  className={cn("p-2 rounded-md border text-left",
                    createMode === m.id ? "border-primary bg-primary/10" : "border-border hover:bg-accent")}
                >
                  <div className={cn("text-[11px] font-semibold", createMode === m.id && "text-primary")}>{m.label}</div>
                  <div className="text-[10px] text-muted-foreground leading-tight">{m.hint}</div>
                </button>
              ))}
            </div>

            {createMode !== "manual" ? (
              <div className="space-y-3">
                <div className="rounded-md border border-border p-3 text-[11px] text-muted-foreground">
                  {createMode === "pdf"
                    ? "The drawing is the source of truth: pole, crossarms, insulators and equipment are read with their dimensions, positions and orientation. Anything the drawing does not show is listed for you to confirm in the next step — no value is invented."
                    : "The photo is analysed for pole type, crossarm type, dead-end brackets, insulator arrangement and conductor count. You review and correct everything before the model is generated."}
                </div>
                <label className={cn("flex items-center justify-center gap-2 h-24 rounded-md border border-dashed border-border cursor-pointer text-xs hover:border-primary hover:bg-primary/5",
                  extracting && "opacity-60 pointer-events-none")}>
                  {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {extracting
                    ? (createMode === "pdf" ? "Reading drawing…" : "Analysing image…")
                    : (createMode === "pdf" ? "Choose a PDF drawing" : "Choose a pole photo")}
                  <input
                    type="file"
                    accept={createMode === "pdf" ? "application/pdf" : "image/*"}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      void (createMode === "pdf" ? runPdfExtraction(f) : runImageExtraction(f));
                    }}
                  />
                </label>
                {extractErr && <div className="text-[11px] text-destructive">{extractErr}</div>}
                <div className="flex items-center justify-end gap-2">
                  <button onClick={onCancel} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-accent">Cancel</button>
                </div>
              </div>
            ) : (
              <>
            <div className="mb-3 rounded-md border border-border p-2.5 space-y-2">
              <label className="flex items-center gap-2 text-[11px] font-medium">
                <input type="checkbox" checked={framingOn} onChange={(e) => setFramingOn(e.target.checked)} />
                Frame this pole automatically (phase configuration & dead-end)
              </label>
              {framingOn && (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Phases">
                      <select value={phases} onChange={(e) => setPhases(e.target.value as PhaseConfig)} className={inputCx}>
                        {PHASE_CONFIGS.map((pc) => <option key={pc.id} value={pc.id}>{pc.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Dead-end">
                      <select value={deadEnd} onChange={(e) => setDeadEnd(e.target.value as DeadEndLayout)} className={inputCx}>
                        {DEAD_END_LAYOUTS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Neutral">
                      <select value={neutral ? "yes" : "no"} onChange={(e) => setNeutral(e.target.value === "yes")} className={inputCx}>
                        <option value="yes">With neutral</option>
                        <option value="no">No neutral</option>
                      </select>
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Crossarm length (ft, blank = standard)">
                      <input value={armLen} onChange={(e) => setArmLen(e.target.value)} className={inputCx} inputMode="decimal" placeholder="auto" />
                    </Field>
                    <Field label="Phase spacing (in, blank = standard)">
                      <input value={spacingIn} onChange={(e) => setSpacingIn(e.target.value)} className={inputCx} inputMode="decimal" placeholder="auto" />
                    </Field>
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {DEAD_END_LAYOUTS.find((d) => d.id === deadEnd)?.description} Every arm and insulator stays editable after placement.
                  </div>
                </>
              )}
            </div>

            {/* Distribution + Unit */}
            <div className="grid grid-cols-2 gap-2 mb-3">
              <Field label="Distribution">
                <select value={distId} onChange={(e) => { setDistId(e.target.value); setUnitCode(""); }} className={inputCx}>
                  <option value="">— none (manual) —</option>
                  {families.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
              </Field>
              <Field label="Unit (editable)">
                <select value={unitCode} onChange={(e) => setUnitCode(e.target.value)} className={inputCx} disabled={!distId}>
                  <option value="">— none (default placement) —</option>
                  {units.map((u) => <option key={u.code} value={u.code}>{u.code} — {u.description}</option>)}
                </select>
              </Field>
            </div>

            {unitCode && profile && (
              <div className="mb-3 rounded-md border border-primary/30 bg-primary/5 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-primary">{unitCode} placement rules</span>
                  <span className="text-muted-foreground">
                    {profile.source === "reference" ? `learned from reference · ${profile.samples} sample(s)` : "unit default"}
                  </span>
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {profile.poleHeight_ft} ft {profile.poleClass} {profile.poleType} · {profile.embed_ft} ft embed · nominal span {profile.span_ft} ft · framing applied automatically.
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Poles to place">
                    <input value={count} onChange={(e) => setCount(e.target.value)} className={inputCx} inputMode="numeric" />
                  </Field>
                  <Field label="Span (ft)">
                    <input value={span} onChange={(e) => setSpan(e.target.value)} className={inputCx} inputMode="decimal" />
                  </Field>
                  <Field label="Bearing (°)">
                    <input value={heading} onChange={(e) => setHeading(e.target.value)} className={inputCx} inputMode="decimal" />
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <span className="px-2 py-1 rounded border border-border hover:bg-accent">{learning ? "Analysing…" : "Learn from reference PDF"}</span>
                  <input
                    type="file" accept="application/pdf" className="hidden" disabled={learning}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) void learnFromPdf(f); e.target.value = ""; }}
                  />
                  <span className="text-muted-foreground">Extracts spacing, height, class &amp; framing for {unitCode}</span>
                </label>
                {profile.source === "reference" && (
                  <button
                    onClick={() => { clearUnitProfile(unitCode, projectId); setProfile(defaultProfile(unitCode)); setLearnNotes([]); }}
                    className="text-[10px] text-primary hover:underline"
                  >
                    Reset {unitCode} to unit defaults
                  </button>
                )}
                {learnNotes.length > 0 && (
                  <ul className="text-[10px] text-muted-foreground list-disc pl-4 space-y-0.5">
                    {learnNotes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                )}
              </div>
            )}

            <div className="grid grid-cols-4 gap-2 mb-3">
              {POLE_TYPES.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  onClick={() => setType(id)}
                  className={cn("flex flex-col items-center gap-1 p-2 rounded-md border text-[11px]",
                    type === id ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent")}
                >
                  <Icon className="w-4 h-4" /> {label}
                </button>
              ))}
            </div>
            {lidar && (
              <div className="mb-2 rounded-md border border-border bg-muted/40 p-2 text-[11px] font-mono leading-tight">
                <div className="font-sans text-muted-foreground mb-0.5">Clicked LiDAR point · {lidar.dataset}</div>
                X {lidar.X.toFixed(3)} · Y {lidar.Y.toFixed(3)} · Z {lidar.Z.toFixed(3)} {lidar.unit}
                <div className="font-sans text-muted-foreground mt-0.5">{lidar.crsLabel} · base elevation {lidar.groundElevation_ft.toFixed(2)} ft ({lidar.verticalDatum})</div>
                {lidar.lat == null && <div className="font-sans text-destructive mt-0.5">Latitude/longitude can't be worked out from this coordinate system, so they are left blank. The pole is still placed at the clicked point.</div>}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="Latitude">
                <input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="37.7749" className={inputCx} inputMode="decimal" />
              </Field>
              <Field label="Longitude">
                <input value={lng} onChange={(e) => setLng(e.target.value)} placeholder="-122.4194" className={inputCx} inputMode="decimal" />
              </Field>
            </div>
            <button onClick={useGps} className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-primary hover:underline">
              <MapPin className="w-3.5 h-3.5" /> Use my current location
            </button>
            {district && (
              <div className="mt-3 rounded-md border border-primary/30 bg-primary/5 p-2 text-[11px]">
                <div className="text-muted-foreground">Auto-detected NESC loading district</div>
                <div className="font-semibold text-primary uppercase tracking-wide">{district}</div>
                <div className="text-[10px] text-muted-foreground">Load case will preset to <span className="font-medium">{loadCaseForDistrict(district)}</span>. You can override anytime.</div>
              </div>
            )}
            {err && <div className="mt-2 text-[11px] text-destructive">{err}</div>}
            <div className="flex items-center justify-end gap-2 mt-4">
              <button onClick={onCancel} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-accent">Cancel</button>
              <button onClick={() => submit(false)} className="px-3 py-1.5 text-xs rounded-md border border-border hover:bg-accent">Skip coords</button>
              <button onClick={() => submit(true)} className="px-3 py-1.5 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary-hover font-medium">
                {unitCode && profile && Number(count) > 1 ? `Place ${Math.max(1, Math.round(Number(count) || 1))} poles` : "Place pole"}
              </button>
            </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}


