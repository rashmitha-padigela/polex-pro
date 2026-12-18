/**
 * Georeferenced 3D basemap tiles draped onto flat ground or existing TIN terrain.
 * Every tile vertex is projected through the corridor's ONE shared CorridorProjection
 * so poles stand on their exact map coordinates with zero horizontal or vertical drift.
 */
import { useEffect, useMemo, useState, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { corridorTerrainY } from "@/lib/corridor/terrain";
import { tileToLatLng, latLngToTile, type CorridorProjection } from "@/lib/corridor/coords";
import { getPointCloudState, designToCloud, effectiveOrigin, unitToFt } from "@/lib/pointcloud/store";
import { tinElevation } from "@/lib/pointcloud/tin";

export type CorridorBasemapStyle = "satellite" | "street";

export const BASEMAP_ATTRIBUTION: Record<CorridorBasemapStyle, string> = {
  satellite: "Imagery © Esri, Maxar, Earthstar Geographics",
  street: "Map data © OpenStreetMap contributors",
};

function tileUrl(style: CorridorBasemapStyle, z: number, tx: number, ty: number): string {
  if (style === "street") return `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`;
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`;
}

/** Query TIN elevation in local scene feet (relative to baseElevFt) if a terrain TIN is loaded. */
export function sampleTerrainLocalY(x_ft: number, z_ft: number, baseElevFt: number | null, proj?: CorridorProjection): number | null {
  return proj ? corridorTerrainY(x_ft, z_ft, proj, baseElevFt) : null;
}

interface TileSpec {
  key: string;
  z: number;
  tx: number;
  ty: number;
  url: string;
}

/** Compute visible tile indices covering the corridor extent with a safe tile cap. */
export function computeVisibleTiles(
  poles: { lat: number; lng: number }[],
  originLatLng: { lat: number; lng: number },
  style: CorridorBasemapStyle,
  maxZoom = 18,
): TileSpec[] {
  const pts = poles.length ? poles : [originLatLng];
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of pts) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const padLat = Math.max(360 / 2 ** maxZoom * 0.2, (maxLat - minLat) * 0.15);
  const padLng = Math.max(360 / 2 ** maxZoom * 0.2, (maxLng - minLng) * 0.15);
  minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng;

  // Pick finest zoom whose tile grid fits within 25 tiles (5x5) for smooth performance
  let chosenZ = maxZoom;
  for (let z = maxZoom; z >= 0; z--) {
    const a = latLngToTile(maxLat, minLng, z);
    const b = latLngToTile(minLat, maxLng, z);
    const cols = Math.floor(b.tx) - Math.floor(a.tx) + 1;
    const rows = Math.floor(b.ty) - Math.floor(a.ty) + 1;
    chosenZ = z;
    if (cols * rows <= 25) break;
  }

  const nw = latLngToTile(maxLat, minLng, chosenZ);
  const se = latLngToTile(minLat, maxLng, chosenZ);
  const x0 = Math.floor(nw.tx), x1 = Math.floor(se.tx);
  const y0 = Math.floor(nw.ty), y1 = Math.floor(se.ty);
  const out: TileSpec[] = [];
  for (let tx = x0; tx <= x1; tx++) {
    for (let ty = y0; ty <= y1; ty++) {
      out.push({ key: `${style}:${chosenZ}/${tx}/${ty}`, z: chosenZ, tx, ty, url: tileUrl(style, chosenZ, tx, ty) });
    }
  }
  return out;
}

function BasemapTileMesh({
  spec,
  proj,
  opacity,
  baseElevFt,
  terrainVersion,
}: {
  spec: TileSpec;
  proj: CorridorProjection;
  opacity: number;
  baseElevFt: number | null;
  terrainVersion: number;
}) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  const { gl } = useThree();

  useEffect(() => {
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    const owned = loader.load(
      spec.url,
      (tex) => {
        if (cancelled) { tex.dispose(); return; }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = gl.capabilities.getMaxAnisotropy();
        setTexture(tex);
      },
      undefined,
      () => { if (!cancelled) setTexture(null); },
    );
    return () => {
      cancelled = true;
      owned.dispose();
    };
  }, [spec.url]);

  const geometry = useMemo(() => {

    const hasTin = !!getPointCloudState().terrain?.tin;
    const segs = hasTin ? 32 : 16;
    const geo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const valid: boolean[] = [];

    for (let r = 0; r <= segs; r++) {
      const v = r / segs; // 0 = north (top), 1 = south (bottom)
      for (let c = 0; c <= segs; c++) {
        const u = c / segs; // 0 = west (left), 1 = east (right)
        // Reproject EACH vertex, not a bilinear interpolation of tile corners.
        const ll = tileToLatLng(spec.z, spec.tx + u, spec.ty + v);
        const point = proj.latLngToSceneFt(ll.lat, ll.lng);
        const elevation = hasTin ? sampleTerrainLocalY(point.x_ft, point.z_ft, baseElevFt, proj) : 0;
        valid.push(!hasTin || elevation != null);
        verts.push(point.x_ft, (elevation ?? 0) - 0.05, point.z_ft);
        uvs.push(u, 1 - v);
      }
    }
    const stride = segs + 1;
    for (let r = 0; r < segs; r++) {
      for (let c = 0; c < segs; c++) {
        const i0 = r * stride + c;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        if (valid[i0] && valid[i2] && valid[i1]) indices.push(i0, i2, i1);
        if (valid[i1] && valid[i2] && valid[i3]) indices.push(i1, i2, i3);
      }
    }
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }, [spec.z, spec.tx, spec.ty, proj, baseElevFt, terrainVersion]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  if (!texture) return null;
  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial
        map={texture}
        transparent={opacity < 1}
        opacity={opacity}
        roughness={0.95}
        metalness={0}
        polygonOffset
        polygonOffsetFactor={24 - spec.z}
        polygonOffsetUnits={24 - spec.z}
      />
    </mesh>
  );
}

export function CorridorBasemap3D({
  visible,
  style,
  opacity,
  poles,
  proj,
  baseElevFt,
  terrainVersion,
}: {
  visible: boolean;
  style: CorridorBasemapStyle;
  opacity: number;
  poles: { lat: number; lng: number }[];
  proj: CorridorProjection;
  baseElevFt: number | null;
  terrainVersion: number;
}) {
  const { camera, size, controls } = useThree();
  const [detail, setDetail] = useState<{ lat: number; lng: number; zoom: number; radius: number } | null>(null);
  const elapsed = useRef(0);
  useFrame((_state, delta) => {
    elapsed.current += delta; if (!visible || elapsed.current < 0.4) return; elapsed.current = 0;
    const target = controls && "target" in controls ? (controls as unknown as { target: THREE.Vector3 }).target : new THREE.Vector3();
    const distance = Math.max(10, camera.position.distanceTo(target));
    const ll = proj.sceneFtToLatLng(target.x, target.z);
    const mPerPixel = distance * 0.3048 * 0.8 / Math.max(size.height, 1);
    const zoom = Math.max(0, Math.min(20, Math.floor(Math.log2(156543.03392 * Math.cos(ll.lat * Math.PI / 180) / mPerPixel))));
    const radius = distance * 0.3048;
    setDetail(old => old && old.zoom === zoom && Math.abs(old.lat - ll.lat) < 0.0002 && Math.abs(old.lng - ll.lng) < 0.0002 && Math.abs(old.radius - radius) < radius * 0.2 ? old : { ...ll, zoom, radius });
  });
  const coarse = useMemo(() => visible ? computeVisibleTiles(poles, proj.originLatLng, style, 16) : [], [visible, poles, proj.originLatLng, style]);
  const tiles = useMemo(() => {
    if (!visible || !detail) return coarse;
    const delta = Math.max(0.00005, detail.radius / 111320);
    const deltaLng = delta / Math.max(0.01, Math.cos(detail.lat * Math.PI / 180));
    const near = computeVisibleTiles([{ lat: detail.lat - delta, lng: detail.lng - deltaLng }, { lat: detail.lat + delta, lng: detail.lng + deltaLng }], detail, style, detail.zoom);
    const all = new Map(coarse.map(t => [t.key, t])); for (const t of near) all.set(t.key, t); return [...all.values()];
  }, [visible, detail, coarse, style]);

  if (!visible) return null;
  return (
    <group name="corridor-basemap-3d">
      {tiles.map((t) => (
        <BasemapTileMesh key={t.key} spec={t} proj={proj} opacity={opacity} baseElevFt={baseElevFt} terrainVersion={terrainVersion} />
      ))}
    </group>
  );
}