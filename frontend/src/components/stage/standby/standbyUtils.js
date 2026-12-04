/**
 * standbyUtils.js — Constantes e cinemática determinística do Standby CPTM (P6.3 / P6.4)
 */

export const STATION_GLB_PATH = '/models/train-station.glb';
export const CPTM_TRAIN_GLB_PATH = '/models/cptm-serie-9000.glb';

// Cada carro sanitizado mede ~16.038m em Z; acoplamento em Z=0 une sanfona com sanfona (-8.02 e +8.02)
export const SINGLE_CAR_HALF_OFFSET_Z = 8.02;
export const TRAVEL_DISTANCE_Z = 82;
export const LOOP_DURATION_SEC = 26;

/**
 * Calcula a posição Z e visibilidade da composição ao longo de um ciclo contínuo de 26s:
 * - [0s..8s]:   Entrada suave (-82m -> 0m) com desaceleração easeOutCubic
 * - [8s..14s]:  Parada contemplativa na plataforma (z = 0m)
 * - [14s..22s]: Partida suave (0m -> +82m) com aceleração easeInCubic
 * - [22s..26s]: Reposicionamento oculto fora do campo de visão/neblina (-82m)
 */
export function computeTrainKinematics(elapsedSec) {
  const t = ((elapsedSec % LOOP_DURATION_SEC) + LOOP_DURATION_SEC) % LOOP_DURATION_SEC;

  if (t < 8) {
    const u = t / 8;
    const easeOut = 1 - Math.pow(1 - u, 3);
    return { z: -TRAVEL_DISTANCE_Z * (1 - easeOut), visible: true, speedRatio: 1 - u, phase: 'arriving' };
  }
  if (t < 14) {
    return { z: 0, visible: true, speedRatio: 0, phase: 'stopped' };
  }
  if (t < 22) {
    const u = (t - 14) / 8;
    const easeIn = Math.pow(u, 3);
    return { z: TRAVEL_DISTANCE_Z * easeIn, visible: true, speedRatio: u, phase: 'departing' };
  }
  return { z: -TRAVEL_DISTANCE_Z, visible: false, speedRatio: 0, phase: 'hidden-reset' };
}

export const STANDBY_CAMERA_ORBIT_BOUNDS = Object.freeze({
  minAzimuth: -0.18,
  maxAzimuth: 0.18,
  minPolar: 1.47,
  maxPolar: 1.54,
  minDistance: 18.5,
  maxDistance: 29.0,
  minFov: 38,
  maxFov: 62,
  defaultTarget: [-0.2, 1.25, -4.0],
});

function clampVal(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function clampStandbyOrbit(orbit = {}) {
  const b = STANDBY_CAMERA_ORBIT_BOUNDS;
  const rawTarget = Array.isArray(orbit.target) && orbit.target.length === 3 ? orbit.target : b.defaultTarget;
  return {
    azimuth: clampVal(orbit.azimuth, b.minAzimuth, b.maxAzimuth, 0),
    polar: clampVal(orbit.polar, b.minPolar, b.maxPolar, 1.46),
    distance: clampVal(orbit.distance, b.minDistance, b.maxDistance, 22.8),
    fov: clampVal(orbit.fov, b.minFov, b.maxFov, 46),
    target: [
      clampVal(rawTarget[0], -2.0, 2.0, b.defaultTarget[0]),
      clampVal(rawTarget[1], 0.8, 2.2, b.defaultTarget[1]),
      clampVal(rawTarget[2], -6.0, 1.0, b.defaultTarget[2]),
    ],
  };
}

export function orbitToCartesian(orbit = {}) {
  const c = clampStandbyOrbit(orbit);
  const sinP = Math.sin(c.polar);
  let x = c.target[0] + c.distance * sinP * Math.sin(c.azimuth);
  const y = c.target[1] + c.distance * Math.cos(c.polar);
  let z = c.target[2] + c.distance * sinP * Math.cos(c.azimuth);

  // Guarda física: impede a câmera de invadir o gabarito do trem na Via 2
  if (Math.abs(x) < 1.85 && z < 17.5) {
    z = 17.5;
  }

  return {
    position: [+x.toFixed(3), +y.toFixed(3), +z.toFixed(3)],
    target: c.target,
    fov: c.fov,
  };
}

export function cartesianToOrbit(position = [2.4, 2.05, 19.5], target = [-0.2, 1.25, -4.0], fov = 46) {
  const dx = position[0] - target[0];
  const dy = position[1] - target[1];
  const dz = position[2] - target[2];
  const distance = Math.hypot(dx, dy, dz) || 22.8;
  const polar = Math.acos(Math.max(-1, Math.min(1, dy / distance)));
  const azimuth = Math.atan2(dx, dz);
  return clampStandbyOrbit({ azimuth, polar, distance, target, fov });
}
