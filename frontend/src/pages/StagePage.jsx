import React, { useContext, useEffect, useRef, useState } from 'react';
import { getExperienceDefinition } from '../experiences/experienceRegistry';
import { StudioCanvas } from '../components/StudioCanvas';
import { AudioUnlockOverlay } from '../components/stage/AudioUnlockOverlay';
import { useStageAudioDirector } from '../hooks/useStageAudioDirector';
import OperatorContext from '../contexts/OperatorContext';

/**
 * StagePage — Superfície de Apresentação ao Público (Telão 3D).
 * 
 * Milestone 2D.1: Infraestrutura de Dados, Contexto e HUD Cênico.
 * Milestone 5A: Audio Engine Infrastructure & Visual Rendering Foundation (ADR-026).
 * Milestone 5B: Audio & Visual Event Synchronization (ADR-027).
 * 
 * Experiência pública limpa e cinematográfica (ADR-009):
 * - Consome dados autoritativos do OperatorContext: chairs, currentProject e currentEvent;
 * - Transmite metadados do evento ativo e do pitch para a camada pública StageHUD;
 * - Mantém a cena 3D procedural do Voice Studio reativa aos estágios e cadeiras;
 * - useStageAudioDirector: orquestra a resposta de áudio procedural coordenada
 *   para ChairTurned, VotingOpen, Timer15Seconds, VotingClosed, UnanimousApproval e Reset;
 * - AudioUnlockOverlay garante conformidade com políticas de autoplay do navegador;
 * - Superfície 100% contemplativa, sem botões ou controles de rede.
 */
export function StagePage({
  chairs: propsChairs,
  currentProject: propsProject,
  currentEvent: propsEvent,
  pitchState: propsPitchState,
  jury: propsJury,
  experienceState: propsExperienceState,
}) {
  const context = useContext(OperatorContext);
  const chairs = propsChairs || context?.chairs || [];
  const currentProject = propsProject || context?.currentProject || null;
  const currentEvent = propsEvent || context?.currentEvent || null;
  const pitchState = propsPitchState || context?.pitchState || null;
  const jury = propsJury || context?.jury || [];
  const experienceState = propsExperienceState || context?.experienceState || null;

  const authoritativeExperienceId = experienceState?.activeExperienceId || 'live-show';
  const [renderedExperienceId, setRenderedExperienceId] = useState(authoritativeExperienceId);
  const [curtainOpacity, setCurtainOpacity] = useState(0);
  const transitionTimersRef = useRef([]);

  useEffect(() => {
    const clearPendingTimers = () => {
      for (const id of transitionTimersRef.current) {
        window.clearTimeout(id);
      }
      transitionTimersRef.current = [];
    };

    if (authoritativeExperienceId === renderedExperienceId) {
      return clearPendingTimers;
    }

    clearPendingTimers();
    const nextDef = getExperienceDefinition(authoritativeExperienceId);
    nextDef.preload?.();

    const fadeStartTimer = window.setTimeout(() => {
      setCurtainOpacity(1);
    }, 0);

    const swapSceneTimer = window.setTimeout(() => {
      setRenderedExperienceId(authoritativeExperienceId);
      const fadeInTimer = window.setTimeout(() => {
        setCurtainOpacity(0);
      }, 140);
      transitionTimersRef.current.push(fadeInTimer);
    }, 420);

    transitionTimersRef.current.push(fadeStartTimer, swapSceneTimer);
    return clearPendingTimers;
  }, [authoritativeExperienceId, renderedExperienceId]);

  const activeDefinition = getExperienceDefinition(renderedExperienceId);
  const HudComponent = activeDefinition.hudComponent;

  // ── Diretor de Áudio Cênico Sincronizado (Milestone 5B) ────────────────────
  useStageAudioDirector({
    chairs,
    pitchState,
  });

  return (
    <main
      data-experience-id={activeDefinition.id}
      style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}
    >
      {/* 3D Canvas Layer Único — Alterna Cena e Câmera sem montar duas cenas simultâneas (P6.5) */}
      <StudioCanvas
        chairs={chairs}
        branding={currentEvent?.branding}
        pitchState={pitchState}
        currentProject={currentProject}
        currentEvent={currentEvent}
        experienceId={activeDefinition.id}
        experienceState={experienceState}
      />

      {/* HUD Contemplativa Específica da Experiência Ativa (0 controles operacionais) */}
      <HudComponent
        chairs={chairs}
        currentProject={currentProject}
        currentEvent={currentEvent}
        pitchState={pitchState}
        jury={jury}
        branding={currentEvent?.branding}
        experienceState={experienceState}
      />

      {/* Cortina de transição suave entre cenas 3D */}
      <div
        aria-hidden="true"
        data-testid="stage-transition-curtain"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 35,
          backgroundColor: '#05070b',
          opacity: curtainOpacity,
          transition: 'opacity 420ms ease-in-out',
          pointerEvents: 'none',
        }}
      />

      {/* Audio Unlock Overlay — Conformidade com políticas de autoplay (Milestone 5A, ADR-026) */}
      <AudioUnlockOverlay />
    </main>
  );
}

export default StagePage;
