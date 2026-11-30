import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

/**
 * CrowdBleachersFallback — Arquibancada procedural ultra-leve em InstancedMesh.
 * Utilizada automaticamente caso o GLB esteja desabilitado (?crowd=off) ou falhe em WebGL.
 */
export function CrowdBleachersFallback({ wings = ['left', 'right'], directorStateRef = null }) {
  const bodiesRef = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const seats = useMemo(() => {
    const list = [];
    const wingConfigs = [];
    if (wings.includes('left')) wingConfigs.push({ pos: [-14.8, 0, 1.5], rotY: 1.05 });
    if (wings.includes('right')) wingConfigs.push({ pos: [14.8, 0, 1.5], rotY: -1.05 });

    wingConfigs.forEach((w) => {
      const cos = Math.cos(w.rotY);
      const sin = Math.sin(w.rotY);
      for (let row = 0; row < 3; row++) {
        for (let col = -3; col <= 3; col++) {
          const lx = col * 1.25;
          const lz = -1.6 + row * 1.4;
          const wx = w.pos[0] + lx * cos + lz * sin;
          const wz = w.pos[2] - lx * sin + lz * cos;
          list.push({ x: wx, y: 0.45 + row * 1.15, z: wz, rotY: w.rotY, phase: (row * 7 + col) * 0.6 });
        }
      }
    });
    return list;
  }, [wings]);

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
    <group>
      {wings.includes('left') && (
        <group position={[-14.8, 0, 1.5]} rotation={[0, 1.05, 0]}>
          {[0, 1, 2].map((r) => (
            <mesh key={`fb-l-${r}`} position={[0, 0.25 + r * 1.15, -1.6 + r * 1.4]} receiveShadow>
              <boxGeometry args={[10.0, 0.5 + r * 0.5, 1.35]} />
              <meshStandardMaterial color="#1f1812" roughness={0.55} metalness={0.15} />
            </mesh>
          ))}
        </group>
      )}
      {wings.includes('right') && (
        <group position={[14.8, 0, 1.5]} rotation={[0, -1.05, 0]}>
          {[0, 1, 2].map((r) => (
            <mesh key={`fb-r-${r}`} position={[0, 0.25 + r * 1.15, -1.6 + r * 1.4]} receiveShadow>
              <boxGeometry args={[10.0, 0.5 + r * 0.5, 1.35]} />
              <meshStandardMaterial color="#1f1812" roughness={0.55} metalness={0.15} />
            </mesh>
          ))}
        </group>
      )}
      <instancedMesh ref={bodiesRef} args={[null, null, seats.length]}>
        <capsuleGeometry args={[0.24, 0.55, 6, 12]} />
        <meshStandardMaterial color="#3c4856" roughness={0.4} metalness={0.35} />
      </instancedMesh>
    </group>
  );
}

export default CrowdBleachersFallback;
