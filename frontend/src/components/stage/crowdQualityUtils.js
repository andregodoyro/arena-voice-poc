/**
 * crowdQualityUtils.js — Qualidade Adaptativa Progressiva, LOD e Telemetria (P5.3 / P5.4)
 *
 * Funções puras testáveis em Node e reutilizadas pelos componentes 3D do Stage.
 */

export const CROWD_QUALITY_TIERS = Object.freeze(['full', 'balanced', 'reduced', 'low', 'off']);

const REDUCED_COMPLEMENT_IDS = Object.freeze(['L2', 'R2']);
const LOW_COMPLEMENT_IDS = Object.freeze(['L1', 'L3', 'R1', 'R3']);
const EMPTY_IDS = Object.freeze([]);

export function parseCrowdQualityParam(search = '') {
  if (!search) return 'full';
  const param = new URLSearchParams(search).get('crowd');
  if (param === 'off' || param === 'low' || param === 'reduced' || param === 'balanced') {
    return param;
  }
  return 'full';
}

export function isPerfTelemetryEnabled(search = '') {
  if (!search) return false;
  const param = new URLSearchParams(search).get('perf');
  return param === '1' || param === 'true';
}

/**
 * Setores complementares preenchidos pelo Fallback InstancedMesh para preservar
 * a densidade visual da arquibancada completa quando menos setores GLB são animados.
 */
export function getFallbackComplementIds(mode = 'full') {
  if (mode === 'reduced') return REDUCED_COMPLEMENT_IDS;
  if (mode === 'low') return LOW_COMPLEMENT_IDS;
  return EMPTY_IDS;
}

/**
 * Define o stride de atualização de animação por setor e tier de qualidade.
 * Retorno Infinity significa pose congelada (0 updates de AnimationMixer após pose inicial).
 */
export function getAnimationStrideForSector(tier, isBoosted, effectiveMode) {
  if (effectiveMode === 'off') return Infinity;
  if (effectiveMode === 'balanced') {
    if (tier === 'back') return Infinity;
    return isBoosted ? 2 : 3;
  }
  if (effectiveMode === 'reduced' || effectiveMode === 'low') {
    return isBoosted ? 2 : 3;
  }
  // 'full': front/mid a ~30Hz (60Hz sob boost), back a ~20Hz (~30Hz sob boost)
  if (tier === 'back') {
    return isBoosted ? 2 : 3;
  }
  return isBoosted ? 1 : 2;
}

const DOWNGRADE_THRESHOLDS_SEC = Object.freeze({
  full: { next: 'balanced', avgDeltaGt: 0.032 },
  balanced: { next: 'reduced', avgDeltaGt: 0.042 },
  reduced: { next: 'low', avgDeltaGt: 0.052 },
});

const UPGRADE_THRESHOLDS_SEC = Object.freeze({
  low: { next: 'reduced', avgDeltaLt: 0.019 },
  reduced: { next: 'balanced', avgDeltaLt: 0.019 },
  balanced: { next: 'full', avgDeltaLt: 0.018 },
});

const TIER_RANK = Object.freeze({
  full: 0,
  balanced: 1,
  reduced: 2,
  low: 3,
  off: 4,
});

export function createAdaptiveTracker(nowMs = 0) {
  return {
    frames: 0,
    totalDelta: 0,
    healthyWindows: 0,
    lastTransitionMs: nowMs,
  };
}

/**
 * Avalia uma janela de frames e retorna `{ nextMode, reason }` se houver transição
 * ou `null` caso o tier atual deva ser mantido.
 */
export function evaluateAdaptiveStep(
  currentMode,
  avgDeltaSec,
  nowMs,
  tracker,
  maxAllowedMode = 'full',
  cooldownMs = 8000
) {
  if (currentMode === 'off') return null;
  if (nowMs - tracker.lastTransitionMs < cooldownMs) {
    return null;
  }

  const downRule = DOWNGRADE_THRESHOLDS_SEC[currentMode];
  if (downRule && avgDeltaSec > downRule.avgDeltaGt) {
    tracker.healthyWindows = 0;
    tracker.lastTransitionMs = nowMs;
    return { nextMode: downRule.next, reason: 'downgrade' };
  }

  const upRule = UPGRADE_THRESHOLDS_SEC[currentMode];
  const minAllowedRank = TIER_RANK[maxAllowedMode] ?? 0;
  const candidateRank = upRule ? TIER_RANK[upRule.next] ?? 0 : 99;

  if (upRule && avgDeltaSec < upRule.avgDeltaLt && candidateRank >= minAllowedRank) {
    tracker.healthyWindows += 1;
    // Exige 3 janelas saudáveis consecutivas (~4s) para evitar oscilação
    if (tracker.healthyWindows >= 3 && nowMs - tracker.lastTransitionMs >= cooldownMs * 1.5) {
      tracker.healthyWindows = 0;
      tracker.lastTransitionMs = nowMs;
      return { nextMode: upRule.next, reason: 'recovery' };
    }
  } else {
    tracker.healthyWindows = 0;
  }

  return null;
}

const CAMERA_PRESETS = Object.freeze({
  frontal: { position: [0, 5.4, 21.5], target: [0, 3.4, -3.0], fov: 52 },
  wide: { position: [0, 8.6, 26.5], target: [0, 3.2, -1.8], fov: 58 },
  left: { position: [-10.5, 5.4, 17.5], target: [0, 3.0, -3.0], fov: 52 },
  right: { position: [10.5, 5.4, 17.5], target: [0, 3.0, -3.0], fov: 52 },
});

/**
 * Calcula posição, target e FOV responsivo para preservar visibilidade do palco,
 * telão e setores de arquibancada em telas 16:9 e janelas mais estreitas.
 */
export function computeStageCameraConfig(viewMode = 'frontal', aspectRatio = 16 / 9) {
  const preset = CAMERA_PRESETS[viewMode] || CAMERA_PRESETS.frontal;
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 16 / 9;

  // Em viewports estreitos (< 1.55), compensa FOV vertical para evitar corte lateral das cadeiras/arquibancada
  const narrowDelta = Math.max(0, 1.55 - Math.max(0.75, safeAspect));
  const responsiveFov = Math.min(68, +(preset.fov + narrowDelta * 14).toFixed(2));

  return {
    viewMode: CAMERA_PRESETS[viewMode] ? viewMode : 'frontal',
    position: preset.position,
    target: preset.target,
    baseFov: preset.fov,
    fov: responsiveFov,
  };
}

export function applyCameraFov(cameraObj, targetFov) {
  if (!cameraObj || Math.abs(cameraObj.fov - targetFov) <= 0.1) return;
  cameraObj.fov = targetFov;
  cameraObj.updateProjectionMatrix();
}

