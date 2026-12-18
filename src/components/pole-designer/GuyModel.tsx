import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { aboveGroundHeight, type Attachment, type PoleState } from './types';
import { buildGuyModel, disposeGuyModel } from '@/lib/pole-assembly/guy-model';

export function GuyModel({ a, pole }: { a: Attachment; pole: PoleState }) {
  const model = useMemo(() => {
    const color = getComputedStyle(document.documentElement).getPropertyValue('--equipment-steel').trim();
    return buildGuyModel(a, pole, aboveGroundHeight(pole), new THREE.MeshStandardMaterial({ color, metalness: 0.8, roughness: 0.4 }));
  }, [a, pole]);
  useEffect(() => () => disposeGuyModel(model), [model]);
  return <primitive object={model} dispose={null} />;
}