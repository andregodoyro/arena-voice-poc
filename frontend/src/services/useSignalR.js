import { useEffect, useState, useRef, useCallback } from 'react';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { getBackendUrl, saveBackendUrlPreference } from '../api/apiClient';

/**
 * useSignalR — Hook dedicado para gerenciamento da conexão WebSocket/SignalR (Milestone 2C.5 / 3A).
 * 
 * Unifica o transporte em tempo real do Arena Voice:
 * - Ciclo de vida: 'CONECTADO', 'RECONECTANDO', 'RESSINCRONIZANDO', 'DESCONECTADO'
 * - Eventos de Hardware/Cadeiras: ChairTurned, ChairSupported, ChairsReset
 * - Eventos de Gestão/Domínio: CurrentProjectChanged, EventBrandingUpdated, ActiveEventChanged
 * - Políticas de reconexão automática com backoff exponencial
 */
export function useSignalR({
  onChairTurned,
  onChairsReset,
  onCurrentProjectChanged,
  onEventBrandingUpdated,
  onEventConfigurationUpdated,
  onActiveEventChanged,
  onPitchStageChanged,
  onPitchTimerUpdated,
  onRoundArchived,
  onAudioConfigUpdated,
  onExperienceChanged,
  onStandbyCameraUpdated,
  onMediaCommandUpdated,
  onMediaStatusUpdated,
  onReconnecting,
  onReconnected,
  onClose,
  initialBackendUrl,
} = {}) {
  const [backendUrl, setBackendUrl] = useState(() => {
    return initialBackendUrl || getBackendUrl();
  });
  const [connectionStatus, setConnectionStatus] = useState('DESCONECTADO');
  const [connectionError, setConnectionError] = useState(null);
  const [reconnectVersion, setReconnectVersion] = useState(0);
  const connectionRef = useRef(null);

  const callbacksRef = useRef({
    onChairTurned,
    onChairsReset,
    onCurrentProjectChanged,
    onEventBrandingUpdated,
    onEventConfigurationUpdated,
    onActiveEventChanged,
    onPitchStageChanged,
    onPitchTimerUpdated,
    onRoundArchived,
    onAudioConfigUpdated,
    onExperienceChanged,
    onStandbyCameraUpdated,
    onMediaCommandUpdated,
    onMediaStatusUpdated,
    onReconnecting,
    onReconnected,
    onClose,
  });

  callbacksRef.current = {
    onChairTurned,
    onChairsReset,
    onCurrentProjectChanged,
    onEventBrandingUpdated,
    onEventConfigurationUpdated,
    onActiveEventChanged,
    onPitchStageChanged,
    onPitchTimerUpdated,
    onRoundArchived,
    onAudioConfigUpdated,
    onExperienceChanged,
    onStandbyCameraUpdated,
    onMediaCommandUpdated,
    onMediaStatusUpdated,
    onReconnecting,
    onReconnected,
    onClose,
  };

  const handleBackendUrlChange = (url) => {
    const cleaned = url.trim().replace(/\/+$/, '');
    setBackendUrl(cleaned);
    saveBackendUrlPreference(cleaned);
  };

  useEffect(() => {
    const hubUrl = `${backendUrl}/hubs/arena-poc`;

    let disposed = false;
    let reconnectTimer = null;

    const LONG_RETRY_DELAY = 5000;

    const connection = new HubConnectionBuilder()
      .withUrl(hubUrl)
      .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
      .configureLogging(LogLevel.Warning)
      .build();

    const startConnection = async () => {
      if (disposed) return;

      try {
        await connection.start();

        if (disposed) return;

        console.log(`[SignalR] Conectado com sucesso em: ${hubUrl}`);
        setConnectionStatus('CONECTADO');
        setConnectionError(null);
        setReconnectVersion((version) => version + 1);
      } catch (err) {
        if (disposed) return;

        console.warn(`[SignalR] Falha ao conectar em ${hubUrl}:`, err.message);

        setConnectionStatus('DESCONECTADO');
        setConnectionError(err.message);

        reconnectTimer = setTimeout(startConnection, LONG_RETRY_DELAY);
      }
    };

    // ── Tratamento do ciclo de vida da conexão ─────────────────────────────
    connection.onreconnecting((error) => {
      console.warn('[SignalR] Conexão perdida. Tentando reconectar...', error?.message);
      setConnectionStatus('RECONECTANDO');
      if (callbacksRef.current.onReconnecting) {
        callbacksRef.current.onReconnecting(error);
      }
    });

    connection.onreconnected(async (connectionId) => {
      console.log('[SignalR] Reconectado com sucesso ao backend! Id:', connectionId);
      setConnectionStatus('RESSINCRONIZANDO');
      setConnectionError(null);
      setReconnectVersion((version) => version + 1);

      const onReconnectedCallback = callbacksRef.current.onReconnected;
      let resyncError = null;
      const maxResyncAttempts = 3;

      for (let attempt = 1; attempt <= maxResyncAttempts; attempt += 1) {
        if (disposed) return;

        try {
          if (onReconnectedCallback) {
            await onReconnectedCallback(connectionId);
          }
          resyncError = null;
          break;
        } catch (err) {
          resyncError = err;
          console.error(`[SignalR] Falha no resync pós-reconexão (${attempt}/${maxResyncAttempts}):`, err);
          if (attempt < maxResyncAttempts) {
            await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
          }
        }
      }

      if (disposed) return;

      if (resyncError) {
        const detail = resyncError?.message || String(resyncError);
        setConnectionStatus('ERRO_RESYNC');
        setConnectionError(`Falha ao sincronizar o estado após ${maxResyncAttempts} tentativas: ${detail}`);
        return;
      }

      setConnectionStatus('CONECTADO');
      setConnectionError(null);
    });

    connection.onclose((error) => {
      if (disposed) return;

      console.warn('[SignalR] Conexão fechada. Iniciando tentativas periódicas...', error?.message);
      setConnectionStatus('DESCONECTADO');

      if (callbacksRef.current.onClose) {
        callbacksRef.current.onClose(error);
      }

      reconnectTimer = setTimeout(startConnection, LONG_RETRY_DELAY);
    });

    // ── Listeners de Eventos do Backend ────────────────────────────────────

    // 1. Acionamento de Cadeira (Físico / HTTP)
    connection.on('ChairTurned', (data) => {
      const chairId = Number(data.chairId);
      const source = data.source || 'SIGNALR_POC';
      console.log(`[SignalR Evento] ChairTurned recebido: Cadeira #${chairId}`);
      if (callbacksRef.current.onChairTurned) {
        callbacksRef.current.onChairTurned(chairId, source, data);
      }
    });

    // 2. Retrocompatibilidade: ChairSupported
    connection.on('ChairSupported', (data) => {
      const chairId = Number(data.chairId || data.seatNumber);
      console.log(`[SignalR Evento] ChairSupported recebido: Cadeira #${chairId}`);
      if (callbacksRef.current.onChairTurned) {
        callbacksRef.current.onChairTurned(chairId, 'SIGNALR_COMPAT', data);
      }
    });

    // 3. Reset Global das Cadeiras
    connection.on('ChairsReset', () => {
      console.log('[SignalR Evento] ChairsReset recebido.');
      if (callbacksRef.current.onChairsReset) {
        callbacksRef.current.onChairsReset();
      }
    });

    // 4. Promoção / Troca de Projeto Ativo no Palco (Milestone 2B / 2C.5)
    connection.on('CurrentProjectChanged', (data) => {
      console.log('[SignalR Evento] CurrentProjectChanged recebido:', data?.project?.title);
      if (callbacksRef.current.onCurrentProjectChanged) {
        callbacksRef.current.onCurrentProjectChanged(data);
      }
    });

    // 5. Atualização de Branding e Identidade do Evento (Milestone 2B / 2C.5)
    connection.on('EventBrandingUpdated', (data) => {
      console.log('[SignalR Evento] EventBrandingUpdated recebido para o evento:', data?.eventId);
      if (callbacksRef.current.onEventBrandingUpdated) {
        callbacksRef.current.onEventBrandingUpdated(data);
      }
    });

    connection.on('EventConfigurationUpdated', (data) => {
      console.log('[SignalR Evento] EventConfigurationUpdated recebido para o evento:', data?.event?.id);
      if (callbacksRef.current.onEventConfigurationUpdated) {
        callbacksRef.current.onEventConfigurationUpdated(data);
      }
    });

    // 6. Ativação / Mudança de Evento Ativo (Milestone 3A)
    connection.on('ActiveEventChanged', (data) => {
      console.log('[SignalR Evento] ActiveEventChanged recebido:', data?.event?.title);
      if (callbacksRef.current.onActiveEventChanged) {
        callbacksRef.current.onActiveEventChanged(data);
      }
    });

    // 7. Mudança de Estágio do Pitch (Milestone 3B)
    connection.on('PitchStageChanged', (data) => {
      console.log('[SignalR Evento] PitchStageChanged recebido:', data?.stage || data?.currentStage);
      if (callbacksRef.current.onPitchStageChanged) {
        callbacksRef.current.onPitchStageChanged(data);
      }
    });

    // 8. Atualização do Temporizador do Pitch (Milestone 3C: Timers, Pause, Resume, AddTime)
    connection.on('PitchTimerUpdated', (data) => {
      console.log('[SignalR Evento] PitchTimerUpdated recebido:', data);
      if (callbacksRef.current.onPitchTimerUpdated) {
        callbacksRef.current.onPitchTimerUpdated(data);
      }
    });

    // 9. Arquivamento de Rodada Concluída (Milestone 3D: Round History & Result Engine)
    connection.on('RoundArchived', (data) => {
      console.log('[SignalR Evento] RoundArchived recebido:', data);
      if (callbacksRef.current.onRoundArchived) {
        callbacksRef.current.onRoundArchived(data);
      }
    });

    // 10. Atualização de Configuração de Áudio (Fase 5D.3 / 5D.4)
    connection.on('AudioConfigUpdated', (data) => {
      console.log('[SignalR Evento] AudioConfigUpdated recebido:', data);
      if (callbacksRef.current.onAudioConfigUpdated) {
        callbacksRef.current.onAudioConfigUpdated(data);
      }
    });

    // 10. Atualização da Banca de Jurados do Evento (Milestone 3E: Judges & Jury)
    connection.on('EventJuryUpdated', (data) => {
      console.log('[SignalR Evento] EventJuryUpdated recebido para o evento:', data?.eventId);
      if (callbacksRef.current.onEventJuryUpdated) {
        callbacksRef.current.onEventJuryUpdated(data);
      }
    });

    // 10B. Mudança de Experiência do Stage (Fase P6)
    connection.on('ExperienceChanged', (data) => {
      console.log('[SignalR Evento] ExperienceChanged recebido:', data?.experience?.activeExperienceId, data?.reason);
      if (callbacksRef.current.onExperienceChanged) {
        callbacksRef.current.onExperienceChanged(data);
      }
    });

    // 10C. Controle remoto da câmera Stand-by em tempo real (Etapa 2.1)
    connection.on('StandbyCameraUpdated', (pose) => {
      if (callbacksRef.current.onStandbyCameraUpdated) {
        callbacksRef.current.onStandbyCameraUpdated(pose);
      }
    });

    connection.on('MediaCommandUpdated', (command) => {
      if (callbacksRef.current.onMediaCommandUpdated) {
        callbacksRef.current.onMediaCommandUpdated(command);
      }
    });

    connection.on('MediaStatusUpdated', (status) => {
      if (callbacksRef.current.onMediaStatusUpdated) {
        callbacksRef.current.onMediaStatusUpdated(status);
      }
    });

    // 11. Eventos de Dispositivos ESP32 (Local Show Mode — ADR-029)
    ['DeviceRegistered', 'DeviceReady', 'DeviceHeartbeat', 'DeviceStatusChanged', 'DeviceDisconnected', 'DeviceStatusUpdated'].forEach((evtName) => {
      connection.on(evtName, (data) => {
        window.dispatchEvent(new CustomEvent('arena:device-event', { detail: { type: evtName, data } }));
      });
    });

    // ── Iniciar Conexão ────────────────────────────────────────────────────
    connectionRef.current = connection;
    startConnection();

    return () => {
      disposed = true;
      if (connectionRef.current === connection) {
        connectionRef.current = null;
      }

      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }

      connection.stop();
    };
  }, [backendUrl]);

  const sendStandbyCameraPose = useCallback(async (pose) => {
    const conn = connectionRef.current;
    if (!conn || conn.state !== 'Connected') {
      return { ok: false, error: 'SignalR desconectado' };
    }
    try {
      await conn.invoke('SendStandbyCameraPose', pose);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Falha ao enviar câmera' };
    }
  }, []);

  const sendMediaCommand = useCallback(async (command) => {
    const conn = connectionRef.current;
    if (!conn || conn.state !== 'Connected') {
      return { ok: false, error: 'SignalR desconectado' };
    }
    try {
      await conn.invoke('SendMediaCommand', command);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Falha ao enviar comando de mídia' };
    }
  }, []);

  const sendMediaStatus = useCallback(async (status) => {
    const conn = connectionRef.current;
    if (!conn || conn.state !== 'Connected') {
      return { ok: false, error: 'SignalR desconectado' };
    }
    try {
      await conn.invoke('SendMediaStatus', status);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Falha ao publicar status da mídia' };
    }
  }, []);

  return {
    connectionStatus,
    connectionError,
    backendUrl,
    reconnectVersion,
    setBackendUrl: handleBackendUrlChange,
    sendStandbyCameraPose,
    sendMediaCommand,
    sendMediaStatus,
  };
}

export default useSignalR;
