import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import {
  STATION_GLB_PATH,
  CPTM_TRAIN_GLB_PATH,
  SINGLE_CAR_HALF_OFFSET_Z,
  TRAVEL_DISTANCE_Z,
  computeTrainKinematics,
} from './standbyUtils';
import {
  applyCptmStationMaterials,
  createBallastTexture,
  createConcreteTexture,
  createCptmSignTexture,
  probePlatformSurfaceY,
} from './cptmStationVisuals';

function tuneTrainMaterial(mat) {
  if (!mat) return mat;
  if (mat.name === 'light_whit') {
    mat.emissive = new THREE.Color('#fff4d6');
    mat.emissiveIntensity = 1.45;
  } else if (mat.name === 'red_light') {
    mat.emissive = new THREE.Color('#dc2626');
    mat.emissiveIntensity = 1.25;
  }
  mat.needsUpdate = true;
  return mat;
}

/**
 * StandbyStationScene — Cena 3D contemplativa de Stand-by com Estação CPTM + Série 9000 (2 carros).
 *
 * - Usa MeshoptDecoder offline (useDraco=false, useMeshopt=true);
 * - Identidade visual metropolitana inspirada na CPTM (concreto aparente, piso cinza, faixa tátil amarela,
 *   luminárias lineares brancas e placas suspensas offline via CanvasTexture);
 * - Compartilha geometrias e materiais entre os 2 carros acoplados;
 * - Loop cinemático sem alocações em useFrame e descarte explícito ao desmontar.
 */
export function StandbyStationScene({ branding = {} }) {
  const stationGltf = useGLTF(STATION_GLB_PATH, false, true);
  const trainGltf = useGLTF(CPTM_TRAIN_GLB_PATH, false, true);

  const trainGroupRef = useRef(null);
  const elapsedRef = useRef(2.0);

  const primaryColor = branding?.primaryColor || '#d90429';

  const stationVisuals = useMemo(() => {
    const concrete = createConcreteTexture({
      baseHex: '#8a8277',
      speckleHex: '#6c655c',
      highlightHex: '#a1988c',
      repeatX: 8,
      repeatY: 8,
    });
    const platform = createConcreteTexture({
      baseHex: '#969ca3',
      speckleHex: '#777d85',
      highlightHex: '#aeb4bc',
      repeatX: 12,
      repeatY: 16,
    });
    const ballast = createBallastTexture();
    const signTex = createCptmSignTexture('Via 2  •  Arena Voice', 'Plataforma Central');

    const cloned = stationGltf.scene.clone(true);
    const clonedMats = applyCptmStationMaterials(cloned, { concrete, platform });
    const platformY = probePlatformSurfaceY(cloned, -2.4, 0);

    return {
      scene: cloned,
      platformY,
      clonedMats,
      textures: [concrete, platform, ballast, signTex].filter(Boolean),
      ballast,
      signTex,
    };
  }, [stationGltf.scene]);

  const trainConsist = useMemo(() => {
    const sharedMats = new Map();
    const prepareCar = (source, zOffset, rotY) => {
      const car = source.clone(true);
      car.position.set(0, 0, zOffset);
      car.rotation.set(0, rotY, 0);
      car.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          obj.frustumCulled = true;
          if (obj.material) {
            let tuned = sharedMats.get(obj.material);
            if (!tuned) {
              tuned = tuneTrainMaterial(obj.material.clone());
              sharedMats.set(obj.material, tuned);
            }
            obj.material = tuned;
          }
        }
      });
      return car;
    };

    const group = new THREE.Group();
    group.name = 'CPTM_2Car_Consist';
    group.add(prepareCar(trainGltf.scene, -SINGLE_CAR_HALF_OFFSET_Z, 0));
    group.add(prepareCar(trainGltf.scene, SINGLE_CAR_HALF_OFFSET_Z, Math.PI));

    return { group, sharedMats };
  }, [trainGltf.scene]);

  useEffect(() => {
    return () => {
      for (const mat of trainConsist.sharedMats.values()) {
        mat.dispose?.();
      }
      trainConsist.sharedMats.clear();
      for (const mat of stationVisuals.clonedMats) {
        mat.dispose?.();
      }
      for (const tex of stationVisuals.textures) {
        tex.dispose?.();
      }
    };
  }, [trainConsist, stationVisuals]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    elapsedRef.current += dt;

    if (trainGroupRef.current) {
      const { z, visible } = computeTrainKinematics(elapsedRef.current);
      trainGroupRef.current.position.z = z;
      trainGroupRef.current.visible = visible;
    }
  });

  const tactileY = stationVisuals.platformY + 0.008;

  return (
    <group name="P6_StandbyStationScene">
      {/* Iluminação industrial metropolitana equilibrada (sem aparência futurista escura) */}
      <hemisphereLight skyColor="#d4d8de" groundColor="#3d3a36" intensity={1.15} />

      <directionalLight
        position={[14, 22, 18]}
        intensity={1.9}
        color="#fff8ee"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-near={4}
        shadow-camera-far={72}
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
      />

      {/* Pontos de luz funcional ao longo das luminárias lineares */}
      <pointLight position={[0, 4.1, -14]} intensity={14} distance={26} color="#f8fafc" decay={1.5} />
      <pointLight position={[0, 4.1, 0]} intensity={16} distance={28} color="#ffffff" decay={1.5} />
      <pointLight position={[0, 4.1, 14]} intensity={14} distance={26} color="#f8fafc" decay={1.5} />
      <pointLight position={[-4.5, 3.6, 4]} intensity={4} distance={18} color={primaryColor} decay={1.8} />

      {/* Estação ferroviária CPTM (materiais concreto/cinza urbano) */}
      <primitive object={stationVisuals.scene} />

      {/* Faixas táteis amarelas ao longo das bordas internas das duas plataformas */}
      <mesh position={[-1.85, tactileY, 0]} receiveShadow>
        <boxGeometry args={[0.32, 0.014, 48]} />
        <meshStandardMaterial color="#eab308" roughness={0.78} metalness={0.04} />
      </mesh>
      <mesh position={[1.85, tactileY, 0]} receiveShadow>
        <boxGeometry args={[0.32, 0.014, 48]} />
        <meshStandardMaterial color="#eab308" roughness={0.78} metalness={0.04} />
      </mesh>

      {/* Luminárias lineares brancas industriais sob a cobertura */}
      {[-3.4, 3.4].map((lx) => (
        <mesh key={`linear-light-${lx}`} position={[lx, 4.18, 0]}>
          <boxGeometry args={[0.14, 0.06, 44]} />
          <meshBasicMaterial color="#f1f5f9" />
        </mesh>
      ))}

      {/* Placas suspensas inspiradas na comunicação visual da CPTM */}
      {stationVisuals.signTex && (
        <>
          <mesh position={[-3.3, 3.55, 5.5]} rotation={[0, 0.25, 0]}>
            <boxGeometry args={[2.2, 0.55, 0.06]} />
            <meshStandardMaterial map={stationVisuals.signTex} roughness={0.45} metalness={0.1} />
          </mesh>
          <mesh position={[3.3, 3.55, -5.5]} rotation={[0, -0.25, 0]}>
            <boxGeometry args={[2.2, 0.55, 0.06]} />
            <meshStandardMaterial map={stationVisuals.signTex} roughness={0.45} metalness={0.1} />
          </mesh>
        </>
      )}

      {/* Lastro de brita ferroviária e extensão dos trilhos */}
      <mesh position={[0, -0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[90, 220]} />
        <meshStandardMaterial
          map={stationVisuals.ballast}
          color="#6b7280"
          roughness={0.95}
          metalness={0.04}
        />
      </mesh>
      <mesh position={[-0.66, 0.005, 0]} receiveShadow>
        <boxGeometry args={[0.08, 0.03, 190]} />
        <meshStandardMaterial color="#525866" roughness={0.35} metalness={0.75} />
      </mesh>
      <mesh position={[0.66, 0.005, 0]} receiveShadow>
        <boxGeometry args={[0.08, 0.03, 190]} />
        <meshStandardMaterial color="#525866" roughness={0.35} metalness={0.75} />
      </mesh>

      {/* Composição CPTM Série 9000 (2 carros acoplados) */}
      <group ref={trainGroupRef} position={[0, 0, -TRAVEL_DISTANCE_Z]}>
        <primitive object={trainConsist.group} />
      </group>
    </group>
  );
}

export default StandbyStationScene;
