// Transmission Pole Generator dialog.
// Flow: upload reference image → AI vision classifies + fills parameters →
// user tweaks any editable field → Generate produces a fully-populated
// PoleState (via `buildTransmissionPole`) and optionally saves the recipe to
// the local library so it can be reused across projects.
//
// The generated pole flows unchanged into 3D / 2D / Profile Sheet views and
// through every existing exporter (DXF, KMZ, SHP, DWG fallback).

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Upload, Sparkles, Save, X, Library, Trash2 } from "lucide-react";
import type { PoleState } from "@/components/pole-designer/types";
import {
  buildTransmissionPole, getTemplate, TRANSMISSION_TEMPLATES,
  type TransmissionParams, type TransmissionTemplateId,
} from "@/lib/transmission/templates";
import {
  classifyPole, deleteLibraryEntry, listLibrary, saveLibrary, type LibraryEntry,
} from "@/lib/transmission/library";
import { analyzeTransmissionImage } from "@/lib/transmission/analyze.functions";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  onClose: () => void;
  onGenerate: (pole: PoleState) => void;
  defaultLabel: string;
  defaultLayoutX_ft: number;
}

const inputCx = "w-full rounded-md border border-border bg-background px-2 py-1 text-xs";

export function TransmissionPoleDialog({ open, onClose, onGenerate, defaultLabel, defaultLayoutX_ft }: Props) {
  const [tab, setTab] = useState<"upload" | "template" | "library">("upload");
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [classification, setClassification] = useState<string>("");
  const [confidence, setConfidence] = useState<number>(0);
  const [templateId, setTemplateId] = useState<TransmissionTemplateId>("steel-lattice-single-115");
  const [params, setParams] = useState<TransmissionParams>(getTemplate("steel-lattice-single-115").defaults);
  const [saveToLibrary, setSaveToLibrary] = useState(true);
  const [libraryName, setLibraryName] = useState("");
  const [library, setLibrary] = useState<LibraryEntry[]>([]);

  useEffect(() => { if (open) setLibrary(listLibrary()); }, [open]);
  useEffect(() => {
    if (!classification) setClassification(classifyPole(templateId, params.poleType));
  }, [templateId, params.poleType, classification]);

  const patch = (o: Partial<TransmissionParams>) => setParams((p) => ({ ...p, ...o }));

  const preview = useMemo(() => {
    if (!open) return null;
    return buildTransmissionPole(templateId, params, {
      label: defaultLabel, layoutX_ft: defaultLayoutX_ft,
    });
  }, [open, templateId, params, defaultLabel, defaultLayoutX_ft]);

  async function onFile(f: File) {
    const buf = await f.arrayBuffer();
    const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
    const url = `data:${f.type || "image/png"};base64,${b64}`;
    setImageDataUrl(url);
    setAnalyzing(true);
    try {
      const result = await analyzeTransmissionImage({ data: { imageDataUrl: url } });
      setTemplateId(result.templateId);
      setParams(result.params);
      setClassification(result.classification);
      setConfidence(result.confidence);
      setLibraryName(result.classification);
      toast.success(`Recognized ${result.classification} (${Math.round(result.confidence * 100)}%)`);
      setTab("template");
    } catch (e) {
      toast.error(`Image analysis failed: ${(e as Error).message}`);
    } finally {
      setAnalyzing(false);
    }
  }

  function loadTemplate(id: TransmissionTemplateId) {
    setTemplateId(id);
    setParams(getTemplate(id).defaults);
    setClassification(classifyPole(id, getTemplate(id).defaults.poleType));
  }

  function loadLibraryEntry(e: LibraryEntry) {
    setTemplateId(e.templateId);
    setParams(e.params);
    setClassification(e.classification ?? classifyPole(e.templateId, e.params.poleType));
    setImageDataUrl(e.thumbnailDataUrl ?? null);
    setTab("template");
    toast.success(`Loaded "${e.name}"`);
  }

  function onDeleteLib(id: string) {
    deleteLibraryEntry(id);
    setLibrary(listLibrary());
  }

  function generate() {
    if (!preview) return;
    if (saveToLibrary && libraryName.trim()) {
      saveLibrary({
        name: libraryName.trim(),
        templateId, params, classification,
        thumbnailDataUrl: imageDataUrl ?? undefined,
      });
    }
    onGenerate(preview);
    onClose();
    toast.success(`Generated ${preview.label} · ${preview.attachments.length} attachments`);
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[92vh] overflow-hidden rounded-xl border border-border bg-background shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <div>
              <div className="text-sm font-semibold">Transmission Pole Generator</div>
              <div className="text-[11px] text-muted-foreground">Image-based recognition → editable engineering object</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md hover:bg-accent"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex items-center gap-1 px-4 pt-3 border-b border-border">
          {(["upload", "template", "library"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={cn(
                "px-3 py-1.5 text-xs rounded-t-md border-b-2 -mb-px",
                tab === t ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground",
              )}>
              {t === "upload" ? "1. Upload Image" : t === "template" ? "2. Parameters" : "Library"}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {tab === "upload" && (
            <div className="md:col-span-2 space-y-3">
              <label className={cn(
                "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border p-8 cursor-pointer hover:bg-accent/40 transition",
                analyzing && "opacity-60 pointer-events-none",
              )}>
                {analyzing ? <Loader2 className="w-8 h-8 animate-spin text-primary" /> : <Upload className="w-8 h-8 text-muted-foreground" />}
                <div className="text-sm font-medium">{analyzing ? "Analyzing image…" : "Drop or click to upload a reference image"}</div>
                <div className="text-[11px] text-muted-foreground">PNG / JPG / WEBP · Gemini vision will classify tower type &amp; parameters</div>
                <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} />
              </label>
              {imageDataUrl && (
                <div className="flex items-start gap-3">
                  <img src={imageDataUrl} alt="reference" className="w-40 h-40 object-contain rounded border border-border bg-muted/30" />
                  <div className="text-xs space-y-1">
                    <div className="font-semibold">{classification}</div>
                    <div className="text-muted-foreground">Confidence: {Math.round(confidence * 100)}%</div>
                    <div className="text-muted-foreground">Template: <code>{templateId}</code></div>
                    <button onClick={() => setTab("template")} className="mt-2 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs">Continue → Parameters</button>
                  </div>
                </div>
              )}
              <div className="text-[11px] text-muted-foreground">
                No image? Skip to <button onClick={() => setTab("template")} className="text-primary hover:underline">Parameters</button> to pick a template manually.
              </div>
            </div>
          )}

          {tab === "template" && (
            <>
              <div className="space-y-3">
                <div>
                  <label className="text-[11px] font-medium text-muted-foreground">Template</label>
                  <select value={templateId} onChange={(e) => loadTemplate(e.target.value as TransmissionTemplateId)} className={inputCx}>
                    {TRANSMISSION_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                  <div className="mt-1 text-[11px] text-muted-foreground">{getTemplate(templateId).description}</div>
                </div>

                <Section title="Structure">
                  <Row label="Pole/Tower Height (ft)"><Num v={params.height_ft} on={(v) => patch({ height_ft: v })} /></Row>
                  <Row label="Base Width (ft)"><Num v={params.baseWidth_ft} on={(v) => patch({ baseWidth_ft: v })} /></Row>
                  <Row label="Foundation Height (ft)"><Num v={params.foundationHeight_ft} on={(v) => patch({ foundationHeight_ft: v })} /></Row>
                  <Row label="Pole Type">
                    <select value={params.poleType} onChange={(e) => patch({ poleType: e.target.value as TransmissionParams["poleType"] })} className={inputCx}>
                      <option value="wood">Wood</option><option value="concrete">Concrete</option><option value="steel">Steel</option>
                    </select>
                  </Row>
                  <Row label="Voltage (kV)"><Num v={params.voltage_kV} on={(v) => patch({ voltage_kV: v })} step={1} /></Row>
                  <Row label="Circuits">
                    <select value={params.circuits} onChange={(e) => patch({ circuits: Number(e.target.value) as 1 | 2 })} className={inputCx}>
                      <option value={1}>1 (Single)</option><option value={2}>2 (Double)</option>
                    </select>
                  </Row>
                </Section>

                <Section title="Cross-arms &amp; Insulators">
                  <Row label="Cross-arm Length (ft)"><Num v={params.crossArmLength_ft} on={(v) => patch({ crossArmLength_ft: v })} /></Row>
                  <Row label="Top Arm Elevation AGL (ft)"><Num v={params.crossArmElevation_ft} on={(v) => patch({ crossArmElevation_ft: v })} /></Row>
                  <Row label="Arm Spacing (ft, double-circuit)"><Num v={params.crossArmSpacing_ft} on={(v) => patch({ crossArmSpacing_ft: v })} /></Row>
                  <Row label="Insulator Type">
                    <select value={params.insulatorKind} onChange={(e) => patch({ insulatorKind: e.target.value as TransmissionParams["insulatorKind"] })} className={inputCx}>
                      <option value="suspension">Suspension</option><option value="strain">Strain</option>
                      <option value="pin">Pin</option><option value="post">Post / Pole-Top</option>
                    </select>
                  </Row>
                  <Row label="Insulator Length (ft)"><Num v={params.insulatorLength_ft} on={(v) => patch({ insulatorLength_ft: v })} step={0.5} /></Row>
                </Section>
              </div>

              <div className="space-y-3">
                <Section title="Conductors">
                  <Row label="Conductors per Phase">
                    <select value={params.conductorsPerPhase} onChange={(e) => patch({ conductorsPerPhase: Number(e.target.value) as 1 | 2 | 3 | 4 })} className={inputCx}>
                      <option value={1}>1 (Single)</option><option value={2}>2 (Twin)</option>
                      <option value={3}>3 (Triple)</option><option value={4}>4 (Quad)</option>
                    </select>
                  </Row>
                  <Row label="Bundle Spacing (in)"><Num v={params.bundleSpacing_in} on={(v) => patch({ bundleSpacing_in: v })} /></Row>
                  <Row label="Conductor Size">
                    <input value={params.conductorSize} onChange={(e) => patch({ conductorSize: e.target.value })} className={inputCx} />
                  </Row>
                </Section>

                <Section title="Shield / OPGW / Accessories">
                  <Row label="Shield Wire">
                    <input type="checkbox" checked={params.shieldWire} onChange={(e) => patch({ shieldWire: e.target.checked })} />
                  </Row>
                  <Row label="Shield Wire Elevation (ft)"><Num v={params.shieldWirePosition_ft} on={(v) => patch({ shieldWirePosition_ft: v })} /></Row>
                  <Row label="OPGW / Comm Cable">
                    <input type="checkbox" checked={params.opgw} onChange={(e) => patch({ opgw: e.target.checked })} />
                  </Row>
                  <Row label="OPGW Elevation (ft)"><Num v={params.opgwPosition_ft} on={(v) => patch({ opgwPosition_ft: v })} /></Row>
                  <Row label="Vibration Dampers">
                    <input type="checkbox" checked={params.vibrationDampers} onChange={(e) => patch({ vibrationDampers: e.target.checked })} />
                  </Row>
                  <Row label="Aviation Marker Balls">
                    <input type="checkbox" checked={params.aviationMarkers} onChange={(e) => patch({ aviationMarkers: e.target.checked })} />
                  </Row>
                </Section>

                <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1 text-[11px]">
                  <div className="font-semibold text-xs">Preview</div>
                  {preview && (
                    <>
                      <div>Attachments: <b>{preview.attachments.length}</b></div>
                      <div>Cross-arms: <b>{preview.attachments.filter((a) => a.kind === "crossarm").length}</b> · Insulators: <b>{preview.attachments.filter((a) => a.kind === "insulator").length}</b></div>
                      <div>Conductors: <b>{preview.attachments.filter((a) => a.kind === "conductor").length}</b> · Shield/OPGW: <b>{preview.attachments.filter((a) => a.kind === "groundwire" || (a.kind === "conductor" && a.props.role === "opgw")).length}</b></div>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          {tab === "library" && (
            <div className="md:col-span-2 space-y-2">
              {library.length === 0 && <div className="text-xs text-muted-foreground text-center py-8">No saved templates yet. Generate a pole and check "Save to library".</div>}
              {library.map((e) => (
                <div key={e.id} className="flex items-center gap-3 rounded-md border border-border p-2 hover:bg-accent/30">
                  {e.thumbnailDataUrl ? <img src={e.thumbnailDataUrl} alt="" className="w-12 h-12 object-contain rounded bg-muted/30" /> : <div className="w-12 h-12 rounded bg-muted/40 flex items-center justify-center"><Library className="w-4 h-4 text-muted-foreground" /></div>}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold truncate">{e.name}</div>
                    <div className="text-[10px] text-muted-foreground truncate">{e.classification} · {e.templateId} · {new Date(e.createdAt).toLocaleDateString()}</div>
                  </div>
                  <button onClick={() => loadLibraryEntry(e)} className="text-[11px] px-2 py-1 rounded bg-primary text-primary-foreground">Load</button>
                  <button onClick={() => onDeleteLib(e.id)} className="p-1.5 rounded text-destructive hover:bg-destructive/10"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-border p-3 flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={saveToLibrary} onChange={(e) => setSaveToLibrary(e.target.checked)} />
            <Save className="w-3.5 h-3.5" />
            Save to library as
            <input value={libraryName} onChange={(e) => setLibraryName(e.target.value)} placeholder="Name…" className="rounded border border-border bg-background px-2 py-1 text-xs w-48" />
          </label>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-3 py-1.5 rounded-md text-xs hover:bg-accent">Cancel</button>
            <button onClick={generate} disabled={!preview} className="px-4 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50">
              Generate Pole
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border p-3 space-y-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-2">
      <div className="text-[11px]">{label}</div>
      <div className="w-32">{children}</div>
    </div>
  );
}
function Num({ v, on, step = 1 }: { v: number; on: (v: number) => void; step?: number }) {
  return <input type="number" value={v} step={step} onChange={(e) => on(Number(e.target.value))} className={inputCx} />;
}
