/** Native corridor scene: shared Design attachment frames, catalog taper and exact span endpoints. */
import { useEffect, useMemo, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Line } from '@react-three/drei';
import * as THREE from 'three';
import { Layers, Maximize2, Minus, Plus, RotateCcw, Ruler } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SceneLabel } from '@/components/pole-designer/SceneLabel';
import { WoodPoleMaterial } from '@/components/pole-designer/WoodPoleFinish';
import { GuyModel } from '@/components/pole-designer/GuyModel';
import { ManufacturerInsulator } from '@/components/pole-designer/ManufacturerInsulator';
import { EquipmentModel } from '@/components/pole-designer/EquipmentModels';
import { aboveGroundHeight, type PoleState, type Attachment } from '@/components/pole-designer/types';
import { resolveGeometry } from '@/components/pole-designer/insulators';
import { poleBodyRadii } from '@/lib/pole-assembly/pole-frame';
import { resolveCrossarmFrame, resolveInsulatorMount } from '@/lib/pole-assembly/mount-geometry';
import { effectiveAttachments } from '@/lib/exporters/scene-geometry';
import { toDesign, type CorridorPole, type CorridorSettings } from '@/lib/corridor/engine';
import { formatLatLng, formatProjected, type CorridorProjection } from '@/lib/corridor/coords';
import { corridorGround, measureCorridorPoints } from '@/lib/corridor/terrain';
import { catenaryPoints } from '@/lib/corridor/curves';
import type { CorridorSpanRecord } from '@/lib/corridor/spans';
import { usePointCloud } from '@/lib/pointcloud/store';
import { ESCAPE_PRIORITY, useEscapeHandler } from '@/lib/escape-command';
import { BASEMAP_ATTRIBUTION, CorridorBasemap3D, type CorridorBasemapStyle } from './CorridorBasemap3D';

interface Props { poles: CorridorPole[]; spans: CorridorSpanRecord[]; proj: CorridorProjection; selected: Set<string>; selectedEquipId: string | null; onSelectPole: (id: string, additive: boolean) => void; onSelectEquip: (poleId: string, equipId: string) => void; settings?: CorridorSettings; catalogRevision?: number }
const defaults: CorridorSettings = { conductorId: '336 ACSR', neutralId: '1/0 ACSR', tensionPctRTS: 0.2 };
interface Colors { pole: string; steel: string; insulator: string; highlight: string; wire: string; ground: string }
function useColors() {
  const [colors, setColors] = useState<Colors | null>(null);
  useEffect(() => { const css = getComputedStyle(document.documentElement); const token = (k: string) => css.getPropertyValue(k).trim(); setColors({ pole: token('--cad-pole'), steel: token('--equipment-steel'), insulator: token('--insulator-porcelain'), highlight: token('--cad-highlight'), wire: token('--sheet-conductor'), ground: token('--cad-workspace') }); }, []);
  return colors;
}
function Hardware({ a, pole, colors }: { a: Attachment; pole: PoleState; colors: Colors }) {
  const above = aboveGroundHeight(pole);
  if (a.kind === 'crossarm') {
    const f = resolveCrossarmFrame(a, above, pole.type, pole);
    return <mesh position={f.center} quaternion={f.quaternion} castShadow><boxGeometry args={[f.length, f.width, f.thickness]} /><meshStandardMaterial color={colors.pole} roughness={0.8} /></mesh>;
  }
  if (a.kind === 'insulator') {
    const f = resolveInsulatorMount(a, above, pole.type, pole.attachments, pole); if (!f.valid) return null;
    const g = resolveGeometry(a.props);
    const props = a.props['profileKind'] ? a.props : { ...a.props, profileKind: g.hanging ? 'porcelain-disc' : 'porcelain-pin', height_in: g.height_in, diameter_in: g.diameter_in, sheds: g.sheds, hanging: String(g.hanging) };
    return <group position={f.mountPoint} quaternion={f.bodyQuaternion}><ManufacturerInsulator props={props} /></group>;
  }
  if (a.kind === 'guy') {
    return <GuyModel a={a} pole={pole} />;
  }
  return <EquipmentModel a={a} pole={pole} />;
}
interface CameraCommand { seq: number; action: 'fit' | 'in' | 'out' | 'top' | 'front' | 'side' | 'focus'; point?: [number, number, number] }
function Navigation({ command, poles, bases }: { command: CameraCommand; poles: PoleState[]; bases: Map<string, number> }) {
  const { camera, controls, invalidate, size } = useThree();
  useEffect(() => {
    if (!controls || !('target' in controls)) return;
    const c = controls as unknown as { target: THREE.Vector3; update: () => void };
    if (command.action === 'in' || command.action === 'out') camera.position.sub(c.target).multiplyScalar(command.action === 'in' ? 0.75 : 1.33).add(c.target);
    else {
      const box = new THREE.Box3();
      for (const p of poles) { const y = bases.get(p.id) ?? 0; box.expandByPoint(new THREE.Vector3(p.layoutX_ft, y, p.layoutZ_ft ?? 0)); box.expandByPoint(new THREE.Vector3(p.layoutX_ft, y + aboveGroundHeight(p), p.layoutZ_ft ?? 0)); }
      if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 20, 0), new THREE.Vector3(80, 80, 80));
      const center = command.point ? new THREE.Vector3(...command.point) : box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3()); const radius = command.action === 'focus' ? 55 : Math.max(55, size.length() * 0.9);
      const direction = command.action === 'top' ? new THREE.Vector3(0.001, 1, 0) : command.action === 'front' ? new THREE.Vector3(0, 0.15, 1) : command.action === 'side' ? new THREE.Vector3(1, 0.15, 0) : new THREE.Vector3(0.55, 0.6, 0.75);
      c.target.copy(center); camera.position.copy(center).addScaledVector(direction.normalize(), radius * 1.5);
      if (camera instanceof THREE.PerspectiveCamera) { camera.near = Math.max(0.05, radius / 10000); camera.far = Math.max(15000, radius * 20); camera.updateProjectionMatrix(); }
    }
    c.update(); invalidate();
  }, [command, poles.length, camera, controls, size.width, size.height]);
  return null;
}
interface CursorPoint { x: number; y: number | null; z: number; lat: number; lng: number }
export function CorridorScene3D({ poles, spans, proj, selected, selectedEquipId, onSelectPole, onSelectEquip, settings = defaults, catalogRevision = 0 }: Props) {
  const [mapVisible, setMapVisible] = useState(true), [style, setStyle] = useState<CorridorBasemapStyle>('satellite'), [opacity, setOpacity] = useState(0.95), [layersOpen, setLayersOpen] = useState(false);
  const [command, setCommand] = useState<CameraCommand>({ seq: 0, action: 'fit' });
  const [cursor, setCursor] = useState<CursorPoint | null>(null), [measuring, setMeasuring] = useState(false), [measure, setMeasure] = useState<CursorPoint[]>([]);
  const pc = usePointCloud(), colors = useColors();
  useEscapeHandler(ESCAPE_PRIORITY.TOOL_MODE, () => { if (!measuring) return false; setMeasuring(false); setMeasure([]); return 'Measurement canceled'; });
  const baseElevFt = poles.find(p => p.groundElev_ft != null)?.groundElev_ft ?? poles.map(p => corridorGround(p.lat, p.lng)?.elevation_ft).find(e => e != null) ?? null;
  const design = useMemo(() => toDesign(poles, settings, proj), [poles, settings, proj, pc.version, catalogRevision]);
  const bases = useMemo(() => new Map(poles.map(p => { const ground = corridorGround(p.lat, p.lng)?.elevation_ft ?? p.groundElev_ft; return [p.id, ground == null || baseElevFt == null ? 0 : ground - baseElevFt]; })), [poles, proj, pc.version, baseElevFt]);
  const action = (name: CameraCommand['action'], point?: [number, number, number]) => setCommand(c => ({ seq: c.seq + 1, action: name, ...(point ? { point } : {}) }));
  const cursorFromHit = (point: THREE.Vector3): CursorPoint => { const ll = proj.sceneFtToLatLng(point.x, point.z), ground = corridorGround(ll.lat, ll.lng); return { x: point.x, z: point.z, y: ground?.elevation_ft ?? null, ...ll }; };
  const measurement = measure.length === 2 && measure[0] && measure[1] ? measureCorridorPoints(measure[0], measure[1]) : null;
  if (!colors) return <div className="h-full bg-background" />;
  return <div className="relative h-full w-full bg-background" data-corridor-scene>
    <Canvas frameloop="demand" shadows gl={{ logarithmicDepthBuffer: true }} camera={{ position: [80, 90, 120], fov: 42, near: 0.05, far: 20000 }} onCreated={({ gl }) => { gl.domElement.dataset['sceneReady'] = 'true'; }}>
      <ambientLight intensity={0.8} /><directionalLight position={[120, 220, 100]} intensity={1.2} castShadow shadow-mapSize={[1024, 1024]} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }} />
      <Navigation command={command} poles={design.poles} bases={bases} />
      <group onPointerMove={e => setCursor(cursorFromHit(e.point))} onClick={e => { if (measuring) { e.stopPropagation(); const hit = cursorFromHit(e.point); setMeasure(p => p.length >= 2 ? [hit] : [...p, hit]); } }}>
        <CorridorBasemap3D visible={mapVisible} style={style} opacity={opacity} poles={poles} proj={proj} baseElevFt={baseElevFt} terrainVersion={pc.version} />
        {design.poles.map(p => { const y = bases.get(p.id) ?? 0, above = aboveGroundHeight(p), radii = poleBodyRadii(p); const atts = effectiveAttachments(p, design.poles, design.spans); const model = { ...p, attachments: atts };
          return <group key={p.id} position={[p.layoutX_ft, y, p.layoutZ_ft ?? 0]} onDoubleClick={e => { e.stopPropagation(); action('focus', [p.layoutX_ft, y + above / 2, p.layoutZ_ft ?? 0]); }}>
            <group rotation={[0, -(p.headingDeg ?? 0) * Math.PI / 180, 0]}>
              <mesh position={[0, above - p.height_ft / 2, 0]} castShadow receiveShadow onClick={e => { if (measuring) return; e.stopPropagation(); onSelectPole(p.id, e.shiftKey || e.ctrlKey || e.metaKey); }}>
                <cylinderGeometry args={[radii.top, radii.bottom, p.height_ft, 32]} />{p.type === 'wood' ? <WoodPoleMaterial {...(selected.has(p.id) ? { color: colors.highlight } : {})} /> : <meshStandardMaterial color={colors.steel} />}
              </mesh>
              {atts.map(a => <group key={a.id} onClick={e => { if (measuring) return; e.stopPropagation(); onSelectEquip(p.id, a.id); }}><Hardware a={a} pole={model} colors={colors} />{selectedEquipId === a.id && <SceneLabel position={[0, above - a.heightFromTop + 1, 0]} kind="pole" objectSizeFt={above} active>{a.name}</SceneLabel>}</group>)}
            </group>
            <SceneLabel position={[0, above + 2, 0]} kind="pole" objectSizeFt={above} active={selected.has(p.id)}>{p.label}{p.groundElevation_ft == null && !corridorGround(p.gpsLat ?? 0, p.gpsLng ?? 0) ? ' · Elevation review' : ''}</SceneLabel>
          </group>;
        })}
        {spans.flatMap(sp => sp.links.map(link => { if (!link.fromPoint || !link.toPoint || baseElevFt == null) return null; const a: [number, number, number] = [link.fromPoint[0], link.fromPoint[1] - baseElevFt, link.fromPoint[2]], b: [number, number, number] = [link.toPoint[0], link.toPoint[1] - baseElevFt, link.toPoint[2]]; const points = catenaryPoints(a, b, link.sag_ft); return points.length ? <Line key={link.id} points={points} color={colors.wire} lineWidth={1.5} /> : null; }))}
      </group>
      {!mapVisible && !pc.terrain && <gridHelper args={[2000, 80, colors.steel, colors.steel]} />}
      {measure.length === 2 && measure[0]?.y != null && measure[1]?.y != null && baseElevFt != null && <Line points={measure.map(p => [p.x, (p.y ?? 0) - baseElevFt + 0.1, p.z] as [number, number, number])} color={colors.highlight} lineWidth={2} />}
    </Canvas>
    <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5 max-w-[calc(100%-1.5rem)]">
      <div className="flex flex-wrap justify-end gap-1 rounded border border-border bg-card/95 p-1 shadow backdrop-blur">
        <Button size="sm" variant={mapVisible ? 'default' : 'ghost'} className="h-7 text-xs" onClick={() => setMapVisible(v => !v)} aria-pressed={mapVisible}>Map: {mapVisible ? 'ON' : 'OFF'}</Button>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setLayersOpen(v => !v)} title="3D Layer Settings" aria-label="3D Layer Settings"><Layers className="size-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => action('in')} title="Zoom In" aria-label="Zoom In"><Plus className="size-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => action('out')} title="Zoom Out" aria-label="Zoom Out"><Minus className="size-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => action('fit')} title="Fit 3D View" aria-label="Fit 3D View"><Maximize2 className="size-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => action('fit')} title="Reset View" aria-label="Reset View"><RotateCcw className="size-3.5" /></Button>
        <Button size="icon" variant={measuring ? 'default' : 'ghost'} className="h-7 w-7" onClick={() => { setMeasuring(v => !v); setMeasure([]); }} title="Measure distance" aria-label="Measure distance"><Ruler className="size-3.5" /></Button>
      </div>
      {layersOpen && <div className="w-56 max-w-full rounded border border-border bg-card/95 p-3 shadow text-xs space-y-2">
        <div className="flex gap-1">{(['satellite', 'street'] as const).map(s => <Button key={s} size="sm" variant={style === s ? 'default' : 'outline'} onClick={() => setStyle(s)} className="capitalize">{s}</Button>)}</div>
        <label>Opacity ({Math.round(opacity * 100)}%)<input aria-label="Map opacity" type="range" className="w-full" min={0} max={100} value={opacity * 100} onChange={e => setOpacity(Number(e.target.value) / 100)} /></label>
        <div className="flex gap-1">{(['top', 'front', 'side'] as const).map(v => <Button key={v} size="sm" variant="outline" onClick={() => action(v)} className="capitalize">{v}</Button>)}</div>
        <div className="text-muted-foreground">{pc.terrain ? 'Survey surface · coverage gaps remain open' : 'Imagery reference · elevation unverified'}</div>
      </div>}
    </div>
    <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex flex-wrap justify-between gap-2 text-[10px]">
      <div className="max-w-full rounded border border-border bg-card/90 p-1.5 tabular-nums text-foreground">
        {cursor ? <><div>Latitude {formatLatLng(cursor.lat)} · Longitude {formatLatLng(cursor.lng)}</div><div>Easting {formatProjected(proj.latLngToProjected(cursor.lat, cursor.lng).easting)} · Northing {formatProjected(proj.latLngToProjected(cursor.lat, cursor.lng).northing)} {proj.unitLabel}</div><div>Elevation {cursor.y == null ? 'Unavailable — review' : `${cursor.y.toFixed(3)} ft`} · {proj.crs.id}</div></> : <span>{proj.crs.id}</span>}
        {measuring && <div>{measurement ? `Horizontal ${(measurement.horizontal_ft * 0.3048).toFixed(3)} m · Slope ${measurement.slope_ft == null ? 'Unavailable — review' : `${(measurement.slope_ft * 0.3048).toFixed(3)} m`}` : `${measure.length}/2 points`}</div>}
      </div>
      {mapVisible && <div className="self-end rounded border border-border bg-card/90 px-2 py-1 text-muted-foreground">{BASEMAP_ATTRIBUTION[style]}</div>}
    </div>
  </div>;
}
