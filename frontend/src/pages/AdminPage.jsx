import React, { useState, useEffect, useCallback } from 'react';
import { Shield, ArrowLeft, Users, Cpu, KeyRound, History, LayoutGrid } from 'lucide-react';
import { Link } from 'react-router-dom';
import { adminApi } from '../api/adminApi';
import { AdminUsersPanel } from '../components/admin/AdminUsersPanel';
import { AdminSecurityOverviewTab } from '../components/admin/AdminSecurityOverviewTab';
import { AdminDevicesPanel } from '../components/admin/AdminDevicesPanel';
import { AdminCredentialsPanel } from '../components/admin/AdminCredentialsPanel';
import { AdminSecurityAuditTab } from '../components/admin/AdminSecurityAuditTab';

const ADMIN_TABS = [
  { id: 'overview', label: 'Visão Geral', icon: LayoutGrid },
  { id: 'users', label: 'Usuários', icon: Users },
  { id: 'devices', label: 'Dispositivos ESP32', icon: Cpu },
  { id: 'credentials', label: 'Credenciais & Chaves', icon: KeyRound },
  { id: 'audit', label: 'Auditoria', icon: History },
];

/**
 * AdminPage — Central de Segurança, Usuários, Dispositivos e Credenciais (/admin).
 * Acessível apenas por usuários com role Admin.
 */
export function AdminPage() {
  const [activeTab, setActiveTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState('');

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError('');
    try {
      const data = await adminApi.getSecurityOverview();
      setOverview(data);
    } catch (err) {
      setOverviewError(err.message || 'Erro ao carregar visão geral de segurança.');
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  return (
    <div className="min-h-screen bg-gray-950 text-white p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Page header */}
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/operator/cockpit"
            className="p-2 rounded-xl border border-white/10 hover:border-white/20 text-gray-400 hover:text-white transition-all"
            title="Voltar ao cockpit"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-red-600 to-red-800 flex items-center justify-center shadow-lg shadow-red-500/20">
              <Shield className="w-4.5 h-4.5 text-white" />
            </div>
            <div>
              <span className="text-[11px] font-mono uppercase tracking-widest text-red-400 block">
                Central Administrativa
              </span>
              <h1 className="text-lg font-bold text-white leading-none mt-0.5">
                Segurança, Credenciais &amp; Dispositivos
              </h1>
            </div>
          </div>

          <div className="ml-auto px-3 py-1 rounded-xl bg-red-500/10 border border-red-500/30 text-[11px] font-mono uppercase text-red-400">
            Admin Only
          </div>
        </div>

        {/* Navigation tabs */}
        <nav className="flex items-center gap-2 overflow-x-auto pb-1" aria-label="Navegação Administrativa">
          {ADMIN_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all border shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-red-950/40 border-red-500/50 text-white shadow-lg shadow-red-950/30'
                    : 'bg-white/[0.03] border-white/5 text-gray-400 hover:text-gray-200 hover:bg-white/[0.06]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Main panel */}
        <div className="glass-panel rounded-2xl p-5 md:p-6 border border-white/10">
          {activeTab === 'overview' && (
            <AdminSecurityOverviewTab
              overview={overview}
              loading={overviewLoading}
              error={overviewError}
              onRefresh={loadOverview}
              onNavigateTab={setActiveTab}
            />
          )}
          {activeTab === 'users' && <AdminUsersPanel />}
          {activeTab === 'devices' && <AdminDevicesPanel onChanged={loadOverview} />}
          {activeTab === 'credentials' && (
            <AdminCredentialsPanel overview={overview} onRefresh={loadOverview} />
          )}
          {activeTab === 'audit' && <AdminSecurityAuditTab />}
        </div>
      </div>
    </div>
  );
}

export default AdminPage;
