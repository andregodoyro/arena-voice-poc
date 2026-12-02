import { buildAudioConfigFromApi, fetchAudioConfig } from './audioConfigClient.js';
import { SOUND_EVENTS, SOUND_PRIORITIES } from './soundMap.js';
import { EXPERIENCE_EVENTS } from '../services/experienceEventBus.js';

/**
 * AudioEventSubscriber — Conecta o ExperienceEventBus ao AudioEngine (Fase 5D.4).
 *
 * Resolve eventos de experiência usando a configuração persistida do backend
 * (SoundLibrary + SoundEventMapping) com fallback transparente para o catálogo local.
 */
export class AudioEventSubscriber {
  constructor({ engine = null, bus = null } = {}) {
    this._engine = engine;
    this._bus = bus;
    this._unsub = null;
    this._config = buildAudioConfigFromApi([], []);
    this._lastReloadParams = null;
    this._activeExperienceId = 'live-show';
  }

  getConfig() {
    return this._config;
  }

  setConfig(config) {
    if (config && config.catalog && config.soundMap) {
      this._config = config;
    }
  }

  setConfigFromApi(libraryItems = [], mappings = []) {
    this._config = buildAudioConfigFromApi(libraryItems, mappings);
    return this._config;
  }

  async loadConfig(params = {}) {
    this._lastReloadParams = params;
    const loaded = await fetchAudioConfig(params);
    this._config = loaded;
    return loaded;
  }

  attach(bus = this._bus, engine = this._engine) {
    if (!bus || !engine) return () => {};

    // Previne listeners duplicados se attach() for chamado mais de uma vez
    this.detach();

    this._bus = bus;
    this._engine = engine;

    const handlers = {
      [EXPERIENCE_EVENTS.CHAIR_PRESSED]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        this.playEventKey(SOUND_EVENTS.CHAIR_TURN, env);
      },
      [EXPERIENCE_EVENTS.VOTING_STARTED]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        this.playEventKey(SOUND_EVENTS.VOTING_OPEN, env);
      },
      [EXPERIENCE_EVENTS.VOTING_FINISHED]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        this._engine?.stopLoop?.('music', 900);
        this.playEventKey(SOUND_EVENTS.VOTING_CLOSED, env);
      },
      [EXPERIENCE_EVENTS.TIMER_URGENCY]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        this.playEventKey(SOUND_EVENTS.COUNTDOWN_TICK, env);
      },
      [EXPERIENCE_EVENTS.WINNER_REVEALED]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        this.playEventKey(SOUND_EVENTS.CHAIR_UNANIMOUS, env);
      },
      [EXPERIENCE_EVENTS.ARENA_RESET]: (env) => {
        this._engine?.stopLoop?.('music', 700);
        this._engine?.stopLoop?.('ambient', 700);
        if (this._activeExperienceId === 'standby-station') return;
        this.playEventKey(SOUND_EVENTS.ARENA_RESET, env);
      },
      [EXPERIENCE_EVENTS.STAGE_CHANGED]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        const stage = env?.payload?.stage || env?.payload?.stageName;
        if (stage === 'Standby' || stage === 'Waiting') {
          this.playEventKey(SOUND_EVENTS.ARENA_IDLE, env);
        } else if (stage === 'Presentation' || stage === 'PitchRunning') {
          this._engine?.stopLoop?.('music', 800);
          this.playEventKey(SOUND_EVENTS.PITCH_START, env);
        }
      },
      [EXPERIENCE_EVENTS.RESULTS_CALCULATED]: (env) => {
        if (this._activeExperienceId === 'standby-station') return;
        const result = env?.payload?.round?.result;
        if (result === 'Approved') {
          this.playEventKey(SOUND_EVENTS.RESULTS_WINNER, env);
        } else if (result === 'Eliminated' || result === 'Rejected') {
          this.playEventKey(SOUND_EVENTS.RESULTS_PODIUM_STEP, env);
        }
      },
      [EXPERIENCE_EVENTS.EXPERIENCE_CHANGED]: (env) => {
        this._handleExperienceChanged(env);
      },
      [EXPERIENCE_EVENTS.AUDIO_CONFIG_UPDATED]: () => {
        if (this._lastReloadParams) {
          this.loadConfig(this._lastReloadParams).catch(() => {});
        }
      },
    };

    this._unsub = bus.subscribeMany(handlers);
    return () => this.detach();
  }

  detach() {
    if (typeof this._unsub === 'function') {
      this._unsub();
      this._unsub = null;
    }
  }

  _handleExperienceChanged(env) {
    const exp = env?.payload?.experience || env?.payload || {};
    const nextId = exp.activeExperienceId || 'live-show';
    this._activeExperienceId = nextId;

    if (!this._engine) return;

    if (nextId === 'standby-station') {
      this._engine.stopLoop?.('music', 900);
      const audioEnabled = exp?.policy?.standbyAudioEnabled !== false;
      if (audioEnabled) {
        void this._startStandbyAmbientLoop();
      } else {
        this._engine.stopLoop?.('ambient', 900);
      }
      return;
    }

    this._engine.stopLoop?.('ambient', 800);
  }

  async _startStandbyAmbientLoop() {
    if (!this._engine || this._activeExperienceId !== 'standby-station') return;
    const key = 'standby-station-ambient';
    const url = '/audio/music/idle-keep-moving.mp3';

    try {
      if (typeof this._engine.loadBuffer === 'function' && !this._engine.buffers?.has?.(key)) {
        await this._engine.loadBuffer(key, url);
      }
      if (this._activeExperienceId !== 'standby-station') return;
      this._engine.playBuffer?.(key, {
        url,
        bus: 'ambient',
        volume: 0.24,
        loop: true,
        crossfadeMs: 1200,
        priority: SOUND_PRIORITIES.LOW,
      });
    } catch {
      // Silencioso antes do unlock ou sem suporte WebAudio
    }
  }

  playEventKey(eventKey, envelope = {}) {
    if (!this._engine || !eventKey) return null;

    try {
      const { catalog, soundMap } = this._config || {};
      const entry = soundMap?.[eventKey];

      if (!entry) {
        return this._engine.playEvent?.(eventKey) ?? null;
      }

      const primaryKey = entry.assetKey !== undefined ? entry.assetKey : entry.soundId;
      const primaryAsset = primaryKey ? catalog?.[primaryKey] : null;

      if (!primaryAsset) {
        // Sem asset habilitado na biblioteca: aciona fallback procedural se configurado
        const fallbackFnName = entry.fallbackSynth || entry.fallbackMethod || entry.proceduralFallback;
        if (fallbackFnName && typeof this._engine[fallbackFnName] === 'function') {
          const isCritical = Boolean(envelope?.payload?.isCritical);
          if (fallbackFnName === 'playTimerTicker') {
            this._engine.playTimerTicker(isCritical);
          } else {
            this._engine[fallbackFnName]();
          }
          return { mode: 'procedural-fallback', eventKey };
        }
        return null;
      }

      const primaryResult = this._playAssetEntry(primaryAsset, entry);

      // Suporta múltiplos layers ordenados por LayerOrder (API) ou secondarySoundId (local)
      const secondaryLayers = Array.isArray(entry.layers)
        ? entry.layers
        : entry.secondarySoundId
          ? [{ assetKey: entry.secondarySoundId, volume: entry.secondaryVolume }]
          : [];

      for (const layer of secondaryLayers) {
        const layerKey = layer?.assetKey || layer?.soundId;
        const layerAsset = layerKey ? catalog?.[layerKey] : null;
        if (!layerAsset) continue;
        try {
          this._playAssetEntry(layerAsset, {
            ...entry,
            volume: layer.volume ?? layerAsset.defaultVolume,
            ducking: null,
          });
        } catch (layerErr) {
          console.warn(`[AudioEventSubscriber] Falha em layer secundário '${layerKey}':`, layerErr);
        }
      }

      return primaryResult;
    } catch (err) {
      console.error(`[AudioEventSubscriber] Erro ao reproduzir '${eventKey}':`, err);
      return null;
    }
  }

  _playAssetEntry(asset, entry) {
    const normalizedBus = typeof asset.bus === 'string' ? asset.bus.trim().toLowerCase() : 'sfx';
    const pitchJitter =
      typeof entry.pitchJitter === 'number'
        ? entry.pitchJitter
        : normalizedBus === 'sfx' && !asset.isLoop
          ? 0.025
          : 0;

    return this._engine.playBuffer(asset.key, {
      url: asset.url,
      bus: normalizedBus,
      volume: entry.volume ?? asset.defaultVolume ?? 0.8,
      loop: Boolean(asset.isLoop),
      offset: asset.offsetSeconds ?? 0,
      duration: asset.durationSeconds ?? null,
      pitchJitter,
      cooldownMs: entry.cooldownMs ?? 0,
      priority: entry.priority ?? SOUND_PRIORITIES.NORMAL,
      duckMusic: Boolean(entry.duckMusic),
      duckDurationMs: entry.duckDurationMs ?? 2200,
      fallbackSynth: entry.fallbackSynth || entry.fallbackMethod || entry.proceduralFallback || null,
    });
  }
}

export const audioEventSubscriber = new AudioEventSubscriber();
export default audioEventSubscriber;
