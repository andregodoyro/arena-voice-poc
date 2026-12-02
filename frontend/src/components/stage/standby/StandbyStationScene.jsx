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

function tuneMaterialForStandby(mat, isTrain = false) {
  if (!mat) return mat;
  if (mat.name === 'light_whit') {
    mat.emissive = new THREE.Color('#fff4d6');
    mat.emissiveIntensity = 1.45;
  } else if (mat.name === 'red_light') {
    mat.emissive = new THREE.Color('#dc2626');
    mat.emissiveIntensity = 1.25;
  } else if (!isTrain) {
    if (mat.name === 'lambert3') {
      mat.roughness = 0.35;
      mat.metalness = 0.6;
    } else {
      mat.roughness = 0.72;
      mat.metalness = 0.12;
    }
  }
  mat.needsUpdate = true;
  return mat;
}

/**
 * StandbyStationScene — Cena 3D contemplativa de Standby com Estação + CPTM Série 9000 (2 carros).
 *
 * - Usa MeshoptDecoder offline (useDraco=false, useMeshopt=true);
 * - Compartilha geometrias e materiais entre os 2 carros acoplados;
 * - Loop cinemático sem alocações em useFrame;
 * - Descarte explícito ao desmontar.
 */
export function StandbyStationScene({ branding = {} }) {
  const stationGltf = useGLTF(STATION_GLB_PATH, false, true);
  const trainGltf = useGLTF(CPTM_TRAIN_GLB_PATH, false, true);

  const trainGroupRef = useRef(null);
  const elapsedRef = useRef(2.0); // Inicia com o trem já adentrando a estação
  const baseCameraPosRef = useRef(new THREE.Vector3(16.5, 5.2, 22.0));

  const primaryColor = branding?.primaryColor || '#d90429';

  const stationScene = useMemo(() => {
    const cloned = stationGltf.scene.clone(true);
    cloned.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = true;
        if (obj.material) {
          tuneMaterialForStandby(obj.material, false);
        }
      }
    });
    return cloned;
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
              tuned = tuneMaterialForStandby(obj.material.clone(), true);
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
    // Carro líder (cabine voltada para -Z, sanfona em Z=0) + Carro traseiro invertido (sanfona unida em Z=0)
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
    };
  }, [trainConsist]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    elapsedRef.current += dt;

    if (trainGroupRef.current) {
      const { z, visible } = computeTrainKinematics(elapsedRef.current);
      trainGroupRef.current.position.z = z;
      trainGroupRef.current.visible = visible;
    }

    // Movimento ambiente sutil e contínuo da câmera 3/4 sem interromper OrbitControls
    const t = elapsedRef.current;
    const base = baseCameraPosRef.current;
    if (state.camera) {
      state.camera.position.x = base.x + Math.sin(t * 0.14) * 1.1;
      state.camera.position.y = base.y + Math.sin(t * 0.19) * 0.25;
    }
  });

  return (
    <group name="P6_StandbyStationScene">
      {/* Iluminação arquitetural da estação (mantendo apenas 1 directionalLight com castShadow) */}
      <hemisphereLight skyColor="#3b4d6b" groundColor="#161210" intensity={0.95} />

      <directionalLight
        position={[18, 22, 16]}
        intensity={2.1}
        color="#fff4e6"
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

      {/* Luminárias quentes ao longo da plataforma central */}
      <pointLight position={[0, 7.2, -16]} intensity={14} distance={28} color="#ffd9a8" decay={1.6} />
      <pointLight position={[0, 7.2, 0]} intensity={16} distance={30} color="#ffe4c4" decay={1.6} />
      <pointLight position={[0, 7.2, 16]} intensity={14} distance={28} color="#ffd9a8" decay={1.6} />
      <pointLight position={[-6, 4.5, 4]} intensity={6} distance={22} color={primaryColor} decay={1.8} />

      {/* Estação ferroviária escalada pela bitola e centralizada na Via 2 */}
      <primitive object={stationScene} />

      {/* Extensão discreta de lastro/trilhos além das pontas da estação para loop contínuo */}
      <mesh position={[0, -0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[90, 220]} />
        <meshStandardMaterial color="#0b0c10" roughness={0.95} metalness={0.05} />
      </mesh>
      <mesh position={[-0.66, 0.005, 0]} receiveShadow>
        <boxGeometry args={[0.08, 0.03, 190]} />
        <meshStandardMaterial color="#525866" roughness={0.35} metalness={0.75} />
      </mesh>
      <mesh position={[0.66, 0.005, 0]} receiveShadow>
        <boxGeometry args={[0.08, 0.03, 190]} />
        <meshStandardMaterial color="#525866" roughness={0.35} metalness={0.75} />
      </mesh>

      {/* Composição CPTM Série 9000 (2 carros acoplados) em movimento contínuo */}
      <group ref={trainGroupRef} position={[0, 0, -TRAVEL_DISTANCE_Z]}>
        <primitive object={trainConsist.group} />
      </group>
    </group>
  );
}

export default StandbyStationScene;
