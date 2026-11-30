import React, { useMemo, useRef, useImperativeHandle, forwardRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

const MAX_PARTICLES = 160;

/**
 * AudienceReactionsFX — Sistema leve de partículas cênicas sincronizado
 * exclusivamente aos eventos reais ChairPressed e WinnerRevealed (Fase 5E).
 * Draw call único (Points) com zero alocações no render loop.
 */
export const AudienceReactionsFX = forwardRef(function AudienceReactionsFX(
  { primaryColor = '#ef233c', secondaryColor = '#fbbf24' },
  ref
) {
  const pointsRef = useRef();

  const pool = useMemo(() => {
    const positions = new Float32Array(MAX_PARTICLES * 3);
    const velocities = new Float32Array(MAX_PARTICLES * 3);
    const colors = new Float32Array(MAX_PARTICLES * 3);
    const life = new Float32Array(MAX_PARTICLES);
    const maxLife = new Float32Array(MAX_PARTICLES);

    // Inicializa partículas fora do frustum
    for (let i = 0; i < MAX_PARTICLES; i++) {
      positions[i * 3 + 1] = -100;
      life[i] = 0;
      maxLife[i] = 1;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    return { geometry, positions, velocities, colors, life, maxLife, cursor: 0 };
  }, []);

  const spawnBurst = (origin, count, colorHexA, colorHexB, spread = 2.5, speedY = 4.5) => {
    const cA = new THREE.Color(colorHexA);
    const cB = new THREE.Color(colorHexB);

    for (let k = 0; k < count; k++) {
      const idx = pool.cursor;
      pool.cursor = (pool.cursor + 1) % MAX_PARTICLES;

      const angle = Math.random() * Math.PI * 2;
      const radial = (0.3 + Math.random() * 0.7) * spread;

      pool.positions[idx * 3] = origin[0] + (Math.random() - 0.5) * 0.9;
      pool.positions[idx * 3 + 1] = origin[1];
      pool.positions[idx * 3 + 2] = origin[2] + (Math.random() - 0.5) * 0.9;

      pool.velocities[idx * 3] = Math.cos(angle) * radial;
      pool.velocities[idx * 3 + 1] = speedY * (0.65 + Math.random() * 0.7);
      pool.velocities[idx * 3 + 2] = Math.sin(angle) * radial;

      const mix = Math.random();
      pool.colors[idx * 3] = cA.r * (1 - mix) + cB.r * mix;
      pool.colors[idx * 3 + 1] = cA.g * (1 - mix) + cB.g * mix;
      pool.colors[idx * 3 + 2] = cA.b * (1 - mix) + cB.b * mix;

      pool.maxLife[idx] = 1.4 + Math.random() * 1.1;
      pool.life[idx] = pool.maxLife[idx];
    }

    pool.geometry.attributes.position.needsUpdate = true;
    pool.geometry.attributes.color.needsUpdate = true;
  };

  useImperativeHandle(ref, () => ({
    triggerChairBurst(chairId) {
      const idx = Math.max(1, Math.min(5, Number(chairId) || 3)) - 1;
      const t = (idx - 2) / 2;
      const origin = [t * 6.4, 1.4, 4.2 + Math.abs(t) * 0.85];
      spawnBurst(origin, 32, primaryColor, secondaryColor, 2.2, 4.2);
      // Eco discreto nas alas laterais da plateia
      spawnBurst([-14.0, 2.2, 1.5], 12, secondaryColor, '#ffffff', 3.2, 3.6);
      spawnBurst([14.0, 2.2, 1.5], 12, secondaryColor, '#ffffff', 3.2, 3.6);
    },
    triggerWinnerBurst() {
      spawnBurst([0, 1.6, -3.2], 70, '#fbbf24', primaryColor, 4.6, 6.2);
      spawnBurst([-14.0, 2.5, 1.5], 35, '#fbbf24', '#ffffff', 4.2, 5.2);
      spawnBurst([14.0, 2.5, 1.5], 35, '#fbbf24', '#ffffff', 4.2, 5.2);
    },
    clearAll() {
      for (let i = 0; i < MAX_PARTICLES; i++) {
        pool.life[i] = 0;
        pool.positions[i * 3 + 1] = -100;
      }
      pool.geometry.attributes.position.needsUpdate = true;
    },
  }));

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    let dirty = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (pool.life[i] <= 0) continue;
      dirty = true;
      pool.life[i] -= dt;

      if (pool.life[i] <= 0) {
        pool.positions[i * 3 + 1] = -100;
        continue;
      }

      pool.velocities[i * 3 + 1] -= 3.8 * dt; // gravidade suave
      pool.positions[i * 3] += pool.velocities[i * 3] * dt;
      pool.positions[i * 3 + 1] += pool.velocities[i * 3 + 1] * dt;
      pool.positions[i * 3 + 2] += pool.velocities[i * 3 + 2] * dt;
    }

    if (dirty) {
      pool.geometry.attributes.position.needsUpdate = true;
    }
  });

  return (
    <points ref={pointsRef} geometry={pool.geometry} frustumCulled={false}>
      <pointsMaterial
        size={0.18}
        vertexColors
        transparent
        opacity={0.92}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </points>
  );
});

export default AudienceReactionsFX;
