import React, { useState } from 'react';
import { Sparkles, RadioTower } from 'lucide-react';
import { resolveMediaUrl } from '../../../utils/mediaResolver';

/**
 * StandbyHUD — Camada 2D minimalista exclusiva do modo Stand-by (Etapa 2).
 *
 * Regras rigorosas:
 * - Zero botões ou controles operacionais no Stage (ADR-009);
 * - Oculta completamente placar 0/5, dock de votação, jurados, timers e cartão de boas-vindas;
 * - Exibe apenas barra superior compacta com identidade do evento e indicador "Arena em Stand-by".
 */
export function StandbyHUD({ currentEvent = null }) {
  const [failedLogoUrl, setFailedLogoUrl] = useState(null);

  const eventTitle = currentEvent?.title || 'ARENA VOICE';
  const eventLogoUrl = resolveMediaUrl(currentEvent?.branding?.logoUrl);
  const primaryColor = currentEvent?.branding?.primaryColor || '#d90429';
  const logoFailed = Boolean(eventLogoUrl) && failedLogoUrl === eventLogoUrl;

  return (
    <div
      data-testid="standby-hud"
      className="absolute inset-0 pointer-events-none z-10 flex flex-col justify-start p-4 md:p-7 select-none overflow-hidden"
    >
      {/* Top Bar minimalista: identidade compacta do evento + indicador de Stand-by */}
      <header className="flex items-center justify-between w-full gap-3">
        <div
          className="glass-panel rounded-xl px-3.5 py-2 flex items-center gap-2.5 border shadow-lg backdrop-blur-xl"
          style={{
            borderColor: `${primaryColor}35`,
            boxShadow: `0 10px 25px rgba(0, 0, 0, 0.5), 0 0 16px ${primaryColor}18`,
          }}
        >
          {eventLogoUrl && !logoFailed ? (
            <div className="w-8 h-8 rounded-lg bg-black/40 border border-white/10 p-1 flex items-center justify-center shrink-0 overflow-hidden">
              <img
                src={eventLogoUrl}
                alt={eventTitle}
                onError={() => setFailedLogoUrl(eventLogoUrl)}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center shadow-md shrink-0"
              style={{
                background: `linear-gradient(135deg, ${primaryColor} 0%, #b7094c 100%)`,
                boxShadow: `0 0 12px ${primaryColor}50`,
              }}
            >
              <Sparkles className="w-4 h-4 text-white" />
            </div>
          )}

          <h1 className="font-display text-base md:text-lg leading-none text-white tracking-wide truncate max-w-xs md:max-w-sm">
            {eventTitle}
          </h1>
        </div>

        <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/50 border border-white/10 backdrop-blur-md text-[11px] text-gray-200 font-medium">
          <RadioTower className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
          <span className="uppercase tracking-wider">Arena em Stand-by</span>
        </div>
      </header>

    </div>
  );
}

export default StandbyHUD;
