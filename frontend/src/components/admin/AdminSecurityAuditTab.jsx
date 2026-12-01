import React, { useState, useEffect, useCallback } from 'react';
import { History, RefreshCw, CheckCircle2, XCircle } from 'lucide-react';
import { auditApi } from '../../api/auditApi';

const FILTERS = [
  { id: 'all', label: 'Todos de Segurança', aggregateType: '' },
  { id: 'User', label: 'Usuários & Login', aggregateType: 'User' },
  { id: 'Device', label: 'Dispositivos ESP32', aggregateType: 'Device' },
  { id: 'SecurityKey', label: 'Chaves & Auth', aggregateType: 'SecurityKey' },
  { id: 'Security', label: 'Tentativas Negadas', aggregateType: 'Security' },
];

export function AdminSecurityAuditTab() {
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const selected = FILTERS.find((f) => f.id === filter);
      const res = await auditApi.getTimeline({
        page: 1,
        pageSize: 40,
        aggregateType: selected?.aggregateType || undefined,
        includeTechnical: false,
      });
      const list = Array.isArray(res?.items) ? res.items : [];
      const securityRelated = filter === 'all'
        ? list.filter((e) =>
            ['User', 'Device', 'SecurityKey', 'Security'].includes(e.aggregateType) ||
            String(e.eventType || '').startsWith('ADMIN_') ||
            String(e.eventType || '').startsWith('SECURITY_') ||
            String(e.eventType || '').startsWith('DEVICE_') ||
            String(e.eventType || '').startsWith('USER_')
          )
        : list;
      setItems(securityRelated);
    } catch (err) {
      setError(err.message || 'Erro ao carregar auditoria de segurança.');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
            <History className="w-4 h-4 text-sky-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Auditoria de Segurança &amp; Governança</h2>
            <p className="text-[11px] text-gray-500">
              Registra logins, falhas, alterações de usuários, dispositivos e rotação de chaves sem expor secrets.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="p-2 rounded-xl border border-white/10 hover:border-white/20 text-gray-400 hover:text-white cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
              filter === f.id
                ? 'bg-red-600/20 border-red-500/40 text-white'
                : 'bg-white/[0.03] border-white/10 text-gray-400 hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-white/[0.03] border-b border-white/10 text-left text-gray-400">
              <th className="px-3.5 py-2.5 font-medium">Data/Hora</th>
              <th className="px-3.5 py-2.5 font-medium">Evento</th>
              <th className="px-3.5 py-2.5 font-medium">Ator</th>
              <th className="px-3.5 py-2.5 font-medium">Alvo</th>
              <th className="px-3.5 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {!loading && items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                  Nenhum evento de segurança encontrado para o filtro selecionado.
                </td>
              </tr>
            )}
            {items.map((ev) => (
              <tr key={ev.id} className="border-b border-white/5 hover:bg-white/[0.02]">
                <td className="px-3.5 py-2.5 text-gray-400 font-mono whitespace-nowrap">
                  {new Date(ev.occurredAt).toLocaleString('pt-BR')}
                </td>
                <td className="px-3.5 py-2.5 font-mono text-white">{ev.eventType}</td>
                <td className="px-3.5 py-2.5 text-gray-300">{ev.actorName || ev.actorType}</td>
                <td className="px-3.5 py-2.5 text-gray-400 font-mono">
                  {ev.aggregateType}: {ev.aggregateId}
                </td>
                <td className="px-3.5 py-2.5">
                  {ev.success ? (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" /> OK
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-red-300" title={ev.errorMessage || ''}>
                      <XCircle className="w-3.5 h-3.5" /> Negado
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default AdminSecurityAuditTab;
