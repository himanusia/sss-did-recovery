import { useEffect, useState } from 'react';
import { api, type Health } from './api';
import { loadStore, saveStore, type Store } from './identity';
import { short } from './components';
import { IdentityScreen } from './screens/Identity';
import { AuthScreen } from './screens/Auth';
import { RecoveryScreen } from './screens/Recovery';
import { AuditScreen } from './screens/Audit';
import { GuardianScreen } from './screens/Guardian';

type Tab = 'identity' | 'auth' | 'recovery' | 'guardian' | 'audit';

const TABS: { id: Tab; label: string }[] = [
  { id: 'identity', label: 'Identitas' },
  { id: 'auth', label: 'Autentikasi' },
  { id: 'recovery', label: 'Pemulihan' },
  { id: 'guardian', label: 'Guardian' },
  { id: 'audit', label: 'Audit' },
];

function readTab(): Tab {
  const value = new URLSearchParams(window.location.search).get('tab');
  return TABS.some((item) => item.id === value) ? (value as Tab) : 'identity';
}

export default function App() {
  const [tab, setTabState] = useState<Tab>(readTab);
  const [store, setStore] = useState<Store>(() => loadStore());
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: string; id: number } | null>(null);

  function setTab(next: Tab) {
    setTabState(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }

  useEffect(() => {
    saveStore(store);
  }, [store]);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const next = await api.health();
        if (!alive) return;
        setHealth(next);
        setHealthError(null);
      } catch (cause) {
        if (!alive) return;
        setHealthError(cause instanceof Error ? cause.message : String(cause));
      }
    }
    load();
    const timer = window.setInterval(load, 8000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function notify(message: string, tone: 'ok' | 'warn' | 'danger' = 'ok') {
    setToast({ message, tone, id: Date.now() });
  }

  const identity = store.identity;

  return (
    <div className="shell">
      <a className="skip" href="#main">Lewati ke konten</a>
      <header className="header">
        <div className="header-brand">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <rect width="24" height="24" rx="6" fill="currentColor" />
            <path d="M6 16.5c2.2-5.5 4.4-8 6-8s3.8 2.5 6 8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="6" cy="16.5" r="1.6" fill="#fff" />
            <circle cx="12" cy="8.5" r="1.6" fill="#fff" />
            <circle cx="18" cy="16.5" r="1.6" fill="#fff" />
          </svg>
          <strong>sss/did</strong>
          <span className="header-sep">/</span>
          <span>konsol pemulihan</span>
        </div>
        <div className="header-meta">
          <span className={`net ${health ? 'net-on' : 'net-off'}`} title={health ? health.registry : healthError ?? ''}>
            {health ? `Besu QBFT · chain ${health.chainId}` : healthError ? 'RPC tidak terhubung' : 'Menghubungkan…'}
          </span>
          {identity ? (
            <span className="did-chip" title={identity.did}>
              <code translate="no">{short(identity.did, 12, 4)}</code>
              <span className="counter">v{identity.version}</span>
              <span className={identity.authPrivateKey ? 'pill pill-ok' : 'pill pill-danger'}>
                {identity.authPrivateKey ? 'kunci ada' : 'kunci hilang'}
              </span>
            </span>
          ) : (
            <span className="fg-muted">Belum ada identitas</span>
          )}
        </div>
      </header>

      <nav className="tabs" aria-label="Bagian konsol">
        {TABS.map((item) => (
          <button
            key={item.id}
            className={`tab ${item.id === tab ? 'tab-active' : ''}`}
            aria-current={item.id === tab ? 'page' : undefined}
            onClick={() => setTab(item.id)}
          >
            {item.label}
            {item.id === 'recovery' && store.pending && <span className="counter counter-accent">berjalan</span>}
          </button>
        ))}
      </nav>

      <main className="main" id="main">
        <div className="tab-panel" hidden={tab !== 'identity'}>
          <IdentityScreen store={store} onStore={setStore} toast={notify} goRecovery={() => setTab('recovery')} />
        </div>
        <div className="tab-panel" hidden={tab !== 'auth'}>
          <AuthScreen store={store} health={health} goRecovery={() => setTab('recovery')} />
        </div>
        <div className="tab-panel" hidden={tab !== 'recovery'}>
          <RecoveryScreen store={store} onStore={setStore} toast={notify} goAuth={() => setTab('auth')} />
        </div>
        <div className="tab-panel" hidden={tab !== 'guardian'}>
          <GuardianScreen toast={notify} />
        </div>
        <div className="tab-panel" hidden={tab !== 'audit'}>
          <AuditScreen store={store} health={health} />
        </div>
      </main>

      <footer className="footer">
        <span>Prototipe IF4035 Blockchain · kunci demo disimpan di localStorage perangkat ini</span>
        {health && (
          <span>
            registry <code translate="no">{short(health.registry, 6, 4)}</code> · relayer{' '}
            <code translate="no">{short(health.relayer, 6, 4)}</code>
          </span>
        )}
      </footer>

      {toast && (
        <div className={`toast toast-${toast.tone}`} key={toast.id} role="status" aria-live="polite">
          {toast.message}
        </div>
      )}
    </div>
  );
}
