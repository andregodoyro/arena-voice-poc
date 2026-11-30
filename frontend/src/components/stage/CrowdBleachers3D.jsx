import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CrowdBleachersFallback } from './CrowdBleachersFallback';

export const CROWD_GLB_PATH = '/models/robot-crowd.glb';
const TARGET_BLEACHER_WIDTH_METERS = 10.6;

/**
 * Normaliza uma instância clonada do GLB:
 * - Oculta Plane__0 para evitar z-fighting com o ArchitecturalFloor;
 * - Ajusta sombras (robôs sem castShadow para poupar GPU);
 * - Centraliza pivô em X=0, Z=0 e apoia base exata em Y=0 via Box3.
 */
function prepareCrowdWing(rawScene) {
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

function CrowdWingInstance({ scene, animations, position, rotation, phaseOffset = 0, directorStateRef }) {
  const { wrapper, root } = useMemo(() => prepareCrowdWing(scene), [scene]);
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
 * CrowdBleachers3D — Arquibancadas de plateia 3D animada (Fase 5E).
 *
 * Usa decoder Meshopt embutido localmente em three-stdlib (useDraco=false, useMeshopt=true),
 * garantindo 0 chamadas a CDNs externas em Local Show Mode.
 */
export function CrowdBleachers3D({ directorStateRef = null, qualityMode = 'full' }) {
  const [effectiveMode, setEffectiveMode] = useState(qualityMode);
  const perfStatsRef = useRef({ frames: 0, totalDelta: 0, checked: false });

  useEffect(() => {
    setEffectiveMode(qualityMode);
  }, [qualityMode]);

  // useDraco=false, useMeshopt=true => offline 100% via three-stdlib MeshoptDecoder
  const gltf = useGLTF(CROWD_GLB_PATH, false, true);

  // Atualiza state compartilhado de timeScale suavemente uma vez por frame + guarda adaptativa FPS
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

    // Degradação adaptativa em GPUs integradas lentas (< ~22 FPS sustentados na carga inicial)
    if (effectiveMode === 'full' && !perfStatsRef.current.checked) {
      perfStatsRef.current.frames += 1;
      perfStatsRef.current.totalDelta += Math.min(delta, 0.25);
      if (perfStatsRef.current.frames >= 60) {
        const avgDelta = perfStatsRef.current.totalDelta / perfStatsRef.current.frames;
        perfStatsRef.current.checked = true;
        if (avgDelta > 0.045) {
          console.warn('[Phase 5E] Frame time alto detectado — reduzindo para modo 1 ala (?crowd=low).');
          setEffectiveMode('low');
        }
      }
    }
  });

  if (effectiveMode === 'off') {
    return <CrowdBleachersFallback directorStateRef={directorStateRef} />;
  }

  return (
    <group name="Phase5E_CrowdBleachers">
      <CrowdWingInstance
        scene={gltf.scene}
        animations={gltf.animations}
        position={[-14.8, 0, 1.5]}
        rotation={[0, -1.30, 0]}
        phaseOffset={0}
        directorStateRef={directorStateRef}
      />

      {effectiveMode === 'full' && (
        <CrowdWingInstance
          scene={gltf.scene}
          animations={gltf.animations}
          position={[14.8, 0, 1.5]}
          rotation={[0, 1.30, 0]}
          phaseOffset={17.0}
          directorStateRef={directorStateRef}
        />
      )}
    </group>
  );
}

export function preloadCrowdGLTF() {
  useGLTF.preload(CROWD_GLB_PATH, false, true);
}

export default CrowdBleachers3D;
