import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CrowdBleachersFallback } from './CrowdBleachersFallback';

export const CROWD_GLB_PATH = '/models/robot-crowd.glb';
const TARGET_BLEACHER_WIDTH_METERS = 10.6;
const SECTOR_BOUNDING_RADIUS_METERS = 7.2;

// Scratch objects reutilizados (zero alocações por frame em useFrame)
const _prepBox = new THREE.Box3();
const _prepChildBox = new THREE.Box3();
const _prepSize = new THREE.Vector3();
const _prepCenter = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _sectorSphere = new THREE.Sphere();

/**
 * Pool compartilhado de materiais clonados por cena GLB.
 * Em vez de clonar 18 materiais × 6 setores (= 108 materiais), clonamos 18 materiais
 * uma única vez por cena e fazemos dispose quando a última instância desmonta.
 */
const sceneMaterialPools = new WeakMap();

function acquireSharedStageMaterial(rawScene, sourceMaterial) {
  if (!sourceMaterial) return sourceMaterial;
  let pool = sceneMaterialPools.get(rawScene);
  if (!pool) {
    pool = { map: new Map(), refCount: 0 };
    sceneMaterialPools.set(rawScene, pool);
  }
  let shared = pool.map.get(sourceMaterial);
  if (!shared) {
    shared = sourceMaterial.clone();
    shared.isClonedForStage = true;
    shared.envMapIntensity = 0.85;
    pool.map.set(sourceMaterial, shared);
  }
  return shared;
}

function addMaterialPoolRef(rawScene) {
  const pool = sceneMaterialPools.get(rawScene);
  if (pool) pool.refCount += 1;
}

function releaseMaterialPoolRef(rawScene) {
  const pool = sceneMaterialPools.get(rawScene);
  if (!pool) return;
  pool.refCount = Math.max(0, pool.refCount - 1);
  if (pool.refCount === 0) {
    for (const mat of pool.map.values()) {
      mat.dispose?.();
    }
    pool.map.clear();
    sceneMaterialPools.delete(rawScene);
  }
}

function tickAudienceDirector(refObj, delta) {
  const dir = refObj?.current;
  if (!dir) return null;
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
  return { dir, isBoosted: now < dir.boostUntilMs };
}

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
 * - Compartilha materiais normalizados entre setores (18 materiais totais em vez de 108);
 * - Centraliza pivô em X=0, Z=0 e apoia base exata em Y=0 via Box3.
 */
function prepareCrowdSector(rawScene) {
  const root = cloneSkinned(rawScene);
  _prepBox.makeEmpty();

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
        if (!obj.geometry.boundingBox) {
          obj.geometry.computeBoundingBox();
        }
        if (obj.geometry.boundingBox) {
          _prepChildBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
          _prepBox.union(_prepChildBox);
        }
      }

      if (obj.material) {
        obj.material = acquireSharedStageMaterial(rawScene, obj.material);
      }
    }
  });

  _prepBox.getSize(_prepSize);
  _prepBox.getCenter(_prepCenter);

  const scaleFactor = _prepSize.x > 0 ? TARGET_BLEACHER_WIDTH_METERS / _prepSize.x : 0.0145;
  const wrapper = new THREE.Group();
  root.scale.setScalar(scaleFactor);
  root.position.set(
    -_prepCenter.x * scaleFactor,
    -_prepBox.min.y * scaleFactor,
    -_prepCenter.z * scaleFactor
  );
  wrapper.add(root);

  return { wrapper, root };
}

function getTargetStrideForSector(tier, isBoosted, effectiveMode) {
  if (effectiveMode === 'low') {
    return isBoosted ? 2 : 3;
  }
  if (effectiveMode === 'reduced') {
    return isBoosted ? 2 : 3;
  }
  // Modo full: front/mid a ~30Hz (60Hz durante boost), back a ~20Hz (~30Hz durante boost)
  if (tier === 'back') {
    return isBoosted ? 2 : 3;
  }
  return isBoosted ? 1 : 2;
}

function CrowdSectorInstance({
  sector,
  sectorIndex,
  scene,
  animations,
  registryRef,
}) {
  const { wrapper, root } = useMemo(() => prepareCrowdSector(scene), [scene]);

  useEffect(() => {
    addMaterialPoolRef(scene);
    const registry = registryRef.current;

    if (!animations || animations.length === 0) {
      return () => {
        releaseMaterialPoolRef(scene);
      };
    }

    const mixer = new THREE.AnimationMixer(root);
    const clip = THREE.AnimationClip.findByName(animations, 'Crowd cheering') || animations[0];
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.time = sector.phaseOffset % Math.max(clip.duration || 44.967, 1);
    action.play();
    // Avalia pose inicial imediatamente para evitar T-pose caso comece fora do frustum
    mixer.update(0.016);

    const entry = {
      id: sector.id,
      tier: sector.tier,
      sectorIndex,
      position: sector.position,
      mixer,
      action,
      clip,
      accumulatedDt: 0,
      hiddenDt: 0,
    };
    registry.set(sector.id, entry);

    return () => {
      registry.delete(sector.id);
      action.stop();
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      if (clip) {
        mixer.uncacheClip(clip);
      }
      releaseMaterialPoolRef(scene);
    };
  }, [scene, root, animations, sector.id, sector.tier, sector.position, sector.phaseOffset, sectorIndex, registryRef]);

  return <primitive object={wrapper} position={sector.position} rotation={sector.rotation} />;
}

/**
 * CrowdBleachers3D — Arquibancadas de plateia 3D animada em 6 setores (Fase 5E.1 / P5.1).
 *
 * Usa decoder Meshopt embutido localmente em three-stdlib (useDraco=false, useMeshopt=true),
 * garantindo 0 chamadas a CDNs externas em Local Show Mode.
 */
export function CrowdBleachers3D({ directorStateRef = null, qualityMode = 'full' }) {
  const [downgradeState, setDowngradeState] = useState({ forQualityMode: qualityMode, mode: null });
  const effectiveMode =
    downgradeState.forQualityMode === qualityMode && downgradeState.mode
      ? downgradeState.mode
      : qualityMode;
  const setEffectiveMode = (mode) => setDowngradeState({ forQualityMode: qualityMode, mode });

  const perfStatsRef = useRef({ frames: 0, totalDelta: 0, stage: 0 });
  const frameCounterRef = useRef(0);
  const sectorRegistryRef = useRef(new Map());

  useEffect(() => {
    perfStatsRef.current = { frames: 0, totalDelta: 0, stage: 0 };
  }, [qualityMode]);

  // useDraco=false, useMeshopt=true => offline 100% via three-stdlib MeshoptDecoder
  const gltf = useGLTF(CROWD_GLB_PATH, false, true);

  // Atualiza timeScale + animação escalonada por frustum/cadência + guarda adaptativa
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const frameIdx = (frameCounterRef.current += 1);
    const dirResult = tickAudienceDirector(directorStateRef, delta);
    const currentTimeScale = dirResult?.dir?.currentTimeScale ?? 1.0;
    const isBoosted = dirResult?.isBoosted ?? false;

    const registry = sectorRegistryRef.current;
    if (registry.size > 0 && effectiveMode !== 'off') {
      state.camera.updateMatrixWorld();
      _projScreenMatrix.multiplyMatrices(
        state.camera.projectionMatrix,
        state.camera.matrixWorldInverse
      );
      _frustum.setFromProjectionMatrix(_projScreenMatrix);

      for (const entry of registry.values()) {
        entry.action.timeScale = currentTimeScale;

        _sectorSphere.center.set(entry.position[0], 2.5, entry.position[2]);
        _sectorSphere.radius = SECTOR_BOUNDING_RADIUS_METERS;
        const inFrustum = _frustum.intersectsSphere(_sectorSphere);

        if (!inFrustum) {
          // Mantém o tempo lógico avançando sem calcular matrizes ósseas fora da câmera
          entry.hiddenDt += dt;
          continue;
        }

        const stride = getTargetStrideForSector(entry.tier, isBoosted, effectiveMode);
        entry.accumulatedDt += dt + entry.hiddenDt;
        entry.hiddenDt = 0;

        if (stride === 1 || frameIdx % stride === entry.sectorIndex % stride) {
          entry.mixer.update(entry.accumulatedDt);
          entry.accumulatedDt = 0;
        }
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
      {activeSectors.map((sector, idx) => (
        <CrowdSectorInstance
          key={sector.id}
          sector={sector}
          sectorIndex={idx}
          scene={gltf.scene}
          animations={gltf.animations}
          registryRef={sectorRegistryRef}
        />
      ))}
    </group>
  );
}

export function preloadCrowdGLTF() {
  useGLTF.preload(CROWD_GLB_PATH, false, true);
}

export default CrowdBleachers3D;
