import React from 'react';
import {
  ShieldCheck,
  Database,
  KeyRound,
  Cpu,
  Users,
  AlertTriangle,
  AlertCircle,
  Info,
  RefreshCw,
  CheckCircle2,
  XCircle,
} from 'lucide-react';

function StatusCard({ icon: Icon, title, ok, statusLabel, detail, subtext, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left bg-gray-900/70 hover:bg-gray-900 border border-white/10 hover:border-white/20 rounded-2xl p-4 transition-all flex flex-col gap-2 cursor-pointer"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-gray-400">
          <Icon className="w-4 h-4 text-gray-300" />
          <span>{title}</span>
        </div>
        <span
          className={`inline-flex items-center gap-1 text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
            ok
              ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
              : 'text-red-300 bg-red-500/10 border-red-500/30'
          }`}
        >
          {ok ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
          {statusLabel}
        </span>
      </div>
      <div className="text-sm font-semibold text-white">{detail}</div>
      {subtext && <div className="text-[11px] text-gray-500 font-mono truncate">{subtext}</div>}
    </button>
  );
}

const ALERT_STYLES = {
  critical: {
    box: 'bg-red-950/50 border-red-500/40 text-red-200',
    icon: AlertCircle,
    iconColor: 'text-red-400',
    badge: 'CRÍTICO',
  },
  warning: {
    box: 'bg-amber-950/40 border-amber-500/40 text-amber-200',
    icon: AlertTriangle,
    iconColor: 'text-amber-400',
    badge: 'ATENÇÃO',
  },
  info: {
    box: 'bg-sky-950/40 border-sky-500/30 text-sky-200',
    icon: Info,
    iconColor: 'text-sky-400',
    badge: 'INFO',
  },
};

export function AdminSecurityOverviewTab({ overview, loading, error, onRefresh, onNavigateTab }) {
  if (loading && !overview) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        Verificando postura de segurança e provisionamento...
      </div>
    );
  }

  if (error && !overview) {
    return (
      <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/40 text-sm text-red-200 flex items-center justify-between gap-3">
        <span>{error}</span>
        <button
          type="button"
          onClick={onRefresh}
          className="px-3 py-1.5 rounded-lg bg-red-600/30 hover:bg-red-600/50 text-xs font-semibold"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (!overview) return null;

  const {
    backendOperational,
    environment,
    showMode,
    storageEngine,
    postgresConnected,
    databaseSource,
    securityValid,
    jwt,
    deviceApiKey,
    users,
    devices,
    alerts = [],
    checkedAt,
  } = overview;

  return (
    <div className="space-y-6">
      {/* Header banner */}
      <div
        className={`rounded-2xl p-4 border flex flex-wrap items-center justify-between gap-4 ${
          securityValid
            ? 'bg-emerald-950/25 border-emerald-500/30'
            : 'bg-red-950/30 border-red-500/40'
        }`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
              securityValid
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/15 border-red-500/30 text-red-400'
            }`}
          >
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              {securityValid
                ? 'Configuração de Segurança Operacional'
                : 'Pendências Críticas de Provisionamento'}
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">
              Ambiente: <span className="text-gray-200 font-mono">{environment}</span> · Modo:{' '}
              <span className="text-gray-200 font-mono">{showMode}</span> · Storage:{' '}
              <span className="text-gray-200 font-mono">{storageEngine}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {checkedAt && (
            <span className="text-[11px] text-gray-500 font-mono">
              Atualizado: {new Date(checkedAt).toLocaleTimeString('pt-BR')}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 hover:border-white/20 text-xs text-gray-300 hover:text-white transition-all cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* Cards grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <StatusCard
          icon={ShieldCheck}
          title="Backend"
          ok={backendOperational}
          statusLabel={backendOperational ? 'ONLINE' : 'OFFLINE'}
          detail="API & Auth Operacional"
          subtext={`Modo ${showMode} (${environment})`}
          onClick={onRefresh}
        />

        <StatusCard
          icon={Database}
          title="PostgreSQL"
          ok={postgresConnected}
          statusLabel={postgresConnected ? 'CONECTADO' : 'INDISPONÍVEL'}
          detail={postgresConnected ? 'Banco relacional ativo' : 'Sem conexão ao banco'}
          subtext={`Origem: ${databaseSource}`}
          onClick={() => onNavigateTab('credentials')}
        />

        <StatusCard
          icon={KeyRound}
          title="JWT Secret"
          ok={jwt?.isValid}
          statusLabel={jwt?.status === 'Configured' ? 'CONFIGURADO' : 'FALLBACK'}
          detail={jwt?.status === 'Configured' ? 'Assinatura HMAC-SHA256 válida' : 'Usando segredo local'}
          subtext={`Origem: ${jwt?.source || 'N/A'}`}
          onClick={() => onNavigateTab('credentials')}
        />

        <StatusCard
          icon={KeyRound}
          title="Device API Key (ESP32)"
          ok={deviceApiKey?.isValid}
          statusLabel={deviceApiKey?.isValid ? 'CONFIGURADA' : 'AUSENTE'}
          detail={deviceApiKey?.isValid ? 'X-Device-Key ativa' : 'Chave não configurada'}
          subtext={`Origem: ${deviceApiKey?.source || 'NONE'}`}
          onClick={() => onNavigateTab('credentials')}
        />

        <StatusCard
          icon={Users}
          title="Usuários & Acessos"
          ok={(users?.activeAdmins ?? 0) > 0}
          statusLabel={`${users?.active ?? 0} ATIVOS`}
          detail={`${users?.admins ?? 0} Admin · ${users?.operators ?? 0} Operator · ${users?.viewers ?? 0} Viewer`}
          subtext={`${users?.inactive ?? 0} inativo(s)`}
          onClick={() => onNavigateTab('users')}
        />

        <StatusCard
          icon={Cpu}
          title="Frota ESP32 (5 Cadeiras)"
          ok={(devices?.ready ?? 0) > 0 && (devices?.revoked ?? 0) === 0}
          statusLabel={`${devices?.ready ?? 0}/5 READY`}
          detail={`${devices?.total ?? 0} registrado(s) · ${devices?.offline ?? 0} offline · ${devices?.revoked ?? 0} revogado(s)`}
          subtext={`Sem heartbeat (>30s): ${devices?.staleNoHeartbeat ?? 0} · Vagas: ${devices?.unprovisionedChairs ?? 5}`}
          onClick={() => onNavigateTab('devices')}
        />
      </div>

      {overview?.vault && (
        <div className="grid grid-cols-1 gap-4">
          <StatusCard
            icon={ShieldCheck}
            title="Cofre Local (Windows DPAPI)"
            ok={overview.vault.isInitialized && overview.vault.isDpapiProtected && overview.vault.hasRestrictiveAcl}
            statusLabel={overview.vault.isInitialized ? 'PROTEGIDO' : 'AUSENTE'}
            detail={`Installation ID: ${overview.vault.installationIdMasked}`}
            subtext={`${overview.vault.protectionScope} · ${overview.vault.hasRestrictiveAcl ? 'ACLs restritivas ativas' : 'Verificar ACLs'}`}
            onClick={() => onNavigateTab('credentials')}
          />
        </div>
      )}

      {/* Alerts */}
      <div className="space-y-3">
        <h3 className="text-xs font-mono uppercase tracking-wider text-gray-400">
          Alertas e Diagnóstico de Provisionamento ({alerts.length})
        </h3>

        {alerts.length === 0 ? (
          <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/20 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Nenhum alerta de segurança ou provisionamento detectado neste momento.
          </div>
        ) : (
          <div className="space-y-2.5">
            {alerts.map((alert) => {
              const style = ALERT_STYLES[alert.severity] || ALERT_STYLES.info;
              const Icon = style.icon;
              return (
                <div key={alert.code} className={`p-3.5 rounded-xl border text-xs flex items-start gap-3 ${style.box}`}>
                  <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${style.iconColor}`} />
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/30">
                        {style.badge}
                      </span>
                      <span className="font-semibold text-white">{alert.title}</span>
                    </div>
                    <p className="opacity-90">{alert.message}</p>
                    {alert.actionHint && (
                      <p className="text-[11px] opacity-80 font-mono">→ {alert.actionHint}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default AdminSecurityOverviewTab;
