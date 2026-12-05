import { useEffect, useState } from 'react';
import type { Store } from '../identity';
import { createIdentity, rotateAuthKey, type CreateStep } from '../identity';
import { api } from '../api';
import { Hash, Row, Rows, ShamirPlot, Stage, StepList, plotCaption, short } from '../components';

const STEPS = [
  { id: 'auth-key', label: 'Buat kunci autentikasi', detail: 'secp256k1, di browser ini' },
  { id: 'shares', label: 'Bagi recovery secret', detail: 'Shamir k-of-n, secret dibuang' },
  { id: 'commitment', label: 'Komit root share', detail: 'Merkle root, bukan nilai share' },
  { id: 'signature', label: 'Tanda tangani registrasi', detail: 'EIP-191 atas digest kontrak' },
  { id: 'relay', label: 'Kirim ke registry', detail: 'relayer bayar gas' },
  { id: 'distribute', label: 'Sebar share tersegel', detail: 'satu per guardian, urutan acak' },
];

const WORDS = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima'];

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
      <div className="screen">
        <Stage
          title={`Satu identitas, ${WORDS[shareCount]} penjaga.`}
          lead="Kunci login dibuat di browser ini. Recovery secret dipecah dengan Shamir dan disegel ke guardian, jadi tidak ada satu pihak pun yang memegangnya utuh."
          work={
            <ShamirPlot
              n={shareCount}
              k={threshold}
              held={shown}
              onToggle={running ? undefined : toggle}
              caption={<>{plotCaption(threshold, shown.length)} Klik titik untuk mengumpulkan atau melepas share.</>}
            />
          }
        >
          <p className="sentence">
            Pulihkan dengan{' '}
            <select
              aria-label="Ambang pemulihan (k)"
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
                  {value}
                </option>
              ))}
            </select>{' '}
            dari{' '}
            <select
              aria-label="Total share (n)"
              value={shareCount}
              disabled={running}
              onChange={(event) => setShareCount(Number(event.target.value))}
            >
              {[3, 4, 5].map((value) => (
                <option key={value} value={value} disabled={value < threshold}>
                  {value}
                </option>
              ))}
            </select>{' '}
            guardian.
          </p>
          <div className="actions">
            <button className="btn btn-primary" onClick={handleCreate} disabled={running}>
              {running ? 'Menerbitkan…' : `Buat identitas ${threshold}-of-${shareCount}`}
            </button>
            <span className="hint">Kunci privat tidak pernah dikirim ke server.</span>
          </div>
          {error && <p className="error-box">{error}</p>}
          {(running || error) && <StepList steps={STEPS} current={currentStep} errorAt={error ? currentStep : null} />}
        </Stage>

        <Rows title="Tiga hal yang sengaja dipisah">
          <Row mark="accent" name="Kunci autentikasi" note="Menandatangani challenge login. Boleh hilang tanpa ikut menghilangkan identitas." value="di perangkat" />
          <Row mark="accent" name="Recovery secret" note="Rahasia terpisah, f(0) di kurva. Dibuang setelah dipecah." value="tidak disimpan" />
          <Row mark="accent" name="Commitment share" note="Registry hanya menyimpan Merkle root, bukan share atau secret." value="on-chain" />
        </Rows>
      </div>
    );
  }

  const lost = !identity.authPrivateKey;
  const count = distributed ?? identity.shareCount;

  return (
    <div className="screen">
      <Stage
        tone={lost ? 'danger' : undefined}
        title={lost ? 'Perangkat ini kehilangan kuncinya.' : `Identitas aktif, versi ${identity.version}.`}
        lead={
          lost
            ? `Login nonaktif di semua aplikasi. Kumpulkan ${identity.threshold} dari ${identity.shareCount} guardian untuk memulihkan akun.`
            : 'Dokumen di kanan dibaca ulang dari registry on-chain. Kunci autentikasi ada di browser ini; recovery secret tidak ada di mana pun.'
        }
        work={
          <div className="doc" data-ui>
            <div className="doc-head">
              <span className="doc-did">{short(identity.did, 18, 8)}</span>
              <span className={`doc-status ${lost ? 'doc-status-off' : ''}`}>aktif · v{identity.version}</span>
            </div>
            <dl>
              <dt>authKey</dt>
              <dd><Hash value={identity.authAddress} head={12} tail={6} /></dd>
              <dt>recoveryKey</dt>
              <dd><Hash value={identity.recoveryAddress} head={12} tail={6} /></dd>
              <dt>shareRoot</dt>
              <dd><Hash value={identity.shareRoot} head={12} tail={6} /></dd>
              <dt>threshold</dt>
              <dd>{identity.threshold}-of-{identity.shareCount}</dd>
              <dt>registrasi</dt>
              <dd><Hash value={identity.registerTx} head={12} tail={6} /></dd>
              <dt>dibuat</dt>
              <dd>{new Date(identity.createdAt).toLocaleString('id-ID')}</dd>
            </dl>
          </div>
        }
      >
        {error && <p className="error-box">{error}</p>}
        <div className="actions">
          {lost && (
            <button className="btn btn-primary" onClick={goRecovery}>
              Buka pemulihan
            </button>
          )}
          {!lost && (
            <button className="btn btn-primary" onClick={rotate} disabled={rotating}>
              {rotating ? 'Merotasi…' : 'Rotasi auth key'}
            </button>
          )}
          {!lost &&
            (confirmLost ? (
              <span className="confirm">
                Tandai perangkat hilang?
                <button className="btn btn-danger" onClick={markLost}>
                  Ya, hilang
                </button>
                <button className="btn" onClick={() => setConfirmLost(false)}>
                  Batal
                </button>
              </span>
            ) : (
              <button className="btn" onClick={() => setConfirmLost(true)}>
                Simulasikan perangkat hilang
              </button>
            ))}
        </div>
      </Stage>

      <Stage
        level={2}
        title={`${count} share tersegel, 0 di perangkat.`}
        lead={`Setiap share disegel ke kunci publik satu guardian dengan pemetaan acak, jadi jaringan tidak tahu kotak mana dipegang siapa. Share hanya keluar lewat tiket yang disetujui ${identity.threshold} guardian.`}
        work={
          <ShamirPlot
            n={identity.shareCount}
            k={identity.threshold}
            held={[]}
            sealed
            caption="Kotak = share tersegel. Titiknya ada di kurva, tapi tidak ada pihak yang bisa membaca nilainya."
          />
        }
      />

      <Rows title="Siapa memegang apa">
        <Row mark={lost ? 'off' : 'ok'} name="Kunci autentikasi" note="secp256k1, menandatangani login" value={lost ? 'hilang' : 'browser ini'} />
        <Row mark="ok" name="Recovery secret" note="dibuang setelah dipecah, hanya ada lagi saat direkonstruksi" value="tidak di mana pun" />
        <Row mark={distributed ? 'ok' : 'off'} name="Share" note="X25519 + HKDF-SHA256 + ChaCha20-Poly1305" value={`${count} guardian`} />
        <Row mark="ok" name="Relayer" note="mengirim transaksi dan membayar gas, tanpa memegang kunci" value="server" />
        <Row mark="none" name="Data on-chain per identitas" note="dua alamat, satu root, ambang, versi" value="~96 byte" />
        <Row mark="none" name="DID hash" value={short(identity.didHash, 10, 6)} />
      </Rows>

      <div className="actions actions-quiet">
        {confirmReset ? (
          <span className="confirm">
            Hapus identitas demo dari browser ini?
            <button className="btn btn-danger" onClick={reset}>
              Hapus
            </button>
            <button className="btn" onClick={() => setConfirmReset(false)}>
              Batal
            </button>
          </span>
        ) : (
          <button className="btn" onClick={() => setConfirmReset(true)}>
            Reset demo
          </button>
        )}
      </div>
    </div>
  );
}
