import React, { useState } from 'react';
import { Sparkles, RadioTower } from 'lucide-react';
import { resolveMediaUrl } from '../../../utils/mediaResolver';

/**
 * StandbyHUD — Camada 2D contemplativa exclusiva do modo Standby (P6.4).
 *
 * Regras rigorosas:
 * - Zero botões ou controles operacionais no Stage (ADR-009);
 * - Oculta completamente placar 0/5, dock de votação, jurados e timers de pitch;
 * - Exibe apenas branding do evento ativo e mensagens configuráveis pelo Operator.
 */
export function StandbyHUD({ currentEvent = null, experienceState = null }) {
  const [failedLogoUrl, setFailedLogoUrl] = useState(null);

  const eventTitle = currentEvent?.title || 'ARENA VOICE';
  const eventTagline = currentEvent?.branding?.tagline || 'Inovação & Apresentações ao Vivo';
  const eventLogoUrl = resolveMediaUrl(currentEvent?.branding?.logoUrl);
  const primaryColor = currentEvent?.branding?.primaryColor || '#d90429';
  const secondaryColor = currentEvent?.branding?.secondaryColor || '#ffd166';
  const logoFailed = Boolean(eventLogoUrl) && failedLogoUrl === eventLogoUrl;

  const preset = experienceState?.standbyPreset || 'welcome';
  const headline = experienceState?.standbyHeadline ?? 'BEM-VINDO À ARENA VOICE';
  const subtext = experienceState?.standbySubtext ?? 'As apresentações ao vivo começarão em instantes.';
  const showMessageCard = preset !== 'scene-only' && Boolean(headline || subtext);

  return (
    <div
      data-testid="standby-hud"
      className="absolute inset-0 pointer-events-none z-10 flex flex-col justify-between p-5 md:p-10 select-none overflow-hidden"
    >
      {/* Top Bar mínima: apenas identidade institucional do evento */}
      <header className="flex items-start justify-between w-full">
        <div
          className="glass-panel rounded-2xl px-4 py-3 md:px-5 md:py-3.5 flex items-center gap-3.5 border shadow-2xl backdrop-blur-xl"
          style={{
            borderColor: `${primaryColor}35`,
            boxShadow: `0 15px 35px rgba(0, 0, 0, 0.6), 0 0 22px ${primaryColor}20`,
          }}
        >
          {eventLogoUrl && !logoFailed ? (
            <div className="w-10 h-10 md:w-12 md:h-12 rounded-xl bg-black/40 border border-white/10 p-1.5 flex items-center justify-center shrink-0 overflow-hidden">
              <img
                src={eventLogoUrl}
                alt={eventTitle}
                onError={() => setFailedLogoUrl(eventLogoUrl)}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div
              className="w-10 h-10 md:w-12 md:h-12 rounded-xl flex items-center justify-center shadow-lg shrink-0"
              style={{
                background: `linear-gradient(135deg, ${primaryColor} 0%, #b7094c 100%)`,
                boxShadow: `0 0 15px ${primaryColor}60`,
              }}
            >
              <Sparkles className="w-5 h-5 text-white" />
            </div>
          )}

          <div className="text-left">
            <h1 className="font-display text-xl md:text-2xl leading-none text-white tracking-wide truncate max-w-xs md:max-w-md">
              {eventTitle}
            </h1>
            <p className="text-[10px] md:text-xs text-gray-300 font-medium uppercase tracking-widest mt-1 truncate max-w-xs md:max-w-md">
              {eventTagline}
            </p>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2 px-3.5 py-2 rounded-full bg-black/55 border border-white/10 backdrop-blur-md text-[11px] text-gray-300 font-medium">
          <RadioTower className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
          <span className="uppercase tracking-wider">Arena em Standby</span>
        </div>
      </header>

      {/* Bottom Banner institucional (oculto no preset 'scene-only') */}
      {showMessageCard && (
        <footer className="w-full flex justify-center pb-2">
          <div
            className="glass-panel rounded-3xl px-7 py-5 md:px-10 md:py-6 max-w-3xl w-full text-center border backdrop-blur-xl shadow-2xl"
            style={{
              background: 'linear-gradient(180deg, rgba(10,12,18,0.72) 0%, rgba(10,12,18,0.88) 100%)',
              borderColor: `${secondaryColor}35`,
              boxShadow: `0 20px 50px rgba(0, 0, 0, 0.75), 0 0 30px ${primaryColor}20`,
            }}
          >
            {headline && (
              <h2 className="font-display text-2xl sm:text-4xl md:text-5xl text-white tracking-wide leading-tight drop-shadow-md">
                {headline}
              </h2>
            )}
            {subtext && (
              <p className="text-sm sm:text-base md:text-lg text-gray-200 font-medium mt-2 max-w-2xl mx-auto leading-relaxed">
                {subtext}
              </p>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

export default StandbyHUD;
