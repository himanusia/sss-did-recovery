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

  const identity = store.identity;

  return (
    <div className="shell">
      <header className="bar">
        <span className="wordmark">sss/did</span>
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
        <div className="bar-side">
          {identity ? (
            <span className="did-chip" title={identity.did}>
              <span className={`key-state ${identity.authPrivateKey ? 'key-on' : 'key-off'}`}>
                {identity.authPrivateKey ? 'kunci di perangkat' : 'kunci hilang'}
              </span>
              <span className="did-chip-id">{short(identity.did, 12, 4)}</span>
              <span className="did-version">v{identity.version}</span>
            </span>
          ) : (
            <span className="did-chip did-chip-empty">belum ada identitas</span>
          )}
        </div>
      </header>

      <main className="main">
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

      <footer className="foot">
        <span className="foot-name">sss/did</span>
        <span>
          Prototipe IF4035 Blockchain. Kunci demo disimpan di localStorage perangkat ini.
          {health
            ? ` Besu QBFT chain ${health.chainId}, registry ${short(health.registry, 6, 4)}, relayer ${short(health.relayer, 6, 4)}.`
            : healthError
              ? ' RPC tidak terhubung.'
              : ' Menghubungkan ke chain…'}
        </span>
      </footer>

      {toast && (
        <div className={`toast toast-${toast.tone}`} key={toast.id} role="status">
          {toast.message}
        </div>
      )}
    </div>
  );
}
