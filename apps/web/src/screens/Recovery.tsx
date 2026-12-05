import { useEffect, useState } from 'react';
import type { DIDDocument, RecoveryRequest, TicketStatus } from '../api';
import { api, ApiError } from '../api';
import type { Store } from '../identity';
import {
  beginRecovery,
  cancelForeignWithRecoveryKey,
  cancelRecovery,
  cancelWithAuthKey,
  claimForeignRequest,
  completeRecovery,
  ensureTicket,
  type RecoveryOutcome,
  type RecoveryStep,
} from '../identity';
import { Countdown, Empty, Hash, Row, Rows, ShamirPlot, Stage, StepList, plotCaption } from '../components';

const STEPS = [
  { id: 'request', label: 'Ambil share yang disetujui', detail: 'k guardian acak dari yang menyetujui tiket' },
  { id: 'verify', label: 'Verifikasi share', detail: 'buka envelope, cek bukti Merkle on-chain' },
  { id: 'reconstruct', label: 'Rekonstruksi secret', detail: 'interpolasi Lagrange di browser' },
  { id: 'signature', label: 'Tanda tangan rotasi', detail: 'recovery key menandatangani kunci baru' },
  { id: 'relay', label: 'Eksekusi on-chain', detail: 'auth key lama dicabut, versi naik' },
  { id: 'distribute', label: 'Sebar set share baru', detail: 'set lama mati bersama kunci lama' },
];

export function RecoveryScreen({
  store,
  onStore,
  toast,
  goAuth,
}: {
  store: Store;
  onStore: (next: Store) => void;
  toast: (message: string, tone?: 'ok' | 'warn' | 'danger') => void;
  goAuth: () => void;
}) {
  const identity = store.identity;
  const pending = store.pending;

  const [threshold, setThreshold] = useState(identity ? Math.min(identity.threshold, 3) : 3);
  const [shareCount, setShareCount] = useState(identity ? identity.shareCount : 5);
  const [document, setDocument] = useState<DIDDocument | null>(null);
  const [delaySeconds, setDelaySeconds] = useState<number | null>(null);
  const [busy, setBusy] = useState<'start' | 'execute' | 'cancel' | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RecoveryOutcome | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [ticket, setTicket] = useState<TicketStatus | null>(null);
  const [onChain, setOnChain] = useState<RecoveryRequest | null>(null);
  const [foreignTicket, setForeignTicket] = useState<TicketStatus | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [stale, setStale] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Keep the on-chain view fresh: a request someone else opens must show up
  // without a reload (every tab is mounted once, so a one-shot read goes stale).
  useEffect(() => {
    if (!identity) return;
    let cancelled = false;
    const did = identity.did;
    function load() {
      api
        .getDid(did)
        .then((response) => {
          if (cancelled) return;
          setDocument(response.document);
          setDelaySeconds(response.recoveryDelay);
          setOnChain(response.recovery);
        })
        .catch(() => undefined);
    }
    load();
    const timer = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [identity?.did, identity?.version, pending?.requestId, refresh]);

  // Approval progress for a ticket on someone else's request.
  const foreignClaim = store.foreign ?? null;
  useEffect(() => {
    if (!foreignClaim?.ticketId) {
      setForeignTicket(null);
      return;
    }
    let alive = true;
    const ticketId = foreignClaim.ticketId;
    async function load() {
      try {
        const next = await api.ticketStatus(ticketId);
        if (alive) setForeignTicket(next);
      } catch {
        if (alive) setForeignTicket(null);
      }
    }
    load();
    const timer = window.setInterval(load, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [foreignClaim?.ticketId]);

  // Poll the ticket while guardians approve it. A 410 means the request behind
  // it was cancelled or expired, so the device has to start over.
  useEffect(() => {
    if (!pending?.ticketId) {
      setTicket(null);
      setStale(false);
      return;
    }
    let alive = true;
    const ticketId = pending.ticketId;
    async function load() {
      try {
        const next = await api.ticketStatus(ticketId);
        if (alive) {
          setTicket(next);
          setStale(false);
        }
      } catch (cause) {
        if (alive && cause instanceof ApiError && (cause.status === 410 || cause.status === 404)) setStale(true);
      }
    }
    load();
    const timer = window.setInterval(load, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pending?.ticketId]);

  if (!identity) {
    return (
      <Empty title="Belum ada identitas.">
        Terbitkan identitas dulu. Pemulihan bekerja dengan merekonstruksi secret dari share yang tersebar.
      </Empty>
    );
  }

  const owner = identity;
  const ready = pending ? pending.executeAfter * 1000 <= Date.now() : false;
  const isPending = Boolean(pending);
  const approved = ticket?.ready ?? false;
  const nowSeconds = Date.now() / 1000;
  const foreign =
    onChain && !onChain.executed && !onChain.cancelled && nowSeconds <= onChain.expiresAt &&
    onChain.requestId !== pending?.requestId
      ? onChain
      : null;
  const claim = foreign && foreignClaim?.requestId === foreign.requestId ? foreignClaim : null;

  async function cancelForeignByAuth() {
    if (!foreign) return;
    setBusy('cancel');
    setError(null);
    try {
      await cancelWithAuthKey(owner, foreign.requestId);
      toast('Permintaan asing dibatalkan dengan auth key', 'ok');
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function claimForeign() {
    if (!foreign) return;
    setBusy('start');
    setError(null);
    try {
      onStore({ ...store, foreign: await claimForeignRequest(owner, foreign.requestId) });
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function cancelForeignByRecovery() {
    if (!claim) return;
    setBusy('cancel');
    setError(null);
    try {
      await cancelForeignWithRecoveryKey(owner, claim);
      onStore({ ...store, foreign: null });
      toast('Permintaan asing dibatalkan dengan recovery key. Sekarang mulai permintaan sendiri.', 'ok');
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function makeTicket() {
    if (!pending) return;
    setError(null);
    try {
      onStore({ ...store, pending: await ensureTicket(owner, pending) });
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    }
  }

  function startOver() {
    onStore({ ...store, pending: null });
    setStale(false);
    toast('Permintaan lama sudah tidak berlaku. Mulai permintaan baru.', 'warn');
  }

  async function start() {
    setBusy('start');
    setError(null);
    setResult(null);
    try {
      const next = await beginRecovery(owner, threshold, shareCount);
      onStore({ ...store, pending: next });
      toast('Permintaan terbuka. Bacakan kode tiket ke guardian.', 'ok');
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function execute() {
    if (!pending) return;
    setBusy('execute');
    setError(null);
    setStep('request');
    try {
      const outcome = await completeRecovery(owner, pending, (next: RecoveryStep) => setStep(next));
      setResult(outcome);
      onStore({ identity: outcome.identity, pending: null });
      setDocument(outcome.document);
      toast('Akun dipulihkan. Auth key lama sudah dicabut.', 'ok');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
      setStep(null);
    }
  }

  async function cancel() {
    if (!pending) return;
    setBusy('cancel');
    setError(null);
    try {
      await cancelRecovery(owner, pending);
      onStore({ ...store, pending: null });
      setConfirmCancel(false);
      const refreshed = await api.getDid(owner.did);
      setDocument(refreshed.document);
      toast('Permintaan dibatalkan oleh kunci lama', 'ok');
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  const indexOf = (id: string) => Number(id.replace(/\D/g, '')) || 0;

  if (result) {
    const k = result.identity.threshold;
    return (
      <div className="screen">
        <Stage
          tone="ok"
          title="Akun dipulihkan"
          lead={`Auth key dirotasi ke kunci baru dan dokumen naik ke versi ${result.document.version}. Kunci lama dan sesi yang dibukanya sudah ditolak di semua aplikasi.`}
          work={
            <ShamirPlot
              n={result.identity.shareCount}
              k={k}
              held={Array.from({ length: k }, (_, index) => index + 1)}
              caption="Kurva lama sudah dipakai sekali. Set share baru dibuat dari secret baru dan sudah disegel ke guardian."
            />
          }
        >
          <div className="actions">
            <button className="btn btn-primary" onClick={goAuth}>
              Lanjut ke autentikasi
            </button>
          </div>
        </Stage>
        <Rows title="Yang berubah di registry">
          <Row mark="ok" name="Auth key baru" value={<Hash value={result.document.authKey} />} />
          <Row mark="ok" name="Recovery key baru" value={<Hash value={result.document.recoveryKey} />} />
          <Row mark="ok" name="Share root baru" note={`${result.identity.shareCount} share tersegel, ambang ${k}-of-${result.identity.shareCount}`} value={<Hash value={result.document.shareRoot} />} />
          <Row mark="off" name="Set share lama" note="root lama tidak cocok lagi dengan dokumen" value="mati" />
          <Row mark="none" name="Transaksi" value={<Hash value={result.txHash} />} />
        </Rows>
      </div>
    );
  }

  const approvals = ticket?.approvals ?? [];

  return (
    <div className="screen">
      {foreign && (
        <section className="band band-danger">
          <div className="band-copy">
            <h2>Ada permintaan pemulihan yang bukan dari perangkat ini</h2>
            <p>
              Request #{foreign.requestId} meminta auth key {' '}
              <Hash value={foreign.newAuthKey} head={8} tail={4} /> dan kedaluwarsa{' '}
              {new Date(foreign.expiresAt * 1000).toLocaleString('id-ID')}. Selama terbuka, permintaan baru ditolak.
              Siapa pun bisa membukanya, tapi hanya recovery key yang bisa mengeksekusinya.
            </p>
            {owner.authPrivateKey ? (
              <div className="actions">
                <button className="btn btn-danger" onClick={cancelForeignByAuth} disabled={busy !== null}>
                  {busy === 'cancel' ? 'Membatalkan…' : 'Batalkan dengan auth key perangkat ini'}
                </button>
              </div>
            ) : claim ? (
              <div className="actions">
                <button
                  className="btn btn-danger"
                  onClick={cancelForeignByRecovery}
                  disabled={!foreignTicket?.ready || busy !== null}
                >
                  {busy === 'cancel' ? 'Membatalkan…' : 'Rekonstruksi recovery key & batalkan'}
                </button>
                <span className="hint">
                  Persetujuan {foreignTicket?.approvals.length ?? 0}/{owner.threshold}
                  {foreignTicket?.approvals.length ? ` · ${foreignTicket.approvals.join(', ')}` : ''}
                </span>
              </div>
            ) : (
              <div className="actions">
                <button className="btn btn-primary" onClick={claimForeign} disabled={busy !== null}>
                  Batalkan lewat guardian (recovery key)
                </button>
                <span className="hint">Atau tunggu sampai kedaluwarsa.</span>
              </div>
            )}
          </div>
          {claim && (
            <div className="band-code">
              <span className="band-label">Bacakan ke guardian</span>
              <span className="code-big">{claim.ticketCode}</span>
            </div>
          )}
        </section>
      )}

      {stale && (
        <section className="band band-warn">
          <div className="band-copy">
            <h2>Permintaan ini sudah tidak berlaku.</h2>
            <p>Dibatalkan atau melewati batas waktu eksekusi. Mulai permintaan baru.</p>
            <div className="actions">
              <button className="btn btn-primary" onClick={startOver}>
                Mulai ulang
              </button>
            </div>
          </div>
        </section>
      )}

      {!isPending ? (
        <>
          <Stage
            title={owner.authPrivateKey ? 'Pulihkan tanpa pihak ketiga.' : 'Kehilangan perangkat?'}
            lead={`Perangkat ini membuat kunci baru dan recovery secret baru, lalu membuka permintaan on-chain. Setelah ${owner.threshold} guardian menyetujui, share lama dikirim ke sini dan secret direkonstruksi di browser. Eksekusi menunggu timelock${delaySeconds !== null ? ` ${delaySeconds} detik` : ''}, jendela bagi kunci lama untuk membatalkan.`}
            work={
              <ShamirPlot
                n={owner.shareCount}
                k={owner.threshold}
                held={[]}
                caption={plotCaption(owner.threshold, 0)}
              />
            }
          >
            <p className="sentence">
              Set share baru:{' '}
              <select
                aria-label="Ambang set baru (k)"
                value={threshold}
                disabled={busy !== null}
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
                aria-label="Total share baru (n)"
                value={shareCount}
                disabled={busy !== null}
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
              <button className="btn btn-primary" onClick={start} disabled={busy !== null || Boolean(foreign)}>
                {busy === 'start' ? 'Membuka permintaan…' : 'Mulai permintaan pemulihan'}
              </button>
              {foreign && <span className="hint">Selesaikan permintaan asing di atas dulu.</span>}
            </div>
            {error && <p className="error-box">{error}</p>}
          </Stage>

          <Rows title="Kenapa tidak bisa dicuri">
            <Row mark="accent" name="k − 1 share" note="setiap nilai secret masih mungkin; kurvanya belum tunggal" value="nol informasi" />
            <Row mark="accent" name="k share" note="interpolasi Lagrange, hanya di perangkat yang memegang kunci transport tiket" value="secret utuh" />
            <Row mark="accent" name="Permintaan terbuka untuk siapa saja" note="membukanya tidak mengubah apa pun; eksekusi butuh tanda tangan recovery key" value="aman" />
            <Row mark="accent" name="Timelock dan kedaluwarsa" note="kunci lama bisa membatalkan, permintaan sampah tidak mengunci DID selamanya" value={delaySeconds !== null ? `${delaySeconds} s` : '—'} />
          </Rows>
        </>
      ) : (
        <>
          <section className="band band-accent did-block">
            <div className="band-code">
              <span className="band-label">Kode verifikasi tiket</span>
              {pending?.ticketCode ? (
                <span className="code-big metric-value">{pending.ticketCode}</span>
              ) : (
                <button className="btn btn-light" onClick={makeTicket} disabled={busy !== null}>
                  Buat tiket share
                </button>
              )}
              <span className="band-note">Bacakan lewat telepon atau tatap muka. Guardian hanya menyetujui kode yang sama persis.</span>
            </div>
            <div className="band-side">
              <div className="band-figure">
                <span className="band-big">
                  {approvals.length}/{owner.threshold}
                </span>
                <span className="band-label">{approved ? 'guardian sudah setuju' : 'guardian setuju'}</span>
              </div>
              <div className="band-figure">
                {!ready && pending ? (
                  <Countdown from={pending.initiatedAt} to={pending.executeAfter} />
                ) : (
                  <>
                    <span className="band-big">selesai</span>
                    <span className="band-label">timelock</span>
                  </>
                )}
              </div>
            </div>
          </section>

          <Stage
            level={2}
            title={approved ? 'Share siap dibuka di sini.' : `Menunggu ${owner.threshold - approvals.length} guardian lagi.`}
            lead={
              approved
                ? 'Jaringan memilih share secara acak dari guardian yang setuju dan membungkusnya ke kunci transport perangkat ini. Server hanya memindahkan ciphertext.'
                : `Setiap persetujuan menambah satu titik. Dengan ${owner.threshold} titik kurvanya jadi tunggal dan recovery key bisa dihitung ulang.`
            }
            work={
              <ShamirPlot
                n={owner.shareCount}
                k={owner.threshold}
                held={approvals.map(indexOf).filter(Boolean)}
                labels={Array.from({ length: owner.shareCount }, (_, index) => `g${index + 1}`)}
                caption={plotCaption(owner.threshold, approvals.length)}
              />
            }
          >
            <div className="actions">
              <button
                className="btn btn-primary"
                onClick={execute}
                disabled={!ready || !approved || stale || busy !== null}
              >
                {busy === 'execute' ? 'Memulihkan…' : 'Ambil share, rekonstruksi & pulihkan'}
              </button>
              {confirmCancel ? (
                <span className="confirm">
                  Batalkan dengan auth key?
                  <button className="btn btn-danger" onClick={cancel} disabled={busy !== null}>
                    {busy === 'cancel' ? 'Membatalkan…' : 'Ya, batalkan'}
                  </button>
                  <button className="btn" onClick={() => setConfirmCancel(false)}>
                    Tidak
                  </button>
                </span>
              ) : (
                <button className="btn" onClick={() => setConfirmCancel(true)} disabled={!owner.authPrivateKey || busy !== null}>
                  Batalkan permintaan
                </button>
              )}
            </div>
            {!ready && <p className="hint">Tombol aktif setelah timelock selesai dan {owner.threshold} guardian setuju.</p>}
            {ready && !approved && <p className="hint">Timelock selesai. Menunggu {owner.threshold} guardian menyetujui tiket.</p>}
            {error && <p className="error-box">{error}</p>}
            {step && <StepList steps={STEPS} current={step} errorAt={error ? step : null} />}
          </Stage>

          <Rows title="Disiapkan di perangkat sebelum eksekusi">
            <Row mark="none" name="Request" value={`#${pending?.requestId}`} />
            <Row mark="none" name="Transaksi permintaan" value={<Hash value={pending?.initiateTx ?? ''} />} />
            <Row mark="accent" name="Auth key baru" value={<Hash value={pending?.newAuthAddress ?? ''} />} />
            <Row mark="accent" name="Recovery key baru" value={<Hash value={pending?.newRecoveryAddress ?? ''} />} />
            <Row mark="accent" name="Share root baru" note={`${pending?.newEnvelopes.length ?? 0} envelope tersegel, dikirim setelah rotasi`} value={<Hash value={pending?.newShareRoot ?? ''} />} />
            <Row mark="none" name="Ambang baru" value={`${pending?.newThreshold}-of-${pending?.newShareCount}`} />
          </Rows>
        </>
      )}
    </div>
  );
}
