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

const TABS: { id: Tab; label: string; title: string; subtitle: string }[] = [
  {
    id: 'identity',
    label: 'Identitas',
    title: 'Identitas dan share',
    subtitle: 'Terbitkan DID, bagi recovery secret, simpan commitment on-chain',
  },
  {
    id: 'auth',
    label: 'Autentikasi',
    title: 'Autentikasi lintas platform',
    subtitle: 'Satu DID, dua aplikasi, challenge yang terikat konteks',
  },
  {
    id: 'recovery',
    label: 'Pemulihan',
    title: 'Pemulihan akun',
    subtitle: 'Rekonstruksi secret dari share, rotasi kunci tanpa pihak ketiga',
  },
  {
    id: 'guardian',
    label: 'Guardian',
    title: 'Konsol guardian',
    subtitle: 'Cocokkan kode dari pemilik, lalu setujui pelepasan share',
  },
  {
    id: 'audit',
    label: 'Audit',
    title: 'Audit trail',
    subtitle: 'Event registrasi, rotasi, dan pemulihan langsung dari chain',
  },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('identity');
  const [store, setStore] = useState<Store>(() => loadStore());
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: string; id: number } | null>(null);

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

  const active = TABS.find((item) => item.id === tab) ?? TABS[0];

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand-text">
          <strong>SSS / DID</strong>
          <span>pemulihan akun</span>
        </div>

        <nav className="nav" aria-label="Bagian konsol">
          {TABS.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${item.id === tab ? 'active' : ''}`}
              aria-current={item.id === tab ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>


        <div className="rail-foot">
          <div className={`chain-dot ${health ? 'online' : 'offline'}`} />
          <div className="chain-meta">
            <span className="mono">{health ? `chain ${health.chainId}` : healthError ? 'RPC tidak terhubung' : 'menghubungkan'}</span>
            <span className="dim">{health ? `registry ${short(health.registry, 6, 4)}` : ''}</span>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-text">
            <h1>{active.title}</h1>
            <p className="muted">{active.subtitle}</p>
          </div>
          <div className="topbar-side">
            {store.identity ? (
              <div className="did-chip" title={store.identity.did}>
                <span className={`dot ${store.identity.authPrivateKey ? 'dot-on' : 'dot-off'}`} />
                <span className="mono">{short(store.identity.did, 14, 6)}</span>
                <span className="did-version">v{store.identity.version}</span>
              </div>
            ) : (
              <span className="pill">belum ada identitas</span>
            )}
          </div>
        </header>

        <div className="page">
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

          <footer className="page-foot">
            <span>Prototype penelitian, bukan produk. Kunci demo disimpan di localStorage perangkat ini.</span>
            <span className="mono">{health ? `relayer ${short(health.relayer, 6, 4)}` : 'tanpa koneksi'}</span>
          </footer>
        </div>
      </main>

      {toast && (
        <div className={`toast toast-${toast.tone}`} key={toast.id}>
          <span className="toast-dot" />
          {toast.message}
        </div>
      )}
    </div>
  );
}
