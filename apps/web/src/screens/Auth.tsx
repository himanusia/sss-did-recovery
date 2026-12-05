import { useState } from 'react';
import { Wallet, getBytes } from 'ethers';
import { api, ApiError, type Challenge, type Session } from '../api';
import type { Store } from '../identity';
import { Box, CheckMark, Empty, Flash, Hash, PageHead, Pill, Props, short } from '../components';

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
      <Empty title="Belum ada identitas">
        Terbitkan identitas dulu di tab Identitas. Login memakai DID dan tanda tangan kunci autentikasi, bukan password.
      </Empty>
    );
  }

  const lost = !identity.authPrivateKey;
  const CHECKS = [
    ['DID terdaftar dan aktif', 'dokumen dibaca dari registry lewat eth_call'],
    ['Signature cocok dengan auth key aktif', 'ecrecover atas typed data EIP-712'],
    ['Nonce belum pernah dipakai', 'sekali pakai, kedaluwarsa 120 detik'],
    ['Domain cocok', 'id aplikasi, chainId, dan alamat registry ada di pesan'],
    ['Sesi ikut mati saat kunci dirotasi', 'setiap cek sesi membaca ulang dokumen'],
  ];

  return (
    <>
      <PageHead
        title="Autentikasi lintas platform"
        description="Satu DID dipakai di dua aplikasi. Tiap challenge terikat ke id aplikasi, chain, dan alamat registry, jadi tanda tangan untuk satu aplikasi ditolak di aplikasi lain."
      />
      {lost && (
        <Flash
          tone="warn"
          actions={
            <button className="btn btn-sm" onClick={goRecovery}>
              Pulihkan akun
            </button>
          }
        >
          <strong>Kunci autentikasi tidak ada di perangkat ini.</strong> Login tidak mungkin sampai pemulihan selesai.
        </Flash>
      )}
      {error && <Flash tone="danger">{error}</Flash>}

      <div className="grid-2">
        {Object.entries(apps).map(([appId, appName]) => {
          const result = sessions[appId];
          return (
            <Box
              key={appId}
              className={`app app-${appId}`}
              title={
                <>
                  <span className="app-logo" aria-hidden="true">
                    {appName.split(' ').map((word) => word[0]).join('')}
                  </span>
                  {appName}
                </>
              }
              meta={<code translate="no">app={appId}</code>}
              actions={result ? <Pill tone="ok">sesi aktif</Pill> : <Pill>belum login</Pill>}
              flush
              footer={
                result ? (
                  <div className="actions">
                    <button className="btn btn-sm" onClick={() => check(appId)} disabled={busy === appId}>
                      {busy === appId ? 'Memeriksa…' : 'Cek sesi aktif'}
                    </button>
                    <button className="btn btn-sm" onClick={() => login(appId)} disabled={busy === appId}>
                      Login ulang
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => logout(appId)} disabled={busy === appId}>
                      Keluar
                    </button>
                  </div>
                ) : (
                  <div className="actions">
                    <button className="btn btn-primary btn-sm" onClick={() => login(appId)} disabled={lost || busy === appId}>
                      {busy === appId ? 'Menandatangani…' : `Masuk ke ${appName}`}
                    </button>
                    <span className="fg-muted">challenge EIP-712 sekali pakai</span>
                  </div>
                )
              }
            >
              {result ? (
                <Props
                  rows={[
                    ['waktu login', <span className="tnum">{result.latencyMs} ms</span>],
                    ['auth key', <Hash value={result.session.authKey} head={10} tail={6} />],
                    ['token sesi', <code>{short(result.session.token, 10, 6)}</code>],
                    [
                      'berakhir',
                      `${new Date(result.session.expiresAt).toLocaleTimeString('id-ID')} (${Math.max(0, Math.round((result.session.expiresAt - Date.now()) / 60000))} mnt)`,
                    ],
                    ['nonce', <code>{short(result.challenge.typedData.message.nonce, 10, 6)}</code>],
                    ['signature', <code>{short(result.signature, 10, 6)}</code>],
                    ['sesi dicek', result.checkedAt ? new Date(result.checkedAt).toLocaleTimeString('id-ID') : 'belum'],
                  ]}
                />
              ) : (
                <p className="box-empty">
                  Server menerbitkan nonce, perangkat menandatangani dengan kunci autentikasi, server memverifikasi terhadap DID
                  on-chain. Tidak ada transaksi.
                </p>
              )}
            </Box>
          );
        })}
      </div>

      <Box title="Yang diperiksa server sebelum sesi terbit" flush>
        <ul className="list">
          {CHECKS.map(([name, note]) => (
            <li key={name}>
              <span className="ok-mark">
                <CheckMark size={14} />
              </span>
              <strong>{name}</strong>
              <span>{note}</span>
            </li>
          ))}
        </ul>
      </Box>
    </>
  );
}
