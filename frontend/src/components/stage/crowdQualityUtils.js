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
