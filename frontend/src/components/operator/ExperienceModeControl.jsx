import React, { useState, useEffect } from 'react';
import {
  Train,
  Tv,
  Sliders,
  AlertTriangle,
  Clock,
  Check,
  RotateCcw,
  Coffee,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { useOperatorContext } from '../../contexts/OperatorContext';

const CONTROL_MODES = [
  { id: 'manual', label: 'Manual', hint: 'Operador decide todas as trocas' },
  { id: 'automatic', label: 'Automático', hint: 'Regras do ciclo de evento' },
  { id: 'hybrid', label: 'Híbrido', hint: 'Automático com override manual' },
];

const STANDBY_PRESETS = [
  {
    id: 'welcome',
    label: 'Boas-vindas',
    headline: 'Bem-vindos ao Arena Voice',
    subtext: 'A experiência começará em breve',
  },
  {
    id: 'interval',
    label: 'Intervalo',
    headline: 'Voltamos em instantes',
    subtext: 'Intervalo técnico',
  },
  {
    id: 'waiting-next',
    label: 'Próximo pitch',
    headline: 'Prepare-se para o próximo projeto',
    subtext: 'Em instantes no palco',
  },
  {
    id: 'closing',
    label: 'Encerramento',
    headline: 'Obrigado por acompanhar o Arena Voice',
    subtext: 'Evento encerrado',
  },
  {
    id: 'scene-only',
    label: 'Somente cena 3D',
    headline: '',
    subtext: '',
  },
];

const TRIGGER_OPTIONS = [
  {
    key: 'triggerOnEventStartBeforeFirstPitch',
    label: 'Antes do 1º pitch',
    hint: 'Ao ativar o evento antes da primeira apresentação',
  },
  {
    key: 'triggerWhenNoActiveProject',
    label: 'Sem projeto selecionado',
    hint: 'Quando a sessão estiver sem projeto ativo',
  },
  {
    key: 'triggerAfterPitchFinished',
    label: 'Após pitch finalizado',
    hint: 'Quando o pitch entrar no estágio Finished',
  },
  {
    key: 'triggerAfterVotingClosed',
    label: 'Após votação encerrada',
    hint: 'Ao encerrar votação e arquivar rodada',
  },
  {
    key: 'triggerDuringBreak',
    label: 'Durante intervalo / pausa',
    hint: 'Quando operador marcar intervalo ou pausar',
  },
  {
    key: 'triggerAfterEventFinished',
    label: 'Após encerrar evento',
    hint: 'Quando o evento ativo for encerrado',
  },
];

const ACTIVE_PITCH_STAGES = new Set(['PitchRunning', 'QA', 'VotingOpen']);

function createDraftFromState(experienceState) {
  const policy = experienceState?.policy || {};
  return {
    standbyPreset: experienceState?.standbyPreset || 'welcome',
    standbyHeadline: experienceState?.standbyHeadline ?? 'Bem-vindos ao Arena Voice',
    standbySubtext: experienceState?.standbySubtext ?? 'A experiência começará em breve',
    triggerOnEventStartBeforeFirstPitch: Boolean(policy.triggerOnEventStartBeforeFirstPitch),
    triggerWhenNoActiveProject: Boolean(policy.triggerWhenNoActiveProject),
    triggerAfterPitchFinished: Boolean(policy.triggerAfterPitchFinished),
    triggerAfterVotingClosed: Boolean(policy.triggerAfterVotingClosed),
    triggerDuringBreak: Boolean(policy.triggerDuringBreak),
    triggerAfterEventFinished: Boolean(policy.triggerAfterEventFinished),
    activationDelaySeconds: Number(policy.activationDelaySeconds ?? 0),
    minimumHoldSeconds: Number(policy.minimumHoldSeconds ?? 0),
    autoReturnOnPitchStart: policy.autoReturnOnPitchStart !== false,
    autoReturnOnVotingStart: policy.autoReturnOnVotingStart !== false,
    afterEventBehavior: policy.afterEventBehavior || 'switch-to-standby',
    defaultSessionExperienceId: policy.defaultSessionExperienceId || 'live-show',
    standbyAudioEnabled: policy.standbyAudioEnabled !== false,
  };
}

function buildPolicyPayload(draft) {
  return {
    triggerOnEventStartBeforeFirstPitch: draft.triggerOnEventStartBeforeFirstPitch,
    triggerWhenNoActiveProject: draft.triggerWhenNoActiveProject,
    triggerAfterPitchFinished: draft.triggerAfterPitchFinished,
    triggerAfterVotingClosed: draft.triggerAfterVotingClosed,
    triggerDuringBreak: draft.triggerDuringBreak,
    triggerAfterEventFinished: draft.triggerAfterEventFinished,
    activationDelaySeconds: Math.max(0, Math.min(300, Number(draft.activationDelaySeconds) || 0)),
    minimumHoldSeconds: Math.max(0, Math.min(600, Number(draft.minimumHoldSeconds) || 0)),
    autoReturnOnPitchStart: draft.autoReturnOnPitchStart,
    autoReturnOnVotingStart: draft.autoReturnOnVotingStart,
    afterEventBehavior: draft.afterEventBehavior,
    defaultSessionExperienceId: draft.defaultSessionExperienceId,
    standbyAudioEnabled: draft.standbyAudioEnabled,
  };
}

/**
 * Formulário sincronizado com `experienceState?.updatedAt` via key externa para
 * refletir estado autoritativo sem `setState` síncrono em `useEffect`.
 */
function ExperiencePolicyForm({ experienceState, isSubmitting, onApplyConfig }) {
  const [draft, setDraft] = useState(() => createDraftFromState(experienceState));
  const [dirty, setDirty] = useState(false);

  const patchDraft = (patch) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectPreset = async (preset) => {
    const nextDraft = {
      ...draft,
      standbyPreset: preset.id,
      standbyHeadline: preset.headline,
      standbySubtext: preset.subtext,
    };
    setDraft(nextDraft);
    setDirty(false);
    await onApplyConfig({
      standbyPreset: preset.id,
      standbyHeadline: preset.headline,
      standbySubtext: preset.subtext,
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const ok = await onApplyConfig({
      standbyPreset: draft.standbyPreset,
      standbyHeadline: draft.standbyHeadline,
      standbySubtext: draft.standbySubtext,
      policy: buildPolicyPayload(draft),
    });
    if (ok) {
      setDirty(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4 pt-3 border-t border-white/10">
      {/* Presets e Mensagens do Telão */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
            Preset e Mensagem do Standby
          </span>
          {dirty && (
            <span className="text-[10px] font-semibold text-amber-300 bg-amber-950/50 border border-amber-500/30 px-2 py-0.5 rounded-full">
              Alterações pendentes
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STANDBY_PRESETS.map((preset) => {
            const selected = draft.standbyPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isSubmitting}
                data-testid={`standby-preset-${preset.id}`}
                onClick={() => handleSelectPreset(preset)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  selected
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                    : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {draft.standbyPreset !== 'scene-only' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <label className="block">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">
                Headline no Telão
              </span>
              <input
                type="text"
                maxLength={140}
                data-testid="standby-headline-input"
                value={draft.standbyHeadline}
                onChange={(e) => patchDraft({ standbyHeadline: e.target.value })}
                placeholder="Bem-vindos ao Arena Voice"
                className="w-full px-3 py-2 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white focus:outline-none focus:border-sky-400/60"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">
                Subtítulo no Telão
              </span>
              <input
                type="text"
                maxLength={220}
                data-testid="standby-subtext-input"
                value={draft.standbySubtext}
                onChange={(e) => patchDraft({ standbySubtext: e.target.value })}
                placeholder="A experiência começará em breve"
                className="w-full px-3 py-2 rounded-xl bg-slate-950/70 border border-white/10 text-xs text-white focus:outline-none focus:border-sky-400/60"
              />
            </label>
          </div>
        )}
      </div>

      {/* Regras Personalizáveis de Automação */}
      <details className="group rounded-xl bg-slate-950/40 border border-white/10 p-3" open>
        <summary className="flex items-center justify-between cursor-pointer select-none text-xs font-semibold text-gray-200">
          <span className="flex items-center gap-2">
            <Sliders className="w-3.5 h-3.5 text-sky-400" />
            Gatilhos Automáticos, Delays e Retorno ao Show
          </span>
          <span className="text-[10px] text-gray-400 group-open:hidden">Expandir</span>
          <span className="text-[10px] text-gray-400 hidden group-open:inline">Recolher</span>
        </summary>

        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TRIGGER_OPTIONS.map((opt) => (
              <label
                key={opt.key}
                className="flex items-start gap-2.5 p-2 rounded-lg bg-white/[0.03] border border-white/5 hover:border-white/15 cursor-pointer"
              >
                <input
                  type="checkbox"
                  data-testid={`policy-${opt.key}`}
                  checked={draft[opt.key]}
                  onChange={(e) => patchDraft({ [opt.key]: e.target.checked })}
                  className="mt-0.5 rounded border-white/20 bg-slate-900 text-sky-500 focus:ring-sky-500"
                />
                <span>
                  <span className="text-xs font-medium text-gray-200 block">{opt.label}</span>
                  <span className="text-[10px] text-gray-400 block">{opt.hint}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
            <label className="block">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">
                Delay de entrada (s)
              </span>
              <input
                type="number"
                min={0}
                max={300}
                data-testid="policy-activationDelaySeconds"
                value={draft.activationDelaySeconds}
                onChange={(e) => patchDraft({ activationDelaySeconds: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/10 text-xs text-white"
              />
            </label>

            <label className="block">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">
                Permanência mínima (s)
              </span>
              <input
                type="number"
                min={0}
                max={600}
                data-testid="policy-minimumHoldSeconds"
                value={draft.minimumHoldSeconds}
                onChange={(e) => patchDraft({ minimumHoldSeconds: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/10 text-xs text-white"
              />
            </label>

            <label className="block">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">
                Ao encerrar evento
              </span>
              <select
                data-testid="policy-afterEventBehavior"
                value={draft.afterEventBehavior}
                onChange={(e) => patchDraft({ afterEventBehavior: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/10 text-xs text-white"
              >
                <option value="switch-to-standby">Ir para Standby</option>
                <option value="stay-standby">Manter em Standby</option>
                <option value="keep-current">Manter cena atual</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">
                Padrão ao iniciar sessão
              </span>
              <select
                data-testid="policy-defaultSessionExperienceId"
                value={draft.defaultSessionExperienceId}
                onChange={(e) => patchDraft({ defaultSessionExperienceId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/10 text-xs text-white"
              >
                <option value="live-show">Live Show</option>
                <option value="standby-station">Standby CPTM</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="flex items-center gap-2 p-2 rounded-lg bg-white/[0.03] border border-white/5 cursor-pointer">
              <input
                type="checkbox"
                data-testid="policy-autoReturnOnPitchStart"
                checked={draft.autoReturnOnPitchStart}
                onChange={(e) => patchDraft({ autoReturnOnPitchStart: e.target.checked })}
                className="rounded border-white/20 bg-slate-900 text-emerald-500"
              />
              <span className="text-xs text-gray-200">Auto-retorno ao iniciar pitch</span>
            </label>

            <label className="flex items-center gap-2 p-2 rounded-lg bg-white/[0.03] border border-white/5 cursor-pointer">
              <input
                type="checkbox"
                data-testid="policy-autoReturnOnVotingStart"
                checked={draft.autoReturnOnVotingStart}
                onChange={(e) => patchDraft({ autoReturnOnVotingStart: e.target.checked })}
                className="rounded border-white/20 bg-slate-900 text-emerald-500"
              />
              <span className="text-xs text-gray-200">Auto-retorno ao abrir votação</span>
            </label>

            <label className="flex items-center gap-2 p-2 rounded-lg bg-white/[0.03] border border-white/5 cursor-pointer">
              <input
                type="checkbox"
                data-testid="policy-standbyAudioEnabled"
                checked={draft.standbyAudioEnabled}
                onChange={(e) => patchDraft({ standbyAudioEnabled: e.target.checked })}
                className="rounded border-white/20 bg-slate-900 text-sky-500"
              />
              <Volume2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="text-xs text-gray-200">Áudio ambiente sutil</span>
            </label>
          </div>
        </div>
      </details>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isSubmitting}
          data-testid="save-experience-policy-btn"
          className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          <span>{isSubmitting ? 'Salvando...' : 'Salvar políticas e textos'}</span>
        </button>
      </div>
    </form>
  );
}

/**
 * ExperienceModeControl — Painel operacional completo de controle da Experiência do Stage (P6.4).
 */
export function ExperienceModeControl() {
  const { experienceState, pitchState, updateExperience } = useOperatorContext();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const pendingTransitionAt = experienceState?.policy?.pendingTransitionAt;
  const pendingTargetId = experienceState?.policy?.pendingTargetExperienceId;

  useEffect(() => {
    if (!pendingTransitionAt) return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [pendingTransitionAt]);

  const activeId = experienceState?.activeExperienceId || 'live-show';
  const controlMode = experienceState?.controlMode || 'manual';
  const policy = experienceState?.policy || {};
  const isStandby = activeId === 'standby-station';
  const isPitchActive = ACTIVE_PITCH_STAGES.has(pitchState?.stage);
  const isBreakActive = isStandby && experienceState?.standbyPreset === 'interval';

  const remainingDelaySec =
    pendingTransitionAt && pendingTargetId
      ? Math.max(0, Math.ceil((new Date(pendingTransitionAt).getTime() - nowMs) / 1000))
      : null;

  const dispatchUpdate = async (payload, successMsg = null) => {
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await updateExperience(payload);
      if (successMsg) {
        setFeedback({ type: 'ok', text: successMsg });
      }
      return true;
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Falha ao atualizar experiência do Stage' });
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      data-testid="experience-mode-control"
      className="glass-panel rounded-2xl p-4 md:p-5 border border-white/10 space-y-4"
    >
      {/* Cabeçalho com Status Autoritativo Real do Telão */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
              isStandby
                ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
            }`}
          >
            {isStandby ? <Train className="w-4 h-4" /> : <Tv className="w-4 h-4" />}
          </div>
          <div>
            <span className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider block">
              Experiência do Stage
            </span>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <h2
                data-testid="stage-active-experience-label"
                className="text-sm font-bold text-white"
              >
                {isStandby ? 'Standby — Estação CPTM Série 9000' : 'Live Show — Arena Voice'}
              </h2>
              <span
                data-testid="stage-control-mode-badge"
                className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-white/10 text-gray-200 border border-white/10"
              >
                Modo: {CONTROL_MODES.find((m) => m.id === controlMode)?.label || controlMode}
              </span>
              {policy.manualOverrideActive && controlMode === 'hybrid' && (
                <span
                  data-testid="manual-override-badge"
                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-400/40"
                >
                  Override manual ativo
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Botões Diretos de Troca Imediata */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isSubmitting || isStandby}
            data-testid="activate-standby-btn"
            onClick={() =>
              dispatchUpdate(
                { activeExperienceId: 'standby-station', isManualAction: true },
                'Standby CPTM ativado no Telão'
              )
            }
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer ${
              isStandby
                ? 'bg-sky-500/20 border-sky-400/40 text-sky-200 cursor-default'
                : 'bg-sky-600/80 hover:bg-sky-500 border-sky-400/40 text-white disabled:opacity-50'
            }`}
          >
            <Train className="w-3.5 h-3.5" />
            <span>Ativar Standby CPTM</span>
          </button>

          <button
            type="button"
            disabled={isSubmitting || !isStandby}
            data-testid="activate-live-show-btn"
            onClick={() =>
              dispatchUpdate(
                { activeExperienceId: 'live-show', isManualAction: true },
                'Live Show restaurado no Telão'
              )
            }
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer ${
              !isStandby
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 cursor-default'
                : 'bg-emerald-600/80 hover:bg-emerald-500 border-emerald-400/40 text-white disabled:opacity-50'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Retornar ao Live Show</span>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            data-testid="toggle-break-btn"
            onClick={() =>
              dispatchUpdate(
                isBreakActive
                  ? { activeExperienceId: 'live-show', isManualAction: true }
                  : {
                      activeExperienceId: 'standby-station',
                      standbyPreset: 'interval',
                      standbyHeadline: 'INTERVALO NA ARENA',
                      standbySubtext: 'Voltamos em instantes com o próximo bloco de apresentações.',
                      isManualAction: true,
                    },
                isBreakActive ? 'Intervalo encerrado — retornando ao Live Show' : 'Intervalo ativado no Telão'
              )
            }
            className={`px-3 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer ${
              isBreakActive
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-gray-300'
            }`}
            title="Sinalizar intervalo operacional para regras automáticas"
          >
            <Coffee className="w-3.5 h-3.5" />
            <span>{isBreakActive ? 'Encerrar intervalo' : 'Intervalo'}</span>
          </button>

          {policy.manualOverrideActive && controlMode === 'hybrid' && (
            <button
              type="button"
              disabled={isSubmitting}
              data-testid="clear-override-btn"
              onClick={() => dispatchUpdate({ resetManualOverride: true }, 'Override manual limpo')}
              className="px-3 py-2 rounded-xl text-xs font-semibold border border-amber-400/40 bg-amber-950/40 hover:bg-amber-900/50 text-amber-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Limpar override</span>
            </button>
          )}
        </div>
      </div>

      {/* Alerta Crítico: Pitch / Votação em andamento enquanto Telão está em Standby */}
      {isStandby && isPitchActive && (
        <div
          data-testid="standby-pitch-active-alert"
          className="rounded-xl border border-amber-400/50 bg-amber-950/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-amber-200 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Atenção:</strong> o pitch está em <strong>{pitchState?.stage}</strong>, mas o Stage
              continua exibindo <strong>Standby CPTM</strong>.
            </span>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => dispatchUpdate({ activeExperienceId: 'live-show', isManualAction: true })}
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
          >
            Voltar ao Live Show agora
          </button>
        </div>
      )}

      {/* Transição Agendada pelo Backend Scheduler */}
      {remainingDelaySec !== null && pendingTargetId && (
        <div
          data-testid="pending-transition-banner"
          className="rounded-xl border border-sky-400/30 bg-sky-950/30 px-3.5 py-2 flex items-center gap-2 text-xs text-sky-200"
        >
          <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>
            Transição automática agendada para{' '}
            <strong>{pendingTargetId === 'standby-station' ? 'Standby CPTM' : 'Live Show'}</strong> em{' '}
            <strong>{remainingDelaySec}s</strong>.
          </span>
        </div>
      )}

      {/* Seletor de Modo de Controle (Manual / Automático / Híbrido) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {CONTROL_MODES.map((mode) => {
          const active = controlMode === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              disabled={isSubmitting}
              data-testid={`control-mode-${mode.id}`}
              onClick={() => dispatchUpdate({ controlMode: mode.id }, `Modo alterado para ${mode.label}`)}
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                active
                  ? 'bg-indigo-500/20 border-indigo-400/50 text-white'
                  : 'bg-white/[0.03] border-white/10 text-gray-300 hover:bg-white/[0.07]'
              }`}
            >
              <span className="text-xs font-bold block">{mode.label}</span>
              <span className="text-[10px] text-gray-400 block mt-0.5">{mode.hint}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          data-testid="experience-feedback"
          className={`rounded-xl px-3 py-2 text-xs border ${
            feedback.type === 'error'
              ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
              : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <ExperiencePolicyForm
        key={experienceState?.updatedAt || 'init'}
        experienceState={experienceState}
        isSubmitting={isSubmitting}
        onApplyConfig={(payload) => dispatchUpdate(payload, 'Configurações de experiência aplicadas')}
      />
    </section>
  );
}

export default ExperienceModeControl;
