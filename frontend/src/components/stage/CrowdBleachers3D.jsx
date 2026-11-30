import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CrowdBleachersFallback } from './CrowdBleachersFallback';

export const CROWD_GLB_PATH = '/models/robot-crowd.glb';
const TARGET_BLEACHER_WIDTH_METERS = 10.6;

/**
 * 6 setores em arco simétrico ao redor da arena (Fase 5E.1).
 * Coordenadas calculadas a partir do raio da arena (R=20.6m, centro Z=+0.2m),
 * orientando o vetor frontal (-Z) de cada setor para o centro do palco/cadeiras ([0, 0, -3.0]),
 * mantendo clearance >= 2.8m das escadas laterais, >= 1.7m entre setores e 0 obstrução do telão.
 */
export const AUDIENCE_SECTORS = Object.freeze([
  { id: 'L1', side: 'left',  tier: 'front', position: [-17.08, 0, 11.72],  rotation: [0, -0.859, 0], phaseOffset: 0.0 },
  { id: 'L2', side: 'left',  tier: 'mid',   position: [-20.52, 0, 2.0],    rotation: [0, -1.332, 0], phaseOffset: 7.5 },
  { id: 'L3', side: 'left',  tier: 'back',  position: [-18.82, 0, -8.18],  rotation: [0, -1.839, 0], phaseOffset: 15.0 },
  { id: 'R1', side: 'right', tier: 'front', position: [17.08, 0, 11.72],   rotation: [0, 0.859, 0],  phaseOffset: 22.5 },
  { id: 'R2', side: 'right', tier: 'mid',   position: [20.52, 0, 2.0],     rotation: [0, 1.332, 0],  phaseOffset: 30.0 },
  { id: 'R3', side: 'right', tier: 'back',  position: [18.82, 0, -8.18],   rotation: [0, 1.839, 0],  phaseOffset: 37.5 },
]);

export function getSectorsForQuality(mode = 'full') {
  if (mode === 'low') {
    return AUDIENCE_SECTORS.filter((s) => s.id === 'L2' || s.id === 'R2');
  }
  if (mode === 'reduced') {
    return AUDIENCE_SECTORS.filter((s) => s.id !== 'L2' && s.id !== 'R2');
  }
  return AUDIENCE_SECTORS;
}

/**
 * Normaliza uma instância clonada do GLB:
 * - Oculta Plane__0 para evitar z-fighting com o ArchitecturalFloor;
 * - Ajusta sombras (robôs sem castShadow para poupar GPU);
 * - Centraliza pivô em X=0, Z=0 e apoia base exata em Y=0 via Box3.
 */
function prepareCrowdSector(rawScene) {
  const root = cloneSkinned(rawScene);
  const box = new THREE.Box3();
  const childBox = new THREE.Box3();

  root.updateMatrixWorld(true);

  root.traverse((obj) => {
    if (obj.name === 'Plane__0' || obj.name === 'Plane') {
      obj.visible = false;
      return;
    }

    if (obj.isMesh) {
      obj.frustumCulled = true;
      const isStructuralCube = obj.name.startsWith('Cube');
      obj.castShadow = false;
      obj.receiveShadow = isStructuralCube;

      if (obj.geometry) {
        obj.geometry.computeBoundingBox();
        if (obj.geometry.boundingBox) {
          childBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
          box.union(childBox);
        }
      }

      if (obj.material && !obj.material.isClonedForStage) {
        obj.material = obj.material.clone();
        obj.material.isClonedForStage = true;
        obj.material.envMapIntensity = 0.85;
      }
    }
  });

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const scaleFactor = size.x > 0 ? TARGET_BLEACHER_WIDTH_METERS / size.x : 0.0145;
  const wrapper = new THREE.Group();
  root.scale.setScalar(scaleFactor);
  root.position.set(
    -center.x * scaleFactor,
    -box.min.y * scaleFactor,
    -center.z * scaleFactor
  );
  wrapper.add(root);

  return { wrapper, root };
}

function CrowdSectorInstance({ scene, animations, position, rotation, phaseOffset = 0, directorStateRef }) {
  const { wrapper, root } = useMemo(() => prepareCrowdSector(scene), [scene]);
  const mixerRef = useRef(null);
  const actionRef = useRef(null);

  useEffect(() => {
    if (!animations || animations.length === 0) return;

    const mixer = new THREE.AnimationMixer(root);
    const clip = THREE.AnimationClip.findByName(animations, 'Crowd cheering') || animations[0];
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.time = phaseOffset % Math.max(clip.duration || 44.967, 1);
    action.play();

    mixerRef.current = mixer;
    actionRef.current = action;

    return () => {
      action.stop();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      mixerRef.current = null;
      actionRef.current = null;
    };
  }, [root, animations, phaseOffset]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const dir = directorStateRef?.current;
    if (actionRef.current && dir) {
      actionRef.current.timeScale = dir.currentTimeScale;
    }
    if (mixerRef.current) {
      mixerRef.current.update(dt);
    }
  });

  return <primitive object={wrapper} position={position} rotation={rotation} />;
}

/**
 * CrowdBleachers3D — Arquibancadas de plateia 3D animada em 6 setores (Fase 5E.1).
 *
 * Usa decoder Meshopt embutido localmente em three-stdlib (useDraco=false, useMeshopt=true),
 * garantindo 0 chamadas a CDNs externas em Local Show Mode.
 */
export function CrowdBleachers3D({ directorStateRef = null, qualityMode = 'full' }) {
  const [effectiveMode, setEffectiveMode] = useState(qualityMode);
  const perfStatsRef = useRef({ frames: 0, totalDelta: 0, stage: 0 });

  useEffect(() => {
    setEffectiveMode(qualityMode);
    perfStatsRef.current = { frames: 0, totalDelta: 0, stage: 0 };
  }, [qualityMode]);

  // useDraco=false, useMeshopt=true => offline 100% via three-stdlib MeshoptDecoder
  const gltf = useGLTF(CROWD_GLB_PATH, false, true);

  // Atualiza timeScale suavemente uma vez por frame + guarda adaptativa (6 -> 4 -> 2 setores)
  useFrame((_, delta) => {
    const dir = directorStateRef?.current;
    if (dir) {
      const now = performance.now();
      const target = now < dir.boostUntilMs ? dir.boostTimeScale : dir.baseTimeScale;
      dir.targetTimeScale = target;
      dir.currentTimeScale = THREE.MathUtils.lerp(
        dir.currentTimeScale,
        target,
        Math.min(1, delta * 3.5)
      );
      if (now >= dir.boostUntilMs && dir.emissiveBoost > 0) {
        dir.emissiveBoost = THREE.MathUtils.lerp(dir.emissiveBoost, 0, Math.min(1, delta * 2.5));
      }
    }

    if ((effectiveMode === 'full' || effectiveMode === 'reduced') && perfStatsRef.current.stage < 2) {
      perfStatsRef.current.frames += 1;
      perfStatsRef.current.totalDelta += Math.min(delta, 0.25);
      if (perfStatsRef.current.frames >= 75) {
        const avgDelta = perfStatsRef.current.totalDelta / perfStatsRef.current.frames;
        perfStatsRef.current.frames = 0;
        perfStatsRef.current.totalDelta = 0;

        if (avgDelta > 0.045 && effectiveMode === 'full') {
          perfStatsRef.current.stage = 1;
          console.warn('[Phase 5E.1] Frame time alto com 6 setores — reduzindo para 4 setores (reduced).');
          setEffectiveMode('reduced');
        } else if (avgDelta > 0.050 && effectiveMode === 'reduced') {
          perfStatsRef.current.stage = 2;
          console.warn('[Phase 5E.1] Frame time alto com 4 setores — reduzindo para 2 setores (?crowd=low).');
          setEffectiveMode('low');
        } else {
          perfStatsRef.current.stage = 2;
        }
      }
    }
  });

  if (effectiveMode === 'off') {
    return <CrowdBleachersFallback directorStateRef={directorStateRef} />;
  }

  const activeSectors = getSectorsForQuality(effectiveMode);

  return (
    <group name="Phase5E_CrowdBleachers">
      {activeSectors.map((sector) => (
        <CrowdSectorInstance
          key={sector.id}
          scene={gltf.scene}
          animations={gltf.animations}
          position={sector.position}
          rotation={sector.rotation}
          phaseOffset={sector.phaseOffset}
          directorStateRef={directorStateRef}
        />
      ))}
    </group>
  );
}

export function preloadCrowdGLTF() {
  useGLTF.preload(CROWD_GLB_PATH, false, true);
}

export default CrowdBleachers3D;
