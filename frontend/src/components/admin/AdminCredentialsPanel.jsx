import React, { useState } from 'react';
import {
  KeyRound,
  RefreshCw,
  Copy,
  Check,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Database,
  AlertTriangle,
  EyeOff,
} from 'lucide-react';
import { adminApi } from '../../api/adminApi';

export function AdminCredentialsPanel({ overview, onRefresh }) {
  const [keepGrace, setKeepGrace] = useState(true);
  const [label, setLabel] = useState('');
  const [rotating, setRotating] = useState(false);
  const [revokingPrev, setRevokingPrev] = useState(false);
  const [oneTimeResult, setOneTimeResult] = useState(null);
  const [copiedField, setCopiedField] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [confirmAction, setConfirmAction] = useState(null); // null | 'rotate' | 'revokePrev'

  const copyText = async (field, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(''), 2000);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione o texto manualmente.');
    }
  };

  const executeRotate = async () => {
    setConfirmAction(null);
    setRotating(true);
    setError('');
    setFeedback('');
    try {
      const res = await adminApi.rotateDeviceKey({
        keepPreviousInGrace: keepGrace,
        label: label.trim() || undefined,
      });
      setOneTimeResult(res);
      setLabel('');
      onRefresh?.();
    } catch (err) {
      setError(err.message || 'Erro ao gerar nova Device API Key.');
    } finally {
      setRotating(false);
    }
  };

  const executeRevokePrevious = async () => {
    setConfirmAction(null);
    setRevokingPrev(true);
    setError('');
    setFeedback('');
    try {
      const res = await adminApi.revokePreviousDeviceKeys();
      setFeedback(res.message);
      onRefresh?.();
    } catch (err) {
      setError(err.message || 'Erro ao revogar chave anterior.');
    } finally {
      setRevokingPrev(false);
    }
  };

  const closeOneTimeKey = () => {
    setOneTimeResult(null);
    setCopiedField('');
  };

  const keyHistory = overview?.keyHistory || [];

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200">
          {error}
        </div>
      )}

      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {/* 1. Device API Key */}
      <section className="rounded-2xl border border-white/10 bg-gray-900/60 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center">
              <KeyRound className="w-4 h-4 text-red-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Device API Key (Hardware ESP32)</h3>
              <p className="text-xs text-gray-400">
                Header HTTP <code className="text-gray-200">X-Device-Key</code> · Nunca exibida após o provisionamento.
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
              overview?.deviceApiKey?.isValid
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            {overview?.deviceApiKey?.isValid ? 'CONFIGURADA' : 'AUSENTE'}
            {overview?.activeKeyHint ? ` (${overview.activeKeyHint})` : ''}
          </span>
        </div>

        <div className="text-xs text-gray-300 grid grid-cols-1 md:grid-cols-3 gap-3 bg-black/30 rounded-xl p-3 border border-white/5">
          <div>
            <span className="text-gray-500 block">Origem efetiva</span>
            <span className="font-mono">{overview?.deviceApiKey?.source || 'NONE'}</span>
          </div>
          <div>
            <span className="text-gray-500 block">RequireDeviceKey</span>
            <span className="font-mono">{overview?.requireDeviceKey ? 'true (obrigatória)' : 'false'}</span>
          </div>
          <div>
            <span className="text-gray-500 block">Transição (Grace Mode)</span>
            <span className="font-mono">
              {overview?.hasGracePreviousKey ? 'ATIVA (chave anterior ainda aceita)' : 'Inativa'}
            </span>
          </div>
        </div>

        {/* One-time reveal box */}
        {oneTimeResult && (
          <div className="rounded-xl border border-amber-500/50 bg-amber-950/30 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                EXIBIÇÃO ÚNICA — COPIE AGORA ANTES DE FECHAR
              </div>
              <button
                type="button"
                onClick={closeOneTimeKey}
                className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                <EyeOff className="w-3 h-3" />
                Ocultar definitivamente
              </button>
            </div>
            <p className="text-xs text-amber-100">{oneTimeResult.message}</p>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 bg-black/50 p-2.5 rounded-lg border border-white/10 font-mono">
                <span className="truncate text-emerald-300">{oneTimeResult.generatedKey}</span>
                <button
                  type="button"
                  onClick={() => copyText('raw', oneTimeResult.generatedKey)}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white shrink-0 flex items-center gap-1"
                >
                  {copiedField === 'raw' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  Copiar chave
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 bg-black/50 p-2.5 rounded-lg border border-white/10 font-mono">
                <span className="truncate text-gray-200">{oneTimeResult.firmwareDefineLine}</span>
                <button
                  type="button"
                  onClick={() => copyText('fw', oneTimeResult.firmwareDefineLine)}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white shrink-0 flex items-center gap-1"
                >
                  {copiedField === 'fw' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  Copiar ESP32
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 bg-black/50 p-2.5 rounded-lg border border-white/10 font-mono">
                <span className="truncate text-gray-200">{oneTimeResult.envUpdateInstruction}</span>
                <button
                  type="button"
                  onClick={() => copyText('env', oneTimeResult.envUpdateInstruction)}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white shrink-0 flex items-center gap-1"
                >
                  {copiedField === 'env' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  Copiar .env
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="flex flex-col md:flex-row gap-3 items-start md:items-end pt-1">
          <div className="flex-1 w-full">
            <label className="block text-xs text-gray-400 mb-1">Rótulo da rotação (opcional)</label>
            <input
              className="w-full bg-gray-800 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
              placeholder="Ex: Evento Demo Day Nov/2026"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-gray-300 py-2 cursor-pointer">
            <input
              type="checkbox"
              checked={keepGrace}
              onChange={(e) => setKeepGrace(e.target.checked)}
              className="rounded border-white/20"
            />
            Manter chave anterior em transição (Grace Mode)
          </label>

          <button
            type="button"
            disabled={rotating}
            onClick={() => setConfirmAction('rotate')}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
            Gerar e Rotacionar Chave
          </button>

          {overview?.hasGracePreviousKey && (
            <button
              type="button"
              disabled={revokingPrev}
              onClick={() => setConfirmAction('revokePrev')}
              className="px-4 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-xs font-semibold shrink-0 cursor-pointer"
            >
              Revogar Chave Anterior
            </button>
          )}
        </div>

        <p className="text-[11px] text-gray-400">
          Procedimento seguro: gere a chave em <strong>Grace Mode</strong>, execute{' '}
          <code className="text-gray-200">scripts\provision-esp32.cmd</code> (ou atualize{' '}
          <code className="text-gray-200">config_secrets.h</code>) e grave os 5 ESP32 um por um. Quando todos estiverem{' '}
          <code className="text-emerald-300">READY</code>, clique em <strong>Revogar Chave Anterior</strong>.
        </p>

        {keyHistory.length > 0 && (
          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="text-[11px] font-mono uppercase text-gray-500">
              Histórico de Chaves (apenas metadados e sufixo mascarado)
            </div>
            <div className="space-y-1.5">
              {keyHistory.map((k) => (
                <div
                  key={k.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs bg-black/25 px-3 py-2 rounded-lg border border-white/5"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-gray-200">{k.keyHint}</span>
                    <span className="text-gray-400">{k.label}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px]">
                    {k.isActive && <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">ATIVA</span>}
                    {k.isGracePrevious && <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">TRANSIÇÃO</span>}
                    {k.isRevoked && <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-300">REVOGADA</span>}
                    <span className="text-gray-500">{new Date(k.createdAt).toLocaleString('pt-BR')}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. JWT Secret */}
      <section className="rounded-2xl border border-white/10 bg-gray-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              {overview?.jwt?.isValid ? (
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-400" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">JWT Secret</h3>
              <p className="text-xs text-gray-400">
                Status: <span className="text-gray-200 font-mono">{overview?.jwt?.status}</span> · Origem:{' '}
                <span className="text-gray-200 font-mono">{overview?.jwt?.source}</span>
              </p>
            </div>
          </div>
        </div>
        <p className="text-xs text-gray-300">{overview?.jwt?.detail}</p>
        {overview?.vault && (
          <div className="text-xs text-gray-300 grid grid-cols-1 md:grid-cols-3 gap-3 bg-black/30 rounded-xl p-3 border border-white/5">
            <div>
              <span className="text-gray-500 block">Installation ID (mascarado)</span>
              <span className="font-mono">{overview.vault.installationIdMasked}</span>
            </div>
            <div>
              <span className="text-gray-500 block">Proteção Local</span>
              <span className="font-mono">
                {overview.vault.protectionScope} · {overview.vault.hasRestrictiveAcl ? 'ACLs NTFS OK' : 'ACLs pendentes'}
              </span>
            </div>
            <div>
              <span className="text-gray-500 block">Provisionado em</span>
              <span className="font-mono">
                {overview.vault.provisionedAtUtc
                  ? new Date(overview.vault.provisionedAtUtc).toLocaleString('pt-BR')
                  : 'N/A'}
              </span>
            </div>
          </div>
        )}
        <div className="p-3 rounded-xl bg-amber-950/25 border border-amber-500/30 text-xs text-amber-200 space-y-1">
          <div className="font-semibold">Procedimento controlado de rotação do JWT Secret:</div>
          <p className="opacity-90">
            Rotacionar <code>JWT_SECRET</code> invalida imediatamente todos os Access Tokens emitidos e desconecta operadores logados, exigindo novo login. Para rotacionar: defina um novo valor (&gt;= 32 caracteres aleatórios) em <code>.env</code> (local) ou no painel do Render, e reinicie o backend fora do horário de votação.
          </p>
        </div>
      </section>

      {/* 3. PostgreSQL & Bootstrap Local */}
      <section className="rounded-2xl border border-white/10 bg-gray-900/60 p-5 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center">
            <Database className="w-4 h-4 text-purple-300" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">PostgreSQL &amp; Recuperação Administrativa</h3>
            <p className="text-xs text-gray-400">
              Origem da conexão: <span className="font-mono text-gray-200">{overview?.databaseSource}</span> · Status:{' '}
              <span className={overview?.postgresConnected ? 'text-emerald-300' : 'text-red-300'}>
                {overview?.postgresConnected ? 'Conectado' : 'Indisponível'}
              </span>
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-black/40 border border-white/10 p-3.5 text-xs text-gray-300 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-white">
            <Terminal className="w-4 h-4 text-amber-400" />
            Bootstrap ou Recuperação de Senha Admin (somente acesso local ao servidor)
          </div>
          <p className="text-gray-400">
            Não há endpoint público de recuperação. Caso perca a senha do único Admin ou precise criar o primeiro Admin sem editar SQL manualmente, execute no computador servidor:
          </p>
          <pre className="bg-black/70 border border-white/10 rounded-lg p-2.5 font-mono text-[11px] text-emerald-300 overflow-x-auto">
            scripts\admin-bootstrap.cmd
          </pre>
        </div>
      </section>

      {/* Confirmation modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-gray-900 border border-white/10 rounded-2xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-bold text-white">
              {confirmAction === 'rotate'
                ? 'Confirmar rotação da Device API Key?'
                : 'Confirmar revogação da chave anterior?'}
            </h3>
            <p className="text-xs text-gray-300">
              {confirmAction === 'rotate'
                ? keepGrace
                  ? 'Uma nova chave será gerada para exibição única. A chave anterior continuará aceita temporariamente (Grace Mode) para não derrubar os ESP32 em campo.'
                  : 'ATENÇÃO: Sem Grace Mode, todos os ESP32 com a chave antiga serão imediatamente bloqueados (HTTP 401) até serem regravados!'
                : 'Todos os ESP32 que ainda utilizam a chave anterior passarão a receber HTTP 401 imediatamente.'}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="flex-1 px-4 py-2 rounded-xl border border-white/10 text-xs text-gray-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmAction === 'rotate' ? executeRotate : executeRevokePrevious}
                className="flex-1 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminCredentialsPanel;
