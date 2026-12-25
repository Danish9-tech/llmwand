import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Cpu,
  Crown,
  KeyRound,
  LayoutDashboard,
  MessageSquareCode,
  Sparkles,
  Terminal,
  Wand2
} from 'lucide-react';
import { AgentsTab } from './components/AgentsTab';
import { AnalyticsTab } from './components/AnalyticsTab';
import { ArchitectureTab } from './components/ArchitectureTab';
import { ByokTab } from './components/ByokTab';
import { KeylessTab } from './components/KeylessTab';
import { LicenseModal } from './components/LicenseModal';
import { OverviewTab } from './components/OverviewTab';
import { PlaygroundTab } from './components/PlaygroundTab';
import { PremiumTab } from './components/PremiumTab';
import {
  AnalyticsResponse,
  AnnouncementItem,
  api,
  CatalogResponse,
  FeatureFlagConfig,
  LicenseStatus,
  MasterKeyInfo,
  RuntimeSettings,
  UpdateCheckResponse,
  VirtualKeyItem
} from './lib/api';

type NavTab =
  | 'overview'
  | 'architecture'
  | 'keyless'
  | 'byok'
  | 'playground'
  | 'agents'
  | 'analytics'
  | 'premium';

export default function App() {
  const [tab, setTab] = useState<NavTab>('overview');
  const [master, setMaster] = useState<MasterKeyInfo | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [settings, setSettings] = useState<RuntimeSettings | null>(null);
  const [virtualKeys, setVirtualKeys] = useState<VirtualKeyItem[]>([]);
  const [license, setLicense] = useState<LicenseStatus | null>(null);
  const [featureFlags, setFeatureFlags] = useState<FeatureFlagConfig[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResponse | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [proModalOpen, setProModalOpen] = useState(false);
  const [bridgeOnline, setBridgeOnline] = useState(true);

  const loadAll = useCallback(async () => {
    try {
      const [m, c, a, s, vk, lic, ann, upd] = await Promise.all([
        api.getMasterKey(),
        api.getCatalog(),
        api.getAnalytics(),
        api.getSettings(),
        api.listVirtualKeys(),
        api.getLicense(),
        api.getAnnouncements(),
        api.checkUpdates().catch(() => null)
      ]);
      setMaster(m);
      setCatalog(c);
      setAnalytics(a);
      setSettings(s);
      setVirtualKeys(vk.keys || []);
      setLicense(lic.status);
      setFeatureFlags(lic.featureFlags || []);
      setAnnouncements(ann.announcements || []);
      if (upd) setUpdateInfo(upd);
      setBridgeOnline(true);
    } catch {
      setBridgeOnline(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, 8000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleUpdateSettings = async (patch: Partial<RuntimeSettings>) => {
    try {
      const updated = await api.updateSettings(patch);
      setSettings(updated);
    } catch {
      setProModalOpen(true);
    }
  };

  const handleClearPressure = async () => {
    await api.clearPressure();
    await loadAll();
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    {
      id: 'architecture',
      label: 'Live Flow',
      icon: <Cpu className="w-4 h-4 text-[#FF6B3D]" />,
      badge: 'Visual'
    },
    {
      id: 'keyless',
      label: 'Keyless Models',
      icon: <Sparkles className="w-4 h-4" />,
      badge: String(catalog?.keylessTab.length || 0)
    },
    {
      id: 'byok',
      label: 'Keys & BYOK',
      icon: <KeyRound className="w-4 h-4" />,
      badge: `${catalog?.stats?.totalKeys || 0} keys`
    },
    { id: 'playground', label: 'Playground', icon: <MessageSquareCode className="w-4 h-4" /> },
    { id: 'agents', label: 'Coding Agents', icon: <Terminal className="w-4 h-4" /> },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'premium', label: 'Premium', icon: <Crown className="w-4 h-4 text-amber-400" /> }
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row text-slate-100">
      {/* User App Sidebar (Admin Panel is strictly separated into /admin app!) */}
      <aside className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-[#26262B] bg-[#101012] p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3 px-2 py-2 mb-6">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF6B3D] to-[#FF3D00] flex items-center justify-center shadow-[0_0_24px_rgba(255,82,27,0.38)]">
              <Wand2 className="w-5 h-5 text-[#09090B]" />
            </div>
            <div>
              <div className="font-bold text-lg tracking-tight text-white">LLMWand</div>
              <div className="text-[11px] text-cyan-400 font-mono">v0.3 Middle Bridge</div>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                    active
                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-400/35'
                      : 'text-slate-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    {item.label}
                  </span>
                  {item.badge && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/5 text-slate-300">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-6 space-y-3">
          {/* Pro Plan Pill */}
          <button
            onClick={() => setProModalOpen(true)}
            className={`w-full p-3 rounded-xl border text-left transition-all flex items-center justify-between ${
              license?.active
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                : 'bg-white/[0.03] border-white/10 hover:border-amber-400/40 text-slate-300'
            }`}
          >
            <div>
              <div className="text-xs font-bold flex items-center gap-1.5">
                <Crown className="w-3.5 h-3.5 text-amber-400" />
                {license?.active ? `LLMWand ${license.tier.toUpperCase()}` : 'Activate Pro'}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {license?.active ? 'All Pro features unlocked' : 'Multi-key pools & Context Diet'}
              </div>
            </div>
          </button>

          <div className="pt-3 border-t border-white/10 px-2 text-xs">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  bridgeOnline ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'
                }`}
              />
              <span className={bridgeOnline ? 'text-emerald-300 font-medium' : 'text-rose-400'}>
                {bridgeOnline ? 'Middle Bridge Online' : 'Bridge Disconnected'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 font-mono mt-1">127.0.0.1:4100</div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 md:p-8 overflow-y-auto max-w-7xl w-full mx-auto">
        {updateInfo?.updateAvailable &&
          dismissedUpdateVersion !== updateInfo.latestVersion && (
            <div className="mb-5 glass-card rounded-2xl px-5 py-3.5 border border-amber-400/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <span className="font-bold text-amber-300">
                  Update available: v{updateInfo.latestVersion}
                </span>
                {updateInfo.releaseNotes && (
                  <span className="text-slate-300 ml-2">
                    {updateInfo.releaseNotes.slice(0, 140)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={updateInfo.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-obsidian font-semibold"
                >
                  Update Now
                </a>
                <button
                  onClick={() => setDismissedUpdateVersion(updateInfo.latestVersion)}
                  className="px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-white"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
        {tab === 'overview' && (
          <OverviewTab
            master={master}
            analytics={analytics}
            settings={settings}
            license={license}
            announcements={announcements}
            providers={[...(catalog?.keylessTab || []), ...(catalog?.byokTab || [])]}
            onOpenProModal={() => setProModalOpen(true)}
            onUpdateSettings={handleUpdateSettings}
            onClearPressure={handleClearPressure}
            onRefreshAll={loadAll}
          />
        )}
        {tab === 'architecture' && (
          <ArchitectureTab
            master={master}
            analytics={analytics}
            catalog={catalog}
            license={license}
            onRefresh={loadAll}
          />
        )}
        {tab === 'keyless' && (
          <KeylessTab
            providers={catalog?.keylessTab || []}
            disabledModels={settings?.disabledModels || []}
            onRefresh={loadAll}
          />
        )}
        {tab === 'byok' && (
          <ByokTab
            providers={catalog?.byokTab || []}
            stats={catalog?.stats}
            virtualKeys={virtualKeys}
            license={license}
            disabledModels={settings?.disabledModels || []}
            onOpenProModal={() => setProModalOpen(true)}
            onRefresh={loadAll}
          />
        )}
        {tab === 'playground' && (
          <PlaygroundTab
            master={master}
            license={license}
            onOpenProModal={() => setProModalOpen(true)}
            onRefreshAnalytics={loadAll}
          />
        )}
        {tab === 'agents' && (
          <AgentsTab
            master={master}
            license={license}
            onOpenProModal={() => setProModalOpen(true)}
          />
        )}
        {tab === 'analytics' && <AnalyticsTab analytics={analytics} catalog={catalog} />}
        {tab === 'premium' && (
          <PremiumTab
            license={license}
            updateInfo={updateInfo}
            onRefresh={loadAll}
            onUpdateInfo={setUpdateInfo}
          />
        )}
      </main>

      <LicenseModal
        open={proModalOpen}
        license={license}
        featureFlags={featureFlags}
        onClose={() => setProModalOpen(false)}
        onRefresh={loadAll}
      />
    </div>
  );
}
