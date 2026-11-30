import { useEffect, useRef } from 'react';
import { experienceEventBus, EXPERIENCE_EVENTS } from '../services/experienceEventBus.js';

export const STAGE_ENERGY_LEVELS = Object.freeze({
  idle: 0.22,
  pitch: 0.35,
  voting: 0.70,
  urgency: 0.95,
  chairBurst: 1.45,
  celebration: 1.65,
});

export function getBaseTimeScaleForStage(stageName = 'Waiting', { isUrgent = false, isVotingAllowed = false } = {}) {
  if (isUrgent) return STAGE_ENERGY_LEVELS.urgency;
  if (stageName === 'VotingOpen' || isVotingAllowed) return STAGE_ENERGY_LEVELS.voting;
  if (stageName === 'PitchRunning' || stageName === 'QA') return STAGE_ENERGY_LEVELS.pitch;
  if (stageName === 'VotingClosed' || stageName === 'Finished') return STAGE_ENERGY_LEVELS.pitch;
  return STAGE_ENERGY_LEVELS.idle;
}

/**
 * useAudienceDirector — Orquestra energia da plateia e bursts de partículas
 * exclusivamente a partir de eventos reais do ExperienceEventBus (Fase 5E).
 *
 * Nunca dispara reações retroativas em montagem inicial, F5 ou reidratação REST.
 */
export function useAudienceDirector({ pitchState = null, onBurst = null } = {}) {
  const stageName = pitchState?.stage || pitchState?.stageName || 'Waiting';
  const isVotingAllowed = Boolean(pitchState?.isVotingAllowed);
  const remSec = typeof pitchState?.remainingSeconds === 'number' ? Math.round(pitchState.remainingSeconds) : null;
  const isTimed = ['PitchRunning', 'QA', 'VotingOpen'].includes(stageName);
  const isUrgent = isTimed && !pitchState?.isPaused && remSec !== null && remSec > 0 && remSec <= 15;

  const baseTimeScale = getBaseTimeScaleForStage(stageName, { isUrgent, isVotingAllowed });

  const stateRef = useRef({
    baseTimeScale,
    targetTimeScale: baseTimeScale,
    currentTimeScale: baseTimeScale,
    boostUntilMs: 0,
    boostTimeScale: baseTimeScale,
    emissiveBoost: 0,
  });

  const onBurstRef = useRef(onBurst);
  onBurstRef.current = onBurst;

  useEffect(() => {
    stateRef.current.baseTimeScale = baseTimeScale;
    if (performance.now() >= stateRef.current.boostUntilMs) {
      stateRef.current.targetTimeScale = baseTimeScale;
    }
  }, [baseTimeScale]);

  useEffect(() => {
    const triggerBoost = (scale, durationMs, emissive = 0.25) => {
      const now = performance.now();
      stateRef.current.boostTimeScale = scale;
      stateRef.current.boostUntilMs = now + durationMs;
      stateRef.current.targetTimeScale = scale;
      stateRef.current.emissiveBoost = emissive;
    };

    const unsub = experienceEventBus.subscribeMany({
      [EXPERIENCE_EVENTS.CHAIR_PRESSED]: (env) => {
        const chairId = Number(env?.payload?.chairId || 0);
        triggerBoost(STAGE_ENERGY_LEVELS.chairBurst, 2500, 0.22);
        if (onBurstRef.current) {
          onBurstRef.current({ kind: 'chair', chairId });
        }
      },
      [EXPERIENCE_EVENTS.VOTING_STARTED]: () => {
        triggerBoost(0.95, 1600, 0.14);
      },
      [EXPERIENCE_EVENTS.TIMER_URGENCY]: () => {
        stateRef.current.baseTimeScale = STAGE_ENERGY_LEVELS.urgency;
        if (performance.now() >= stateRef.current.boostUntilMs) {
          stateRef.current.targetTimeScale = STAGE_ENERGY_LEVELS.urgency;
        }
      },
      [EXPERIENCE_EVENTS.WINNER_REVEALED]: () => {
        triggerBoost(STAGE_ENERGY_LEVELS.celebration, 5000, 0.40);
        if (onBurstRef.current) {
          onBurstRef.current({ kind: 'winner' });
        }
      },
      [EXPERIENCE_EVENTS.VOTING_FINISHED]: () => {
        stateRef.current.boostUntilMs = 0;
        stateRef.current.emissiveBoost = 0;
        stateRef.current.baseTimeScale = STAGE_ENERGY_LEVELS.pitch;
        stateRef.current.targetTimeScale = STAGE_ENERGY_LEVELS.pitch;
      },
      [EXPERIENCE_EVENTS.ARENA_RESET]: () => {
        stateRef.current.boostUntilMs = 0;
        stateRef.current.emissiveBoost = 0;
        stateRef.current.baseTimeScale = STAGE_ENERGY_LEVELS.idle;
        stateRef.current.targetTimeScale = STAGE_ENERGY_LEVELS.idle;
        if (onBurstRef.current) {
          onBurstRef.current({ kind: 'reset' });
        }
      },
    });

    return () => unsub();
  }, []);

  return stateRef;
}

export default useAudienceDirector;
