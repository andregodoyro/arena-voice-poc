import React, { useState, useEffect, useCallback } from 'react';
import {
  Cpu,
  Plus,
  RefreshCw,
  Edit2,
  ShieldOff,
  RotateCcw,
  AlertCircle,
  CheckCircle2,
  X,
  Wifi,
} from 'lucide-react';
import { adminApi } from '../../api/adminApi';

const STATUS_STYLE = {
  READY: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  PENDING: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  OFFLINE: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  REVOKED: 'text-red-300 bg-red-900/40 border-red-500/50',
};

function DeviceModal({ title, initial, onClose, onSave }) {
  const [form, setForm] = useState({
    chairId: initial?.chairId ?? 1,
    macAddress: initial?.macAddress ?? '',
    deviceTag: initial?.deviceTag ?? '',
    notes: initial?.notes ?? '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const isEdit = Boolean(initial?.id);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await onSave({
        chairId: Number(form.chairId),
        macAddress: form.macAddress.trim().toUpperCase(),
        deviceTag: form.deviceTag.trim() || `CHAIR-0${Number(form.chairId)}`,
        notes: form.notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Falha ao salvar dispositivo.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-gray-900 border border-white/10 rounded-2xl w-full max-w-md shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <h3 className="text-base font-semibold text-white">{title}</h3>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-300 flex gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs text-gray-400 mb-1.5">Cadeira na Banca (1 a 5)</label>
            <select
              className="w-full bg-gray-800 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
              value={form.chairId}
              onChange={(e) => setForm({ ...form, chairId: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Cadeira #{n}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1.5">MAC Address físico</label>
            <input
              className="w-full bg-gray-800 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white font-mono disabled:opacity-50"
              value={form.macAddress}
              onChange={(e) => setForm({ ...form, macAddress: e.target.value })}
              placeholder="AA:BB:CC:DD:EE:01"
              disabled={isEdit}
              required
            />
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1.5">Tag / Identificação</label>
            <input
              className="w-full bg-gray-800 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
              value={form.deviceTag}
              onChange={(e) => setForm({ ...form, deviceTag: e.target.value })}
              placeholder={`CHAIR-0${form.chairId}`}
            />
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1.5">Observações (opcional)</label>
            <input
              className="w-full bg-gray-800 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Ex: ESP32 DevKit banca direita"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 rounded-xl border border-white/10 text-sm text-gray-300 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold disabled:opacity-50"
            >
              {submitting ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AdminDevicesPanel({ onChanged }) {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [modal, setModal] = useState(null);
  const [confirmRevoke, setConfirmRevoke] = useState(null);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await adminApi.listAdminDevices();
      setDevices(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Falha ao carregar dispositivos ESP32.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
    const handleEvent = () => loadDevices();
    window.addEventListener('arena:device-event', handleEvent);
    return () => window.removeEventListener('arena:device-event', handleEvent);
  }, [loadDevices]);

  const notifyUpdate = (msg) => {
    setFeedback(msg);
    loadDevices();
    onChanged?.();
  };

  const handleSave = async (payload) => {
    if (modal?.device?.id) {
      await adminApi.updateAdminDevice(modal.device.id, {
        chairId: payload.chairId,
        deviceTag: payload.deviceTag,
        notes: payload.notes,
      });
      notifyUpdate(`Dispositivo ${payload.deviceTag} atualizado (nenhum voto disparado).`);
    } else {
      await adminApi.registerAdminDevice(payload);
      notifyUpdate(`Dispositivo ${payload.macAddress} provisionado para Cadeira #${payload.chairId}.`);
    }
  };

  const handleRevoke = async (device) => {
    try {
      await adminApi.revokeAdminDevice(device.id);
      setConfirmRevoke(null);
      notifyUpdate(`Dispositivo ${device.deviceTag} (${device.macAddress}) revogado.`);
    } catch (err) {
      setError(err.message || 'Erro ao revogar dispositivo.');
    }
  };

  const handleRestore = async (device) => {
    try {
      await adminApi.restoreAdminDevice(device.id);
      notifyUpdate(`Dispositivo ${device.deviceTag} reautorizado. Reinicie o ESP32 para novo handshake.`);
    } catch (err) {
      setError(err.message || 'Erro ao reautorizar dispositivo.');
    }
  };

  const chairMap = new Map();
  devices.forEach((d) => {
    if (!d.isRevoked && !chairMap.has(d.chairId)) {
      chairMap.set(d.chairId, d);
    }
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
            <Cpu className="w-4 h-4 text-amber-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Dispositivos ESP32 & Provisionamento</h2>
            <p className="text-[11px] text-gray-500">
              Ações administrativas gerenciam registro e autorização sem disparar votações físicas.
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={loadDevices}
            disabled={loading}
            className="p-2 rounded-xl border border-white/10 hover:border-white/20 text-gray-400 hover:text-white cursor-pointer"
            title="Atualizar dispositivos"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setModal({ type: 'create' })}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Provisionar ESP32
          </button>
        </div>
      </div>

      {/* Resumo visual das 5 cadeiras */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {[1, 2, 3, 4, 5].map((chairId) => {
          const dev = chairMap.get(chairId);
          const status = dev?.status || 'UNPROVISIONED';
          return (
            <div
              key={chairId}
              className="rounded-xl p-3 border border-white/10 bg-gray-900/60 flex flex-col gap-1"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">Cadeira #{chairId}</span>
                <span
                  className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                    STATUS_STYLE[status] || 'text-gray-400 bg-white/5 border-white/10'
                  }`}
                >
                  {dev ? status : 'VAGA'}
                </span>
              </div>
              <span className="text-[11px] font-mono text-gray-400 truncate">
                {dev ? dev.macAddress : 'Sem dispositivo ativo'}
              </span>
            </div>
          );
        })}
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-white/[0.03] border-b border-white/10 text-left text-gray-400">
              <th className="px-3.5 py-3 font-medium">Cadeira / Tag</th>
              <th className="px-3.5 py-3 font-medium">MAC / IP</th>
              <th className="px-3.5 py-3 font-medium">Status</th>
              <th className="px-3.5 py-3 font-medium">Auth</th>
              <th className="px-3.5 py-3 font-medium hidden md:table-cell">Firmware / Sinal</th>
              <th className="px-3.5 py-3 font-medium hidden lg:table-cell">Handshake / Heartbeat</th>
              <th className="px-3.5 py-3 font-medium text-right">Ações</th>
            </tr>
          </thead>
          <tbody>
            {!loading && devices.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-gray-500">
                  Nenhum ESP32 registrado ainda. Conecte o dispositivo na LAN ou clique em &quot;Provisionar ESP32&quot;.
                </td>
              </tr>
            )}
            {devices.map((d) => (
              <tr key={d.id} className="border-b border-white/5 hover:bg-white/[0.02]">
                <td className="px-3.5 py-3">
                  <div className="font-semibold text-white">Cadeira #{d.chairId}</div>
                  <div className="text-[11px] font-mono text-gray-400">{d.deviceTag || d.id}</div>
                </td>
                <td className="px-3.5 py-3 font-mono text-gray-300">
                  <div>{d.macAddress}</div>
                  <div className="text-[11px] text-gray-500">{d.ipAddress || '—'}</div>
                </td>
                <td className="px-3.5 py-3">
                  <span className={`px-2 py-0.5 rounded border font-mono text-[10px] ${STATUS_STYLE[d.status] || 'text-gray-400 border-white/10'}`}>
                    {d.status}
                  </span>
                </td>
                <td className="px-3.5 py-3 font-mono text-[11px]">
                  <span className={d.isRevoked ? 'text-red-400' : 'text-emerald-300'}>
                    {d.authStatus || (d.isRevoked ? 'REVOKED' : 'AUTHORIZED')}
                  </span>
                </td>
                <td className="px-3.5 py-3 hidden md:table-cell text-gray-300 font-mono">
                  <div>{d.firmwareVersion || '—'}</div>
                  <div className="text-[11px] text-gray-500 flex items-center gap-1">
                    <Wifi className="w-3 h-3" />
                    {d.rssiDbm != null ? `${d.rssiDbm} dBm` : '—'}
                  </div>
                </td>
                <td className="px-3.5 py-3 hidden lg:table-cell text-gray-400 text-[11px]">
                  <div>
                    HS: {d.lastHandshakeAt ? new Date(d.lastHandshakeAt).toLocaleTimeString('pt-BR') : '—'}
                  </div>
                  <div>
                    HB: {d.lastHeartbeatAt ? new Date(d.lastHeartbeatAt).toLocaleTimeString('pt-BR') : '—'}
                  </div>
                </td>
                <td className="px-3.5 py-3">
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setModal({ type: 'edit', device: d })}
                      title="Editar vínculo de cadeira/tag"
                      className="p-1.5 rounded-lg border border-white/10 hover:border-amber-500/40 text-gray-400 hover:text-amber-300"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    {d.isRevoked ? (
                      <button
                        type="button"
                        onClick={() => handleRestore(d)}
                        title="Reautorizar dispositivo"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-emerald-500/40 text-gray-400 hover:text-emerald-300"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRevoke(d)}
                        title="Revogar credencial do dispositivo"
                        className="p-1.5 rounded-lg border border-white/10 hover:border-red-500/40 text-gray-400 hover:text-red-300"
                      >
                        <ShieldOff className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <DeviceModal
          title={modal.type === 'edit' ? `Editar ${modal.device.deviceTag}` : 'Provisionar Dispositivo ESP32'}
          initial={modal.device}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}

      {confirmRevoke && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-gray-900 border border-red-500/40 rounded-2xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-white">Revogar Dispositivo ESP32?</h3>
            <p className="text-xs text-gray-300">
              O dispositivo <span className="font-mono text-white">{confirmRevoke.deviceTag}</span> ({confirmRevoke.macAddress}) será bloqueado imediatamente com HTTP 401 no handshake, heartbeat e votos até ser reautorizado.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setConfirmRevoke(null)}
                className="flex-1 px-4 py-2 rounded-xl border border-white/10 text-xs text-gray-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleRevoke(confirmRevoke)}
                className="flex-1 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Confirmar Revogação
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminDevicesPanel;
