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
