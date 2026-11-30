import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, RefreshCw, Wifi, Radio, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { devicesApi } from '../../api/devicesApi';
import { useAuth } from '../../contexts/AuthContext';

const STATUS_BADGES = {
  READY: {
    label: 'PRONTO',
    classes: 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  PENDING: {
    label: 'AGUARDANDO',
    classes: 'bg-amber-950/60 border-amber-500/40 text-amber-300',
    dot: 'bg-amber-400',
  },
  OFFLINE: {
    label: 'OFFLINE',
    classes: 'bg-red-950/60 border-red-500/40 text-red-300',
    dot: 'bg-red-400',
  },
};

function formatUptime(uptimeMs) {
  if (uptimeMs == null || Number.isNaN(Number(uptimeMs))) return '—';
  const totalSec = Math.floor(Number(uptimeMs) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

function ChairDeviceCard({ device }) {
  const badge = STATUS_BADGES[device.status] || STATUS_BADGES.PENDING;
  const lastSeen = device.lastSeenAt
    ? new Date(device.lastSeenAt).toLocaleTimeString('pt-BR')
    : '—';

  return (
    <div className="bg-zinc-900/80 border border-white/10 rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-red-400" />
          <span className="text-white font-bold text-base">Cadeira #{device.chairId}</span>
        </div>
        <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold flex items-center gap-1.5 ${badge.classes}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
          {badge.label}
        </span>
      </div>

      <div className="text-zinc-400 text-xs space-y-1.5 font-mono">
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">Tag:</span>
          <span className="text-zinc-200">{device.deviceTag || '—'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">MAC:</span>
          <span>{device.macAddress || '—'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">IP:</span>
          <span>{device.ipAddress || '—'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">Firmware:</span>
          <span>{device.firmwareVersion || '—'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">RSSI:</span>
          <span>{device.rssiDbm != null ? `${device.rssiDbm} dBm` : '—'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">Uptime:</span>
          <span>{formatUptime(device.uptimeMs)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 font-sans">Heartbeat:</span>
          <span>{lastSeen}</span>
        </div>
      </div>
    </div>
  );
}

function EmptyChairDeviceCard({ chairId }) {
  return (
    <div className="bg-zinc-950/60 border border-white/5 rounded-xl p-4 flex flex-col justify-between gap-3 opacity-60">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-zinc-600" />
          <span className="text-zinc-400 font-bold text-base">Cadeira #{chairId}</span>
        </div>
        <span className="px-2.5 py-0.5 rounded-full border border-zinc-800 bg-zinc-900 text-zinc-500 text-[11px] font-semibold">
          AGUARDANDO
        </span>
      </div>
      <div className="text-zinc-500 text-xs flex items-center gap-2 py-4">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Nenhum ESP32 registrado para esta cadeira.</span>
      </div>
    </div>
  );
}

/**
 * OperatorDeviceTab — Monitor de Dispositivos ESP32 & Modo Local (/operator/devices) (ADR-029).
 */
export function OperatorDeviceTab() {
  const { hasRole } = useAuth();
  const canView = hasRole('Admin', 'Operator');

  const [devices, setDevices] = useState([]);
  const [showStatus, setShowStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(null);

  const loadDevices = useCallback(async () => {
    if (!canView) return;
    try {
      const [deviceList, modeStatus] = await Promise.all([
        devicesApi.getDevices(),
        devicesApi.getStatus().catch(() => null),
      ]);
      setDevices(Array.isArray(deviceList) ? deviceList : []);
      if (modeStatus) setShowStatus(modeStatus);
      setLastRefresh(new Date());
      setError(null);
    } catch (err) {
      setError(err.message || 'Falha ao consultar dispositivos.');
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => {
    loadDevices();
    const interval = setInterval(loadDevices, 5000);

    const handleDeviceEvent = () => {
      loadDevices();
    };
    window.addEventListener('arena:device-event', handleDeviceEvent);

    return () => {
      clearInterval(interval);
      window.removeEventListener('arena:device-event', handleDeviceEvent);
    };
  }, [loadDevices]);

  if (!canView) {
    return (
      <div className="bg-red-950/30 border border-red-500/30 rounded-xl p-6 text-sm text-red-300 flex items-center gap-3">
        <AlertTriangle className="w-5 h-5 shrink-0" />
        <span>Acesso restrito a Operadores e Administradores.</span>
      </div>
    );
  }

  const deviceByChair = {};
  devices.forEach((d) => {
    deviceByChair[d.chairId] = d;
  });

  const readyCount = [1, 2, 3, 4, 5].filter((id) => deviceByChair[id]?.status === 'READY').length;

  return (
    <div className="flex flex-col gap-5">
      {/* Banner de Modo & Status */}
      <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Radio className="w-5 h-5 text-red-400" />
            <h2 className="text-lg font-bold text-white">Monitor de Dispositivos ESP32 (Local Show Mode)</h2>
          </div>
          <p className="text-xs text-zinc-400">
            Handshake, heartbeat em tempo real via SignalR e detecção automática de dispositivos offline (&gt; 30s).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {showStatus && (
            <div className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-xs flex items-center gap-2">
              <Wifi className={`w-3.5 h-3.5 ${showStatus.showMode === 'local' ? 'text-emerald-400' : 'text-sky-400'}`} />
              <span className="text-zinc-300 font-semibold uppercase">{showStatus.showMode || 'cloud'}</span>
              {showStatus.mdnsActive && (
                <span className="text-emerald-400 font-mono">· {showStatus.mdnsHostname}</span>
              )}
            </div>
          )}

          <div className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-zinc-200 font-semibold">{readyCount}/5 Cadeiras Prontas</span>
          </div>

          {lastRefresh && (
            <span className="text-zinc-500 text-xs">
              Atualizado: {lastRefresh.toLocaleTimeString('pt-BR')}
            </span>
          )}

          <button
            type="button"
            onClick={loadDevices}
            className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-white flex items-center gap-2 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-950/40 border border-red-500/40 rounded-xl p-3.5 text-red-300 text-xs flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="text-zinc-400 text-sm py-8 text-center">Carregando registro de dispositivos...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          {[1, 2, 3, 4, 5].map((chairId) =>
            deviceByChair[chairId] ? (
              <ChairDeviceCard key={chairId} device={deviceByChair[chairId]} />
            ) : (
              <EmptyChairDeviceCard key={chairId} chairId={chairId} />
            )
          )}
        </div>
      )}
    </div>
  );
}

export default OperatorDeviceTab;
