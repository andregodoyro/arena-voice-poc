import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

const FALLBACK_SECTORS = [
  { id: 'L1', position: [-17.08, 0, 11.72], rotation: [0, -0.859, 0] },
  { id: 'L2', position: [-20.52, 0, 2.0],   rotation: [0, -1.332, 0] },
  { id: 'L3', position: [-18.82, 0, -8.18], rotation: [0, -1.839, 0] },
  { id: 'R1', position: [17.08, 0, 11.72],  rotation: [0, 0.859, 0] },
  { id: 'R2', position: [20.52, 0, 2.0],    rotation: [0, 1.332, 0] },
  { id: 'R3', position: [18.82, 0, -8.18],  rotation: [0, 1.839, 0] },
];

/**
 * CrowdBleachersFallback — Arquibancada procedural ultra-leve em 6 setores (InstancedMesh).
 * Utilizada automaticamente caso o GLB esteja desabilitado (?crowd=off) ou falhe em WebGL.
 */
export function CrowdBleachersFallback({
  wings = ['left', 'right'],
  sectorIds = null,
  directorStateRef = null,
}) {
  const bodiesRef = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const sectors = useMemo(() => {
    if (Array.isArray(sectorIds)) {
      if (sectorIds.length === 0) return [];
      return FALLBACK_SECTORS.filter((s) => sectorIds.includes(s.id));
    }
    return FALLBACK_SECTORS.filter((s) => {
      if (s.id.startsWith('L')) return wings.includes('left');
      if (s.id.startsWith('R')) return wings.includes('right');
      return true;
    });
  }, [wings, sectorIds]);

  const seats = useMemo(() => {
    const list = [];
    sectors.forEach((sector, sIdx) => {
      const rotY = sector.rotation[1];
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      for (let row = 0; row < 3; row++) {
        for (let col = -3; col <= 3; col++) {
          const lx = col * 1.25;
          const lz = -1.6 + row * 1.4;
          const wx = sector.position[0] + lx * cos + lz * sin;
          const wz = sector.position[2] - lx * sin + lz * cos;
          list.push({
            x: wx,
            y: 0.45 + row * 1.15,
            z: wz,
            rotY,
            phase: sIdx * 1.3 + (row * 7 + col) * 0.6,
          });
        }
      }
    });
    return list;
  }, [sectors]);

  useFrame(({ clock }) => {
    if (!bodiesRef.current) return;
    const speed = directorStateRef?.current?.currentTimeScale ?? 0.35;
    const t = clock.getElapsedTime() * (1.5 + speed * 3.0);

    for (let i = 0; i < seats.length; i++) {
      const s = seats[i];
      const bob = Math.abs(Math.sin(t + s.phase)) * (0.04 + speed * 0.08);
      dummy.position.set(s.x, s.y + 0.55 + bob, s.z);
      dummy.rotation.set(0, s.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bodiesRef.current.setMatrixAt(i, dummy.matrix);
    }
    bodiesRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="Phase5E_CrowdBleachersFallback">
      {sectors.map((sector) => (
        <group key={`fb-${sector.id}`} position={sector.position} rotation={sector.rotation}>
          {[0, 1, 2].map((r) => (
            <mesh key={`fb-${sector.id}-${r}`} position={[0, 0.25 + r * 1.15, -1.6 + r * 1.4]} receiveShadow>
              <boxGeometry args={[10.0, 0.5 + r * 0.5, 1.35]} />
              <meshStandardMaterial color="#1f1812" roughness={0.55} metalness={0.15} />
            </mesh>
          ))}
        </group>
      ))}
      {seats.length > 0 && (
        <instancedMesh ref={bodiesRef} args={[null, null, seats.length]}>
          <capsuleGeometry args={[0.24, 0.55, 6, 12]} />
          <meshStandardMaterial color="#3c4856" roughness={0.4} metalness={0.35} />
        </instancedMesh>
      )}
    </group>
  );
}

export default CrowdBleachersFallback;
