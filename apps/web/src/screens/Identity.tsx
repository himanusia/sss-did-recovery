import { useEffect, useState } from 'react';
import type { Store } from '../identity';
import { createIdentity, rotateAuthKey, type CreateStep } from '../identity';
import { api } from '../api';
import { Box, Flash, Hash, PageHead, Pill, Props, ShamirPlot, StepList, plotCaption, short } from '../components';

const STEPS = [
  { id: 'auth-key', label: 'Buat kunci autentikasi', detail: 'secp256k1, di browser ini' },
  { id: 'shares', label: 'Bagi recovery secret', detail: 'Shamir k-of-n, secret dibuang' },
  { id: 'commitment', label: 'Komit root share', detail: 'Merkle root, bukan nilai share' },
  { id: 'signature', label: 'Tanda tangani registrasi', detail: 'EIP-191 atas digest kontrak' },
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
  const [held, setHeld] = useState<number[]>([2, 4]);
  const [running, setRunning] = useState(false);
  const [currentStep, setCurrentStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmLost, setConfirmLost] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [distributed, setDistributed] = useState<number | null>(null);
  const [rotating, setRotating] = useState(false);

  const identity = store.identity;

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
      const record = await createIdentity(threshold, shareCount, (step: CreateStep) => setCurrentStep(step));
      setCurrentStep(null);
      onStore({ identity: record, pending: null });
      toast('Identitas terbit, share tersegel ke guardian', 'ok');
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
      const next = await rotateAuthKey(identity);
      onStore({ ...store, identity: next });
      toast('Auth key dirotasi. Sesi dari kunci lama ikut dicabut.', 'ok');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRotating(false);
    }
  }

  function markLost() {
    if (!identity) return;
    onStore({ ...store, identity: { ...identity, authPrivateKey: null } });
    setConfirmLost(false);
    toast('Perangkat ditandai hilang. Login nonaktif sampai pemulihan selesai.', 'warn');
  }

  function reset() {
    localStorage.removeItem('sss-did-demo-v2');
    onStore({ identity: null, pending: null });
    setConfirmReset(false);
    toast('State demo dihapus dari perangkat ini', 'ok');
  }

  function toggle(x: number) {
    setHeld((current) => (current.includes(x) ? current.filter((item) => item !== x) : [...current, x]));
  }

  if (!identity) {
    const shown = held.filter((x) => x <= shareCount);
    return (
      <>
        <PageHead
          title="Terbitkan identitas"
          description="Satu DID untuk semua aplikasi. Kunci login dibuat di browser ini; recovery secret dipecah dengan Shamir dan disegel ke guardian."
        />
        <div className="layout">
          <div className="col">
            <Box title="Parameter">
              <div className="form-row">
                <label className="field">
                  <span>Ambang pemulihan (k)</span>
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
                        {value} share
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Jumlah guardian (n)</span>
                  <select name="shareCount" value={shareCount} disabled={running} onChange={(event) => setShareCount(Number(event.target.value))}>
                    {[3, 4, 5].map((value) => (
                      <option key={value} value={value} disabled={value < threshold}>
                        {value} guardian
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="note">
                Setiap share disegel ke kunci publik satu guardian dengan urutan acak. Perangkat ini tidak menyimpan share
                setelah distribusi, dan kunci privat tidak pernah dikirim ke server.
              </p>
              <div className="actions">
                <button className="btn btn-primary" onClick={handleCreate} disabled={running}>
                  {running ? 'Menerbitkan…' : `Buat identitas ${threshold}-of-${shareCount}`}
                </button>
              </div>
              {error && <p className="error-text">{error}</p>}
            </Box>

            <Box title="Simulasi ambang" meta={`${threshold}-of-${shareCount}`}>
              <ShamirPlot n={shareCount} k={threshold} held={shown} onToggle={running ? undefined : toggle} />
              <p className="note">{plotCaption(threshold, shown.length)} Klik titik untuk mengumpulkan atau melepas share.</p>
            </Box>
          </div>

          <aside className="side">
            <Box title="Alur penerbitan">
              <StepList steps={STEPS} current={currentStep} errorAt={error ? currentStep : null} />
            </Box>
            <Box title="Yang dipisah" flush>
              <ul className="list">
                <li>
                  <strong>Kunci autentikasi</strong>
                  <span>Menandatangani login; boleh hilang tanpa menghilangkan identitas.</span>
                </li>
                <li>
                  <strong>Recovery secret</strong>
                  <span>f(0) di kurva; dibuang setelah dipecah.</span>
                </li>
                <li>
                  <strong>Commitment</strong>
                  <span>Hanya Merkle root share yang disimpan on-chain.</span>
                </li>
              </ul>
            </Box>
          </aside>
        </div>
      </>
    );
  }

  const lost = !identity.authPrivateKey;
  const count = distributed ?? identity.shareCount;
  const guardianIds = Array.from({ length: identity.shareCount }, (_, index) => `g${index + 1}`);

  return (
    <>
      <PageHead
        title="Identitas"
        description={<code translate="no">{identity.did}</code>}
        actions={
          lost ? (
            <button className="btn btn-primary" onClick={goRecovery}>
              Buka pemulihan
            </button>
          ) : (
            <button className="btn" onClick={rotate} disabled={rotating}>
              {rotating ? 'Merotasi…' : 'Rotasi auth key'}
            </button>
          )
        }
      />

      {lost && (
        <Flash tone="warn">
          <strong>Perangkat ini kehilangan kunci autentikasi.</strong> Login nonaktif di semua aplikasi sampai{' '}
          {identity.threshold} dari {identity.shareCount} guardian menyetujui pemulihan.
        </Flash>
      )}
      {error && <Flash tone="danger">{error}</Flash>}

      <div className="layout">
        <div className="col">
          <Box title="Dokumen DID" meta="dibaca ulang dari registry" actions={<Pill tone={lost ? 'danger' : 'ok'}>aktif · v{identity.version}</Pill>} flush>
            <Props
              rows={[
                ['authKey', <Hash value={identity.authAddress} head={12} tail={8} />],
                ['recoveryKey', <Hash value={identity.recoveryAddress} head={12} tail={8} />],
                ['shareRoot', <Hash value={identity.shareRoot} head={12} tail={8} />],
                ['threshold', <code>{identity.threshold}-of-{identity.shareCount}</code>],
                ['version', <code>{identity.version}</code>],
                ['didHash', <Hash value={identity.didHash} head={12} tail={8} />],
                ['registrasi', <Hash value={identity.registerTx} head={12} tail={8} />],
                ['dibuat', new Date(identity.createdAt).toLocaleString('id-ID')],
              ]}
            />
          </Box>

          <Box title="Distribusi share" meta={`${count} envelope tersegel · 0 di perangkat`} flush>
            <table className="table">
              <thead>
                <tr>
                  <th>Guardian</th>
                  <th>Envelope</th>
                  <th>Nomor share</th>
                  <th>Disimpan</th>
                </tr>
              </thead>
              <tbody>
                {guardianIds.map((id) => (
                  <tr key={id}>
                    <td>Guardian {id.slice(1)}</td>
                    <td>
                      <Pill tone={distributed ? 'ok' : 'neutral'}>{distributed ? 'tersegel' : 'menunggu'}</Pill>
                    </td>
                    <td className="fg-muted">acak, tidak diketahui server</td>
                    <td className="fg-muted">ciphertext X25519 + ChaCha20-Poly1305</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Box>

          <Box title="Kurva share" meta={`${identity.threshold}-of-${identity.shareCount}`}>
            <ShamirPlot n={identity.shareCount} k={identity.threshold} held={[]} sealed />
            <p className="note">Kotak = share tersegel. Titiknya ada di kurva, tapi tidak ada pihak yang bisa membaca nilainya.</p>
          </Box>
        </div>

        <aside className="side">
          <Box title="Pemegang material" flush>
            <ul className="list">
              <li>
                <span className={`dot ${lost ? 'dot-off' : 'dot-on'}`} />
                <strong>Kunci autentikasi</strong>
                <span>{lost ? 'hilang bersama perangkat' : 'di browser ini'}</span>
              </li>
              <li>
                <span className="dot dot-on" />
                <strong>Recovery secret</strong>
                <span>tidak disimpan di mana pun</span>
              </li>
              <li>
                <span className={`dot ${distributed ? 'dot-on' : 'dot-off'}`} />
                <strong>{count} share tersegel</strong>
                <span>satu per guardian, pemetaan acak</span>
              </li>
              <li>
                <span className="dot dot-on" />
                <strong>Relayer</strong>
                <span>bayar gas, tidak memegang kunci</span>
              </li>
            </ul>
          </Box>

          <Box title="Zona berbahaya" className="box-danger" flush>
            <div className="danger-row">
              <div>
                <strong>Simulasikan perangkat hilang</strong>
                <span>Hapus kunci autentikasi dari browser ini.</span>
              </div>
              {!lost &&
                (confirmLost ? (
                  <span className="confirm">
                    <button className="btn btn-danger-solid btn-sm" onClick={markLost}>
                      Ya, hilang
                    </button>
                    <button className="btn btn-sm" onClick={() => setConfirmLost(false)}>
                      Batal
                    </button>
                  </span>
                ) : (
                  <button className="btn btn-danger btn-sm" onClick={() => setConfirmLost(true)}>
                    Simulasikan perangkat hilang
                  </button>
                ))}
            </div>
            <div className="danger-row">
              <div>
                <strong>Reset demo</strong>
                <span>Hapus identitas demo dari browser ini.</span>
              </div>
              {confirmReset ? (
                <span className="confirm">
                  <button className="btn btn-danger-solid btn-sm" onClick={reset}>
                    Hapus
                  </button>
                  <button className="btn btn-sm" onClick={() => setConfirmReset(false)}>
                    Batal
                  </button>
                </span>
              ) : (
                <button className="btn btn-danger btn-sm" onClick={() => setConfirmReset(true)}>
                  Reset demo
                </button>
              )}
            </div>
          </Box>
        </aside>
      </div>
    </>
  );
}
