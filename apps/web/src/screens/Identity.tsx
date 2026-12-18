import { useEffect, useState } from 'react';
import type { Store } from '../identity';
import { createIdentity, hasAuthKey, rotateAuthKey, submitPendingDeposit } from '../identity';
import { api } from '../api';
import { Copies, Flash, Hash, PageHead, Pill, Props, Sheet, StepList } from '../components';
import { connectMetaMask, type AuthMethod } from '../wallet';

const STEPS = [
  { id: 'auth-key', label: 'Siapkan kunci autentikasi', detail: 'MetaMask atau kunci demo' },
  { id: 'shares', label: 'Bagi recovery secret', detail: 'Shamir k-of-n, secret dibuang' },
  { id: 'commitment', label: 'Komit root share', detail: 'Merkle root, bukan nilai share' },
  { id: 'signature', label: 'Tanda tangani registrasi dan distribusi', detail: 'EIP-191, dua persetujuan di MetaMask' },
  { id: 'relay', label: 'Kirim ke registry', detail: 'relayer bayar gas' },
  { id: 'distribute', label: 'Sebar share tersegel', detail: 'satu per guardian, urutan acak' },
];


export function IdentityScreen({
  store,
  onStore,
  toast,
  goRecovery,
}: {
  store: Store;
  onStore: (next: Store) => void;
  toast: (message: string, tone?: 'ok' | 'warn' | 'danger') => void;
  goRecovery: () => void;
}) {
  const [threshold, setThreshold] = useState(3);
  const [shareCount, setShareCount] = useState(5);
  const [running, setRunning] = useState(false);
  const [currentStep, setCurrentStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmLost, setConfirmLost] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [distributed, setDistributed] = useState<number | null>(null);
  const [rotating, setRotating] = useState(false);
  const [authMethod, setAuthMethod] = useState<AuthMethod>('browser');
  const [rotationTarget, setRotationTarget] = useState<string | null>(null);
  const [depositing, setDepositing] = useState(false);

  const identity = store.identity;

  useEffect(() => {
    setRotationTarget(null);
  }, [identity?.authAddress]);

  useEffect(() => {
    if (!identity) return;
    let cancelled = false;
    api
      .shareStatus(identity.did)
      .then((status) => {
        if (!cancelled) setDistributed(status.count);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [identity?.did, identity?.version]);

  async function handleCreate() {
    setRunning(true);
    setError(null);
    setCurrentStep('auth-key');
    try {
      const record = await createIdentity(threshold, shareCount, setCurrentStep, authMethod);
      setCurrentStep(null);
      onStore({ identity: record, pending: null });
      if (record.pendingDeposit) {
        toast('Identitas terbit. Pengiriman lembar perlu dicoba lagi.', 'warn');
      } else {
        toast('Identitas terbit, share tersegel ke guardian', 'ok');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      toast('Registrasi gagal', 'danger');
    } finally {
      setRunning(false);
    }
  }

  async function rotate() {
    if (!identity) return;
    setRotating(true);
    setError(null);
    try {
      const next = await rotateAuthKey(identity, rotationTarget ?? undefined);
      onStore({ ...store, identity: next });
      toast('Auth key dirotasi. Sesi dari kunci lama ikut dicabut.', 'ok');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRotating(false);
    }
  }

  async function chooseRotationTarget() {
    if (!identity) return;
    setRotating(true);
    setError(null);
    try {
      const { address } = await connectMetaMask((await api.health()).chainId);
      if (address.toLowerCase() === identity.authAddress.toLowerCase()) {
        throw new Error('Pilih akun MetaMask yang berbeda dari auth key saat ini.');
      }
      setRotationTarget(address);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRotating(false);
    }
  }

  async function retryDeposit() {
    if (!identity?.pendingDeposit) return;
    setDepositing(true);
    setError(null);
    try {
      const next = await submitPendingDeposit(identity);
      onStore({ ...store, identity: next });
      setDistributed(next.shareCount);
      toast('Lembar tersegel dikirim ke guardian.', 'ok');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDepositing(false);
    }
  }

  function markLost() {
    if (!identity) return;
    onStore({ ...store, identity: { ...identity, authPrivateKey: null, authLost: true } });
    setConfirmLost(false);
    toast('Perangkat ditandai hilang. Login nonaktif sampai pemulihan selesai.', 'warn');
  }

  function reset() {
    localStorage.removeItem('sss-did-demo-v2');
    onStore({ identity: null, pending: null });
    setConfirmReset(false);
    toast('State demo dihapus dari perangkat ini', 'ok');
  }


  if (!identity) {
    return (
      <>
        <PageHead title="Buat identitas" description="Satu DID untuk semua aplikasi. Gunakan MetaMask atau kunci demo di browser." />
        <div className="layout">
          <div className="col">
            <Sheet title="Lembar pemulihan">
              <div className="form-row">
                <label className="field">
                  <span>Lembar yang cukup untuk pulih</span>
                  <select
                    name="threshold"
                    value={threshold}
                    disabled={running}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setThreshold(next);
                      if (next > shareCount) setShareCount(next);
                    }}
                  >
                    {[2, 3, 4].map((value) => (
                      <option key={value} value={value}>
                        {value} lembar
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Jumlah guardian</span>
                  <select name="shareCount" value={shareCount} disabled={running} onChange={(event) => setShareCount(Number(event.target.value))}>
                    {[3, 4, 5].map((value) => (
                      <option key={value} value={value} disabled={value < threshold}>
                        {value} guardian
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Penanda tangan autentikasi</span>
                  <select value={authMethod} disabled={running} onChange={(event) => setAuthMethod(event.target.value as AuthMethod)}>
                    <option value="browser">Kunci demo di browser</option>
                    <option value="metamask">MetaMask</option>
                  </select>
                </label>
              </div>
              <Copies n={shareCount} state={() => 'blank'} />
              <p className="note">
                Recovery secret dipecah jadi {shareCount} lembar dan disegel per guardian secara acak. {threshold} lembar mana pun
                cukup untuk memulihkan akun.
              </p>
              <div className="actions">
                <button className="btn btn-primary" onClick={handleCreate} disabled={running}>
                  {running ? 'Menerbitkan…' : `Buat identitas ${threshold}-of-${shareCount}`}
                </button>
              </div>
              {error && <p className="error-text">{error}</p>}
            </Sheet>
          </div>
          <aside className="side">
            <Sheet title="Yang terjadi di browser">
              <StepList steps={STEPS} current={currentStep} errorAt={error ? currentStep : null} />
            </Sheet>
          </aside>
        </div>
      </>
    );
  }

  const lost = !hasAuthKey(identity);
  const count = identity.pendingDeposit ? 0 : distributed ?? identity.shareCount;

  return (
    <>
      <PageHead
        title={lost ? 'Kunci hilang dari perangkat ini' : 'Identitas aktif'}
        description={<code translate="no">{identity.did}</code>}
        actions={
          lost ? (
            <button className="btn btn-primary" onClick={goRecovery}>
              Buka pemulihan
            </button>
          ) : identity.authMethod === 'metamask' && !rotationTarget ? (
            <button className="btn btn-primary" onClick={chooseRotationTarget} disabled={rotating || depositing || Boolean(identity.pendingDeposit)}>
              Pilih akun MetaMask baru
            </button>
          ) : (
            <button className="btn btn-primary" onClick={rotate} disabled={rotating || depositing || Boolean(identity.pendingDeposit)}>
              {rotating ? 'Merotasi…' : 'Rotasi auth key'}
            </button>
          )
        }
      />
      {lost && (
        <Flash tone="warn">
          Login nonaktif di semua aplikasi sampai {identity.threshold} dari {identity.shareCount} lembar kembali lewat pemulihan.
        </Flash>
      )}
      {error && <Flash tone="danger">{error}</Flash>}
      {rotationTarget && !lost && (
        <Flash tone="warn" actions={<button className="btn" onClick={() => setRotationTarget(null)} disabled={rotating}>Batal</button>}>
          Tujuan rotasi <Hash value={rotationTarget} head={12} tail={8} />. Pilih kembali akun lama di MetaMask sebelum menekan Rotasi auth key.
        </Flash>
      )}
      {identity.pendingDeposit && (
        <Flash
          tone="warn"
          actions={<button className="btn" onClick={retryDeposit} disabled={depositing}>Kirim ulang lembar</button>}
        >
          Perubahan kunci sudah tercatat di registry. Kirim lembar tersegel agar pemulihan berikutnya tersedia.
        </Flash>
      )}

      <Sheet title="Lembar pemulihan" aside={<span className="muted">{count} tersegel · 0 di perangkat</span>}>
        <Copies n={identity.shareCount} state={() => (count ? 'sealed' : 'waiting')} />
        <p className="note">
          Pemetaan lembar ke guardian diacak. {identity.threshold} lembar mana pun cukup untuk memulihkan akun.
        </p>
      </Sheet>

      <div className="layout">
        <div className="col">
          <Sheet title="Dokumen DID" aside={<Pill tone={lost ? 'danger' : 'ok'}>aktif · v{identity.version}</Pill>}>
            <Props
              rows={[
                ['Auth key', <Hash value={identity.authAddress} head={12} tail={8} />],
                ['Recovery key', <Hash value={identity.recoveryAddress} head={12} tail={8} />],
                ['Share root', <Hash value={identity.shareRoot} head={12} tail={8} />],
                ['Ambang', `${identity.threshold} dari ${identity.shareCount} lembar`],
                ['Transaksi registrasi', <Hash value={identity.registerTx} head={12} tail={8} />],
                ['Dibuat', new Date(identity.createdAt).toLocaleString('id-ID')],
              ]}
            />
          </Sheet>
        </div>
        <aside className="side">
          <Sheet title="Perangkat ini">
            <p className={lost ? 'device device-off' : 'device device-on'}>
              {lost
                ? 'Kunci autentikasi tidak tersedia di perangkat ini.'
                : identity.authMethod === 'metamask'
                  ? 'Kunci autentikasi dikelola oleh MetaMask.'
                  : 'Kunci autentikasi tersimpan di browser ini.'}
            </p>
            <div className="stack-actions">
              {!lost &&
                (confirmLost ? (
                  <div className="confirm">
                    <span>{identity.authMethod === 'metamask' ? 'Simulasikan akun MetaMask tidak dapat diakses?' : 'Hapus kunci dari browser ini?'}</span>
                    <div className="actions">
                      <button className="btn btn-danger" onClick={markLost}>
                        Ya, hilang
                      </button>
                      <button className="btn" onClick={() => setConfirmLost(false)}>
                        Batal
                      </button>
                    </div>
                  </div>
                ) : (
                  <button className="btn" onClick={() => setConfirmLost(true)}>
                    Simulasikan perangkat hilang
                  </button>
                ))}
              {confirmReset ? (
                <div className="confirm">
                  <span>Hapus identitas demo?</span>
                  <div className="actions">
                    <button className="btn btn-danger" onClick={reset}>
                      Hapus
                    </button>
                    <button className="btn" onClick={() => setConfirmReset(false)}>
                      Batal
                    </button>
                  </div>
                </div>
              ) : (
                <button className="btn btn-quiet" onClick={() => setConfirmReset(true)}>
                  Reset demo
                </button>
              )}
            </div>
          </Sheet>
        </aside>
      </div>
    </>
  );
}
