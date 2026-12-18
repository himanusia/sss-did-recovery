import { useEffect, useState } from 'react';
import { api, type Health } from './api';
import { hasAuthKey, loadStore, saveStore, type Store } from './identity';
import { short } from './components';
import { IdentityScreen } from './screens/Identity';
import { AuthScreen } from './screens/Auth';
import { RecoveryScreen } from './screens/Recovery';
import { AuditScreen } from './screens/Audit';
import { GuardianScreen } from './screens/Guardian';

type Tab = 'identity' | 'auth' | 'recovery' | 'audit' | 'guardian';

const OWNER: { id: Tab; label: string }[] = [
  { id: 'identity', label: 'Identitas' },
  { id: 'auth', label: 'Aplikasi' },
  { id: 'recovery', label: 'Pemulihan' },
  { id: 'audit', label: 'Riwayat' },
];

function readTab(): Tab {
  const value = new URLSearchParams(window.location.search).get('tab');
  return ['identity', 'auth', 'recovery', 'audit', 'guardian'].includes(value ?? '') ? (value as Tab) : 'identity';
}

function NavIcon({ id }: { id: Tab }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      {id === 'identity' && (
        <>
          <rect x="3" y="4" width="14" height="12" rx="2" {...p} />
          <circle cx="8" cy="9" r="2" {...p} />
          <path d="M5.5 13.5c.6-1.3 1.5-2 2.5-2s1.9.7 2.5 2M12.5 8.5h2.5M12.5 11.5h2.5" {...p} />
        </>
      )}
      {id === 'auth' && (
        <>
          <rect x="3" y="3" width="6" height="6" rx="1.5" {...p} />
          <rect x="11" y="3" width="6" height="6" rx="1.5" {...p} />
          <rect x="3" y="11" width="6" height="6" rx="1.5" {...p} />
          <rect x="11" y="11" width="6" height="6" rx="1.5" {...p} />
        </>
      )}
      {id === 'recovery' && (
        <>
          <path d="M4 10a6 6 0 1 0 2-4.5" {...p} />
          <path d="M4 3.5V7h3.5" {...p} />
          <path d="M10 7.5V10l2 1.5" {...p} />
        </>
      )}
      {id === 'audit' && <path d="M4 5h12M4 10h12M4 15h8" {...p} />}
      {id === 'guardian' && (
        <>
          <path d="M10 3 4.5 5v4.5c0 3.4 2.3 6 5.5 7.5 3.2-1.5 5.5-4.1 5.5-7.5V5L10 3Z" {...p} />
          <path d="m7.5 10 1.8 1.8 3.2-3.6" {...p} />
        </>
      )}
    </svg>
  );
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
  const navButton = (item: { id: Tab; label: string }) => (
    <button
      key={item.id}
      className={`nav-item ${item.id === tab ? 'is-active' : ''}`}
      aria-current={item.id === tab ? 'page' : undefined}
      onClick={() => setTab(item.id)}
    >
      <NavIcon id={item.id} />
      <span>{item.label}</span>
      {item.id === 'recovery' && store.pending && <span className="nav-badge">berjalan</span>}
    </button>
  );

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Lewati ke konten
      </a>
      <aside className="sidebar">
        <div className="brand">sss/did</div>

        {identity ? (
          <div className="did-chip" title={identity.did}>
            <span className="did-label">Identitas aktif</span>
            <code translate="no">{short(identity.did, 14, 4)}</code>
            <span className="did-meta">
              <span className={hasAuthKey(identity) ? 'key key-on' : 'key key-off'}>
                {hasAuthKey(identity) ? (identity.authMethod === 'metamask' ? 'MetaMask' : 'kunci di perangkat') : 'kunci hilang'}
              </span>
              <span className="did-version">v{identity.version}</span>
            </span>
          </div>
        ) : (
          <div className="did-chip did-chip-empty">Belum ada identitas</div>
        )}

        <nav className="nav" aria-label="Pemilik akun">
          {OWNER.map(navButton)}
        </nav>

        <nav className="nav nav-guardian" aria-label="Sisi guardian">
          <span className="nav-group">Sisi guardian</span>
          {navButton({ id: 'guardian', label: 'Guardian' })}
        </nav>

        <div className="chain">
          <span className={health ? 'chain-dot on' : 'chain-dot'} />
          <span>
            {health ? `Besu QBFT · chain ${health.chainId}` : healthError ? 'Chain tidak terhubung' : 'Menghubungkan…'}
          </span>
        </div>
      </aside>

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
        <div className="tab-panel" hidden={tab !== 'audit'}>
          <AuditScreen store={store} health={health} />
        </div>
        <div className="tab-panel" hidden={tab !== 'guardian'}>
          <GuardianScreen toast={notify} />
        </div>
      </main>

      {toast && (
        <div className={`toast toast-${toast.tone}`} key={toast.id} role="status" aria-live="polite">
          {toast.message}
        </div>
      )}
    </div>
  );
}
