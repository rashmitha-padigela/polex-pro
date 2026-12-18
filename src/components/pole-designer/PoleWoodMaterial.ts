import * as THREE from "three";

type WoodFinish = { side: THREE.MeshStandardMaterial; end: THREE.MeshStandardMaterial };
let cached: WoodFinish | undefined;

function sceneColor(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
}

/** Browser-only, deterministic and shared: no per-pole texture allocation. */
export function getPoleWoodFinish(): WoodFinish {
  if (cached) return cached;
  const width = 512, height = 2048;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Wood texture canvas is unavailable");
  const colors = ["--pole-timber-base", "--pole-timber-treatment", "--pole-timber-grain", "--pole-timber-weathering"].map(t => new THREE.Color(sceneColor(t)));
  const image = ctx.createImageData(width, height);
  let seed = 1741;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const fibers = Array.from({ length: width }, () => random());
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      // Periodic grain wraps the circumference; long fibers run up the pole.
      const warp = Math.round(3 * Math.sin(v * 14 + Math.sin(x * Math.PI * 2 / width)));
      const fiber = fibers[(x + warp + width) % width];
      const band = Math.sin(x * Math.PI * 24 / width + Math.sin(v * 9) * 0.5);
      const crack = fiber < 0.07 ? 0.56 : 0;
      const shade = Math.max(0, Math.min(1, fiber * 0.4 + band * 0.1 + random() * 0.1 + crack));
      const c = colors[0].clone().lerp(colors[2], shade).lerp(colors[1], Math.max(0, v - 0.72) * 0.8).lerp(colors[3], 0.12 + 0.09 * Math.sin(v * 4));
      c.convertLinearToSRGB();
      const i = (y * width + x) * 4;
      image.data[i] = Math.round(c.r * 255); image.data[i + 1] = Math.round(c.g * 255); image.data[i + 2] = Math.round(c.b * 255); image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.wrapS = THREE.RepeatWrapping; map.anisotropy = 4;
  const bump = new THREE.CanvasTexture(canvas);
  bump.wrapS = THREE.RepeatWrapping; bump.anisotropy = 4;
  const endCanvas = document.createElement("canvas"); endCanvas.width = endCanvas.height = 256;
  const endCtx = endCanvas.getContext("2d");
  if (!endCtx) throw new Error("End-grain canvas is unavailable");
  endCtx.fillStyle = sceneColor("--pole-timber-base"); endCtx.fillRect(0, 0, 256, 256);
  endCtx.strokeStyle = sceneColor("--pole-timber-grain"); endCtx.globalAlpha = 0.5;
  for (let r = 4; r < 190; r += 3 + random() * 4) {
    endCtx.beginPath(); endCtx.ellipse(119, 137, r, r * 0.91, 0.2, 0, Math.PI * 2); endCtx.lineWidth = 0.5 + random(); endCtx.stroke();
  }
  const endMap = new THREE.CanvasTexture(endCanvas); endMap.colorSpace = THREE.SRGBColorSpace;
  cached = {
    side: new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.025, roughness: 0.92, metalness: 0.02 }),
    end: new THREE.MeshStandardMaterial({ map: endMap, roughness: 0.94, metalness: 0.02 }),
  };
  return cached;
}

export function createInspectionTexture(poleClass: string, heightFt: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas"); canvas.width = 256; canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Inspection label canvas is unavailable");
  ctx.fillStyle = sceneColor("--pole-inspection-metal"); ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = sceneColor("--pole-inspection-ink"); ctx.textAlign = "center"; ctx.font = "bold 25px monospace";
  ctx.fillText(poleClass.slice(0, 16), 128, 53); ctx.fillText(`${heightFt} FT`, 128, 88);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace;
  return map;
}