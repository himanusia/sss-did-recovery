import { useState } from 'react';
import { Wallet, getBytes } from 'ethers';
import { api, ApiError, type Challenge, type Session } from '../api';
import type { Store } from '../identity';
import { CheckMark, Empty, Flash, Hash, PageHead, Pill, Props, Sheet, short } from '../components';

interface AppSession {
  session: Session;
  latencyMs: number;
  challenge: Challenge;
  signature: string;
  checkedAt: number | null;
}

export function AuthScreen({
  store,
  health,
  goRecovery,
}: {
  store: Store;
  health: { apps: Record<string, string> } | null;
  goRecovery: () => void;
}) {
  const identity = store.identity;
  const [sessions, setSessions] = useState<Record<string, AppSession>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apps = health?.apps ?? { klinik: 'Portal Klinik', market: 'Pasar Digital' };

  async function login(appId: string) {
    if (!identity?.authPrivateKey) return;
    setBusy(appId);
    setError(null);
    const started = performance.now();
    try {
      const challenge = await api.challenge(identity.did, appId);
      const wallet = new Wallet(identity.authPrivateKey);
      const signature = await wallet.signTypedData(
        challenge.typedData.domain,
        challenge.typedData.types,
        challenge.typedData.message,
      );
      const verified = await api.verify(challenge.challengeId, signature);
      setSessions((current) => ({
        ...current,
        [appId]: {
          session: verified.session,
          latencyMs: Math.round(performance.now() - started),
          challenge,
          signature,
          checkedAt: null,
        },
      }));
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function logout(appId: string) {
    const current = sessions[appId];
    if (!current) return;
    try {
      await api.logout(current.session.token);
    } catch {
      // the local session is dropped either way; a dead token is not an error for the user
    }
    setSessions((previous) => {
      const next = { ...previous };
      delete next[appId];
      return next;
    });
  }

  async function check(appId: string) {
    const current = sessions[appId];
    if (!current) return;
    setBusy(appId);
    try {
      const { document } = await api.session(current.session.token);
      setSessions((previous) => ({
        ...previous,
        [appId]: {
          ...previous[appId],
          checkedAt: Date.now(),
          session: { ...previous[appId].session, authKey: document.authKey },
        },
      }));
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  if (!identity) {
    return (
      <Empty title="Belum ada identitas">Buat identitas dulu. Login memakai tanda tangan kunci DID, bukan password.</Empty>
    );
  }

  const lost = !identity.authPrivateKey;
  const CHECKS = [
    ['DID terdaftar dan aktif', 'dibaca dari registry'],
    ['Tanda tangan cocok dengan auth key', 'ecrecover, EIP-712'],
    ['Nonce baru', 'sekali pakai, 120 detik'],
    ['Domain cocok', 'aplikasi, chain, registry'],
  ];

  return (
    <>
      <PageHead title="Aplikasi" description="Satu DID, dua aplikasi. Tanda tangan untuk satu aplikasi ditolak di aplikasi lain." />
      {lost && (
        <Flash
          tone="warn"
          actions={
            <button className="btn" onClick={goRecovery}>
              Pulihkan akun
            </button>
          }
        >
          Kunci autentikasi tidak ada di perangkat ini, jadi login tidak bisa dilakukan.
        </Flash>
      )}
      {error && <Flash tone="danger">{error}</Flash>}

      <div className="apps">
        {Object.entries(apps).map(([appId, appName]) => {
          const result = sessions[appId];
          return (
            <section key={appId} className={`sheet app app-${appId}`}>
              <header className="app-head">
                <span className="app-logo" aria-hidden="true">
                  {appName.split(' ').map((word) => word[0]).join('')}
                </span>
                <div>
                  <h2>{appName}</h2>
                  <code>{appId}</code>
                </div>
                {result ? <Pill tone="ok">sesi aktif</Pill> : <Pill>belum masuk</Pill>}
              </header>
              {result ? (
                <>
                  <Props
                    rows={[
                      ['Waktu login', `${result.latencyMs} ms`],
                      ['Auth key', <Hash value={result.session.authKey} head={10} tail={6} />],
                      ['Sesi berakhir', new Date(result.session.expiresAt).toLocaleTimeString('id-ID')],
                      ['Nonce', <code>{short(result.challenge.typedData.message.nonce, 10, 6)}</code>],
                      ['Sesi dicek', result.checkedAt ? new Date(result.checkedAt).toLocaleTimeString('id-ID') : 'belum'],
                    ]}
                  />
                  <div className="actions">
                    <button className="btn" onClick={() => check(appId)} disabled={busy === appId}>
                      {busy === appId ? 'Memeriksa…' : 'Cek sesi aktif'}
                    </button>
                    <button className="btn" onClick={() => login(appId)} disabled={busy === appId}>
                      Login ulang
                    </button>
                    <button className="btn btn-quiet" onClick={() => logout(appId)} disabled={busy === appId}>
                      Keluar
                    </button>
                  </div>
                </>
              ) : (
                <div className="app-login">
                  <p className="note">Perangkat menandatangani challenge sekali pakai; server mencocokkannya dengan DID on-chain.</p>
                  <button className="btn btn-brand" onClick={() => login(appId)} disabled={lost || busy === appId}>
                    {busy === appId ? 'Menandatangani…' : `Masuk ke ${appName}`}
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <Sheet title="Diperiksa server sebelum sesi terbit">
        <ul className="checks">
          {CHECKS.map(([name, note]) => (
            <li key={name}>
              <CheckMark size={16} />
              <span>{name}</span>
              <span className="muted">{note}</span>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
