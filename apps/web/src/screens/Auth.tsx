import { useState } from 'react';
import { Wallet, getBytes } from 'ethers';
import { api, ApiError, type Challenge, type Session } from '../api';
import type { Store } from '../identity';
import { Empty, Hash, Row, Rows, Stage, short } from '../components';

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
      <Empty title="Belum ada identitas.">
        Terbitkan identitas dulu di tab Identitas. Login memakai DID dan tanda tangan kunci autentikasi, bukan password.
      </Empty>
    );
  }

  const lost = !identity.authPrivateKey;

  return (
    <div className="screen">
      <Stage
        tone={lost ? 'danger' : undefined}
        title={lost ? 'Login terkunci sampai pemulihan.' : 'Satu DID, dua aplikasi.'}
        lead={
          lost
            ? 'Kunci autentikasi tidak ada di perangkat ini, jadi tidak ada yang bisa menandatangani challenge.'
            : 'Tiap aplikasi mengirim challenge yang terikat ke namanya sendiri, chain, dan alamat registry. Tanda tangan untuk satu aplikasi ditolak di aplikasi lain.'
        }
        work={
          <div className="apps">
            {Object.entries(apps).map(([appId, appName]) => {
              const result = sessions[appId];
              return (
                <div key={appId} className={`app app-${appId}`} data-ui>
                  <div className="app-top">
                    <span className="app-logo">{appName.split(' ').map((word) => word[0]).join('')}</span>
                    <span className="app-name">{appName}</span>
                    <span className="app-id">{appId}</span>
                  </div>
                  {result ? (
                    <div className="app-body">
                      <p className="app-hello">
                        Masuk sebagai <strong>{short(identity.did, 12, 4)}</strong>
                      </p>
                      <dl className="app-facts">
                        <dt>waktu login</dt>
                        <dd>{result.latencyMs} ms</dd>
                        <dt>auth key</dt>
                        <dd><Hash value={result.session.authKey} head={8} tail={4} /></dd>
                        <dt>sesi berakhir</dt>
                        <dd>
                          {new Date(result.session.expiresAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </dd>
                        <dt>sesi dicek</dt>
                        <dd>{result.checkedAt ? new Date(result.checkedAt).toLocaleTimeString('id-ID') : 'belum'}</dd>
                      </dl>
                      <details className="app-details">
                        <summary>Challenge yang ditandatangani</summary>
                        <dl className="app-facts">
                          <dt>app</dt>
                          <dd>{result.challenge.typedData.message.app}</dd>
                          <dt>nonce</dt>
                          <dd>{short(result.challenge.typedData.message.nonce, 10, 6)}</dd>
                          <dt>signature</dt>
                          <dd>{short(result.signature, 10, 6)}</dd>
                        </dl>
                      </details>
                      <div className="app-actions">
                        <button className="app-btn app-btn-main" onClick={() => check(appId)} disabled={busy === appId}>
                          {busy === appId ? 'Memeriksa…' : 'Cek sesi aktif'}
                        </button>
                        <button className="app-btn" onClick={() => login(appId)} disabled={busy === appId}>
                          Login ulang
                        </button>
                        <button className="app-btn" onClick={() => logout(appId)} disabled={busy === appId}>
                          Keluar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="app-body">
                      <p className="app-hello">Masuk tanpa password</p>
                      <p className="app-note">Perangkat menandatangani challenge EIP-712 sekali pakai dengan kunci DID.</p>
                      <button
                        className="app-btn app-btn-main app-btn-wide"
                        onClick={() => login(appId)}
                        disabled={lost || busy === appId}
                      >
                        {busy === appId ? 'Menandatangani…' : `Masuk ke ${appName}`}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        }
      >
        {lost && (
          <div className="actions">
            <button className="btn btn-primary" onClick={goRecovery}>
              Pulihkan akun
            </button>
          </div>
        )}
        {error && <p className="error-box">{error}</p>}
      </Stage>

      <Rows title="Yang diperiksa server sebelum sesi terbit">
        <Row mark="check" name="DID terdaftar dan aktif" note="dokumen dibaca dari registry lewat eth_call" value="resolusi" />
        <Row mark="check" name="Signature cocok dengan auth key aktif" note="alamat penanda tangan dipulihkan dari tanda tangan" value="ecrecover" />
        <Row mark="check" name="Nonce belum pernah dipakai" note="dihapus begitu dipakai, kedaluwarsa sendiri" value="120 detik" />
        <Row mark="check" name="Domain cocok" note="nama aplikasi, chainId, dan alamat registry ada di pesan yang ditandatangani" value="EIP-712" />
        <Row mark="check" name="Sesi ikut mati saat kunci berganti" note="setiap cek sesi membaca ulang dokumen" value="rotasi" />
      </Rows>
    </div>
  );
}
