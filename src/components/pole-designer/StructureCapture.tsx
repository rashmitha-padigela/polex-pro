import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { registerStructureCapture } from '@/lib/pole-design/viewport-capture';

/** Renders the live scene through a temporary camera; orbit state is untouched. */
export function StructureCapture() {
  const { gl, scene } = useThree();
  useEffect(() => registerStructureCapture(poleId => {
    const group = scene.getObjectByName(`pole-assembly-${poleId}`);
    if (!group || gl.getContext().isContextLost()) return null;
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return null;
    const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const width = 1400, height = 1600;
    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 10000);
    const distance = Math.max(size.y, size.x * height / width, size.z * height / width, 5) / (2 * Math.tan(35 * Math.PI / 360)) * 1.35;
    camera.position.copy(center).add(new THREE.Vector3(0.7, 0.22, 1).normalize().multiplyScalar(distance));
    camera.lookAt(center); camera.updateProjectionMatrix();
    const target = new THREE.WebGLRenderTarget(width, height), previous = gl.getRenderTarget();
    try {
      gl.setRenderTarget(target); gl.render(scene, camera);
      const pixels = new Uint8Array(width * height * 4); gl.readRenderTargetPixels(target, 0, 0, width, height, pixels);
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d'); if (!ctx) return null;
      const image = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++) image.data.set(pixels.subarray((height - y - 1) * width * 4, (height - y) * width * 4), y * width * 4);
      ctx.putImageData(image, 0, 0);
      return { dataUrl: canvas.toDataURL('image/png'), width, height };
    } finally { gl.setRenderTarget(previous); target.dispose(); }
  }), [gl, scene]);
  return null;
}