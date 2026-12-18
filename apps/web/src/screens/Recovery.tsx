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
  hasAuthKey,
  type RecoveryOutcome,
  type RecoveryStep,
} from '../identity';
import { Copies, Countdown, Empty, Flash, Hash, PageHead, Pill, Props, Sheet, StepList, guardianIndex } from '../components';
import type { AuthMethod } from '../wallet';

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
  const [authMethod, setAuthMethod] = useState<AuthMethod | null>(null);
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
      <Empty title="Belum ada identitas">Buat identitas dulu. Pemulihan membentuk ulang recovery secret dari lembar guardian.</Empty>
    );
  }

  const owner = identity;
  const nextAuthMethod = authMethod ?? owner.authMethod ?? 'browser';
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
    setBusy('start');
    setError(null);
    try {
      onStore({ ...store, pending: await ensureTicket(owner, pending) });
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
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
      const next = await beginRecovery(owner, threshold, shareCount, nextAuthMethod);
      onStore({ ...store, pending: next });
      onStore({ ...store, pending: await ensureTicket(owner, next) });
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
      if (outcome.identity.pendingDeposit) {
        toast('Akun dipulihkan. Pengiriman lembar baru perlu dicoba lagi.', 'warn');
      } else {
        toast('Akun dipulihkan. Auth key lama sudah dicabut.', 'ok');
      }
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


  if (result) {
    const k = result.identity.threshold;
    return (
      <>
        <PageHead
          title="Akun dipulihkan"
          description={`Kunci lama dicabut di semua aplikasi. Dokumen sekarang versi ${result.document.version}.`}
          actions={
            <button className="btn btn-primary" onClick={goAuth}>
              Masuk ke aplikasi
            </button>
          }
        />
        <Sheet title="Lembar baru" aside={<span className="muted">set lama tidak berlaku</span>}>
          <Copies n={result.identity.shareCount} state={() => (owner.pendingDeposit ? 'waiting' : 'sealed')} />
          <p className="note">
            {owner.pendingDeposit
              ? 'Buka tab Identitas dan kirim ulang lembar baru.'
              : `${k} lembar mana pun cukup untuk pemulihan berikutnya.`}
          </p>
        </Sheet>
        <Sheet title="Perubahan di registry">
          <Props
            rows={[
              ['Auth key baru', <Hash value={result.document.authKey} head={12} tail={8} />],
              ['Recovery key baru', <Hash value={result.document.recoveryKey} head={12} tail={8} />],
              ['Share root baru', <Hash value={result.document.shareRoot} head={12} tail={8} />],
              ['Transaksi', <Hash value={result.txHash} head={12} tail={8} />],
            ]}
          />
        </Sheet>
      </>
    );
  }

  const approvals = ticket?.approvals ?? [];
  const back = new Set(approvals.map(guardianIndex));

  return (
    <>
      {foreign && (
        <div className="flash flash-danger" role="alert">
          <div className="flash-body">
            <h2 className="flash-title">Ada permintaan pemulihan yang bukan dari perangkat ini</h2>
            <p>
              Request #{foreign.requestId} meminta auth key <Hash value={foreign.newAuthKey} head={8} tail={4} />. Selama terbuka,
              permintaan baru ditolak.
            </p>
            {claim && (
              <p className="flash-code">
                Kode untuk guardian <code className="code-inline">{claim.ticketCode}</code>
                <span className="muted">
                  {foreignTicket?.approvals.length ?? 0} dari {owner.threshold} lembar kembali
                </span>
              </p>
            )}
            <div className="actions">
              {hasAuthKey(owner) && (
                <button className="btn btn-danger" onClick={cancelForeignByAuth} disabled={busy !== null}>
                  {busy === 'cancel' ? 'Membatalkan…' : 'Batalkan dengan auth key'}
                </button>
              )}
              {claim ? (
                <button className="btn btn-danger" onClick={cancelForeignByRecovery} disabled={!foreignTicket?.ready || busy !== null}>
                  {busy === 'cancel' ? 'Membatalkan…' : 'Rekonstruksi recovery key & batalkan'}
                </button>
              ) : (
                <button className="btn" onClick={claimForeign} disabled={busy !== null}>
                  Batalkan lewat guardian (recovery key)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {stale && (
        <Flash
          tone="warn"
          actions={
            <button className="btn" onClick={startOver}>
              Mulai ulang
            </button>
          }
        >
          Permintaan ini sudah dibatalkan atau kedaluwarsa.
        </Flash>
      )}

      {!isPending ? (
        <>
          <PageHead
            title={hasAuthKey(owner) ? 'Pemulihan' : 'Pulihkan akun'}
            description={`Kumpulkan ${owner.threshold} dari ${owner.shareCount} lembar guardian. Secret dibentuk ulang di browser ini.`}
          />
          {error && <Flash tone="danger">{error}</Flash>}
          <div className="layout">
            <div className="col">
              <Sheet title="Mulai permintaan">
                <div className="form-row">
                  <label className="field">
                    <span>Lembar yang cukup (set baru)</span>
                    <select
                      name="newThreshold"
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
                          {value} lembar
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Jumlah guardian (set baru)</span>
                    <select name="newShareCount" value={shareCount} disabled={busy !== null} onChange={(event) => setShareCount(Number(event.target.value))}>
                      {[3, 4, 5].map((value) => (
                        <option key={value} value={value} disabled={value < threshold}>
                          {value} guardian
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Penanda tangan autentikasi baru</span>
                    <select value={nextAuthMethod} disabled={busy !== null} onChange={(event) => setAuthMethod(event.target.value as AuthMethod)}>
                      <option value="browser">Kunci demo di browser</option>
                      <option value="metamask">MetaMask</option>
                    </select>
                  </label>
                </div>
                <p className="note">
                  {nextAuthMethod === 'metamask' ? 'Pilih akun MetaMask baru sebelum memulai.' : 'Kunci baru dibuat di perangkat ini.'}
                  {' '}Eksekusi menunggu timelock{delaySeconds !== null ? ` ${delaySeconds} detik` : ''}; kunci lama
                  masih bisa membatalkan selama itu.
                </p>
                <div className="actions">
                  <button className="btn btn-primary" onClick={start} disabled={busy !== null || Boolean(foreign) || Boolean(owner.pendingDeposit)}>
                    {busy === 'start' ? 'Membuka permintaan…' : 'Mulai permintaan pemulihan'}
                  </button>
                </div>
                {owner.pendingDeposit && <p className="note">Kirim lembar yang masih tertunda di tab Identitas.</p>}
              </Sheet>
            </div>
            <aside className="side">
              <Sheet title="Lembar saat ini">
                <Copies n={owner.shareCount} state={() => 'sealed'} />
              </Sheet>
            </aside>
          </div>
        </>
      ) : (
        <>
          <PageHead
            title={approved ? 'Lembar cukup, siap dipulihkan' : `${approvals.length} dari ${owner.threshold} lembar sudah kembali`}
            description={`Request #${pending?.requestId}. Bacakan kode ke guardian; tiap persetujuan mengembalikan satu lembar.`}
          />
          {error && <Flash tone="danger">{error}</Flash>}
          <Sheet>
            <Copies
              n={owner.shareCount}
              state={(i) => (back.has(i) ? 'back' : 'waiting')}
              note={(i) => (back.has(i) ? 'kembali' : 'menunggu')}
            />
          </Sheet>
          <div className="layout">
            <div className="col">
              <Sheet className="did-block">
                <div className="ticket">
                  <span className="ticket-label">Kode verifikasi tiket</span>
                  {pending?.ticketCode ? (
                    <code className="metric-value">{pending.ticketCode}</code>
                  ) : (
                    <button className="btn btn-primary" onClick={makeTicket} disabled={busy !== null}>
                      Buat tiket share
                    </button>
                  )}
                  <span className="muted">Guardian hanya menyetujui kode yang sama persis.</span>
                </div>
                {!ready && pending ? <Countdown from={pending.initiatedAt} to={pending.executeAfter} /> : <p className="note">Timelock selesai.</p>}
                <div className="actions">
                  <button className="btn btn-primary" onClick={execute} disabled={!ready || !approved || stale || busy !== null}>
                    {busy === 'execute' ? 'Memulihkan…' : 'Ambil share, rekonstruksi & pulihkan'}
                  </button>
                  {confirmCancel ? (
                    <>
                      <button className="btn btn-danger" onClick={cancel} disabled={busy !== null}>
                        {busy === 'cancel' ? 'Membatalkan…' : 'Ya, batalkan'}
                      </button>
                      <button className="btn" onClick={() => setConfirmCancel(false)}>
                        Tidak
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-quiet" onClick={() => setConfirmCancel(true)} disabled={!hasAuthKey(owner) || busy !== null}>
                      Batalkan permintaan
                    </button>
                  )}
                </div>
                {step && <StepList steps={STEPS} current={step} errorAt={error ? step : null} />}
              </Sheet>
            </div>
            <aside className="side">
              <Sheet title="Kunci baru" aside={<Pill tone="accent">{pending?.newAuthMethod === 'metamask' ? 'MetaMask' : 'di perangkat'}</Pill>}>
                <Props
                  rows={[
                    ['Auth key', <Hash value={pending?.newAuthAddress ?? ''} head={8} tail={6} />],
                    ['Recovery key', <Hash value={pending?.newRecoveryAddress ?? ''} head={8} tail={6} />],
                    ['Share root', <Hash value={pending?.newShareRoot ?? ''} head={8} tail={6} />],
                    ['Set baru', `${pending?.newThreshold} dari ${pending?.newShareCount}`],
                  ]}
                />
              </Sheet>
            </aside>
          </div>
        </>
      )}
    </>
  );
}
