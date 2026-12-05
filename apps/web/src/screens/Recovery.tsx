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
import { Box, Countdown, Empty, Flash, Hash, PageHead, Pill, Props, ShamirPlot, StepList, Track, plotCaption } from '../components';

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
      <Empty title="Belum ada identitas">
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
      <>
        <PageHead
          title="Pemulihan akun"
          actions={
            <button className="btn btn-primary" onClick={goAuth}>
              Lanjut ke autentikasi
            </button>
          }
        />
        <div className="flash flash-ok" role="status">
          <div className="flash-body">
            <h2 className="flash-title">Akun dipulihkan</h2>
            Auth key dirotasi dan dokumen naik ke versi {result.document.version}. Kunci lama dan sesi yang dibukanya sudah
            ditolak di semua aplikasi.
          </div>
        </div>
        <div className="layout">
          <div className="col">
            <Box title="Perubahan di registry" meta={<span>transaksi <Hash value={result.txHash} /></span>} flush>
              <Props
                rows={[
                  ['authKey baru', <Hash value={result.document.authKey} head={12} tail={8} />],
                  ['recoveryKey baru', <Hash value={result.document.recoveryKey} head={12} tail={8} />],
                  ['shareRoot baru', <Hash value={result.document.shareRoot} head={12} tail={8} />],
                  ['threshold', <code>{k}-of-{result.identity.shareCount}</code>],
                  ['version', <code>{result.document.version}</code>],
                  ['set share lama', <Pill tone="danger">tidak berlaku</Pill>],
                ]}
              />
            </Box>
          </div>
          <aside className="side">
            <Box title="Kurva yang dipakai">
              <ShamirPlot n={result.identity.shareCount} k={k} held={Array.from({ length: k }, (_, index) => index + 1)} />
              <p className="note">{k} share membentuk kurva tunggal. Set baru dibuat dari secret baru dan sudah disegel ke guardian.</p>
            </Box>
          </aside>
        </div>
      </>
    );
  }

  const approvals = ticket?.approvals ?? [];
  const stages: { label: string; note?: string; state: 'done' | 'active' | 'idle' | 'error' }[] = [
    { label: 'Permintaan on-chain', note: pending ? `request #${pending.requestId}` : undefined, state: pending ? 'done' : 'active' },
    { label: 'Tiket share', note: pending?.ticketCode ?? undefined, state: pending?.ticketCode ? 'done' : pending ? 'active' : 'idle' },
    {
      label: 'Persetujuan guardian',
      note: pending ? `${approvals.length}/${owner.threshold}` : undefined,
      state: approved ? 'done' : pending?.ticketCode ? 'active' : 'idle',
    },
    { label: 'Timelock', note: pending ? (ready ? 'selesai' : 'berjalan') : delaySeconds !== null ? `${delaySeconds} s` : undefined, state: ready ? 'done' : pending ? 'active' : 'idle' },
    { label: 'Rekonstruksi & rotasi', state: busy === 'execute' ? 'active' : 'idle' },
  ];

  return (
    <>
      <PageHead
        title="Pemulihan akun"
        description={`Kumpulkan ${owner.threshold} dari ${owner.shareCount} share lewat guardian, rekonstruksi recovery secret di browser, lalu rotasi kunci on-chain.`}
      />

      {foreign && (
        <div className="flash flash-danger" role="alert">
          <div className="flash-body">
            <h2 className="flash-title">Ada permintaan pemulihan yang bukan dari perangkat ini</h2>
            <p>
              Request #{foreign.requestId} meminta auth key <Hash value={foreign.newAuthKey} head={8} tail={4} />, kedaluwarsa{' '}
              {new Date(foreign.expiresAt * 1000).toLocaleString('id-ID')}. Selama terbuka, permintaan baru ditolak. Siapa pun
              bisa membukanya, tapi hanya recovery key yang bisa mengeksekusinya.
            </p>
            {claim && (
              <p className="flash-code">
                Kode tiket untuk guardian: <code className="code-lg">{claim.ticketCode}</code>
                <span className="fg-muted">
                  {' '}
                  · persetujuan {foreignTicket?.approvals.length ?? 0}/{owner.threshold}
                  {foreignTicket?.approvals.length ? ` (${foreignTicket.approvals.join(', ')})` : ''}
                </span>
              </p>
            )}
            <div className="actions">
              {owner.authPrivateKey ? (
                <button className="btn btn-danger-solid" onClick={cancelForeignByAuth} disabled={busy !== null}>
                  {busy === 'cancel' ? 'Membatalkan…' : 'Batalkan dengan auth key perangkat ini'}
                </button>
              ) : claim ? (
                <button className="btn btn-danger-solid" onClick={cancelForeignByRecovery} disabled={!foreignTicket?.ready || busy !== null}>
                  {busy === 'cancel' ? 'Membatalkan…' : 'Rekonstruksi recovery key & batalkan'}
                </button>
              ) : (
                <>
                  <button className="btn" onClick={claimForeign} disabled={busy !== null}>
                    Batalkan lewat guardian (recovery key)
                  </button>
                  <span className="fg-muted">atau tunggu sampai kedaluwarsa</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {stale && (
        <Flash
          tone="warn"
          actions={
            <button className="btn btn-sm" onClick={startOver}>
              Mulai ulang
            </button>
          }
        >
          <strong>Permintaan ini sudah tidak berlaku.</strong> Dibatalkan atau melewati batas waktu eksekusi.
        </Flash>
      )}
      {error && <Flash tone="danger">{error}</Flash>}

      <Box flush>
        <Track stages={stages} />
      </Box>

      {!isPending ? (
        <div className="layout">
          <div className="col">
            <Box title="Mulai permintaan pemulihan">
              <div className="form-row">
                <label className="field">
                  <span>Ambang set baru (k)</span>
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
                        {value} share
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Jumlah guardian baru (n)</span>
                  <select name="newShareCount" value={shareCount} disabled={busy !== null} onChange={(event) => setShareCount(Number(event.target.value))}>
                    {[3, 4, 5].map((value) => (
                      <option key={value} value={value} disabled={value < threshold}>
                        {value} guardian
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="note">
                Perangkat ini membuat auth key baru dan recovery secret baru, lalu membuka permintaan on-chain. Registry hanya
                menerima alamat publik dan root share. Eksekusi menunggu timelock
                {delaySeconds !== null ? ` ${delaySeconds} detik` : ''}, jendela bagi kunci lama untuk membatalkan.
              </p>
              <div className="actions">
                <button className="btn btn-primary" onClick={start} disabled={busy !== null || Boolean(foreign)}>
                  {busy === 'start' ? 'Membuka permintaan…' : 'Mulai permintaan pemulihan'}
                </button>
                {foreign && <span className="fg-muted">Selesaikan permintaan asing di atas dulu.</span>}
              </div>
            </Box>
          </div>
          <aside className="side">
            <Box title="Kenapa aman" flush>
              <ul className="list">
                <li>
                  <strong>k − 1 share</strong>
                  <span>tidak memberi informasi apa pun tentang secret</span>
                </li>
                <li>
                  <strong>Permintaan terbuka untuk siapa saja</strong>
                  <span>eksekusi tetap butuh tanda tangan recovery key</span>
                </li>
                <li>
                  <strong>Timelock + kedaluwarsa</strong>
                  <span>kunci lama bisa membatalkan; permintaan sampah tidak mengunci DID</span>
                </li>
              </ul>
            </Box>
          </aside>
        </div>
      ) : (
        <div className="layout">
          <div className="col">
            <Box title="Kode verifikasi tiket" className="did-block" meta="bacakan ke guardian lewat telepon atau tatap muka">
              {pending?.ticketCode ? (
                <div className="ticket-code">
                  <code className="metric-value">{pending.ticketCode}</code>
                  <span className="fg-muted">Guardian hanya menyetujui tiket dengan kode yang sama persis.</span>
                </div>
              ) : (
                <button className="btn btn-primary" onClick={makeTicket} disabled={busy !== null}>
                  Buat tiket share
                </button>
              )}
            </Box>

            <Box title="Persetujuan guardian" meta={`${approvals.length}/${owner.threshold} disetujui`} actions={approved ? <Pill tone="ok">siap</Pill> : <Pill tone="warn">menunggu</Pill>} flush>
              <table className="table">
                <thead>
                  <tr>
                    <th>Guardian</th>
                    <th>Status</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: owner.shareCount }, (_, index) => `g${index + 1}`).map((id) => {
                    const ok = approvals.includes(id);
                    return (
                      <tr key={id}>
                        <td>Guardian {id.slice(1)}</td>
                        <td>{ok ? <Pill tone="ok">setuju</Pill> : <Pill>belum</Pill>}</td>
                        <td className="fg-muted">{ok ? 'dibungkus ulang ke kunci transport perangkat ini' : 'tersegel'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Box>

            <Box
              title="Eksekusi"
              footer={
                <div className="actions">
                  <button className="btn btn-primary" onClick={execute} disabled={!ready || !approved || stale || busy !== null}>
                    {busy === 'execute' ? 'Memulihkan…' : 'Ambil share, rekonstruksi & pulihkan'}
                  </button>
                  {confirmCancel ? (
                    <span className="confirm">
                      Batalkan dengan auth key?
                      <button className="btn btn-danger-solid btn-sm" onClick={cancel} disabled={busy !== null}>
                        {busy === 'cancel' ? 'Membatalkan…' : 'Ya, batalkan'}
                      </button>
                      <button className="btn btn-sm" onClick={() => setConfirmCancel(false)}>
                        Tidak
                      </button>
                    </span>
                  ) : (
                    <button className="btn btn-danger" onClick={() => setConfirmCancel(true)} disabled={!owner.authPrivateKey || busy !== null}>
                      Batalkan permintaan
                    </button>
                  )}
                </div>
              }
            >
              {!ready && pending ? (
                <Countdown from={pending.initiatedAt} to={pending.executeAfter} />
              ) : (
                <p className="note">Timelock selesai.</p>
              )}
              <p className="note">
                {!ready || !approved
                  ? `Tombol aktif setelah timelock selesai dan ${owner.threshold} guardian setuju.`
                  : 'Share diambil, diverifikasi terhadap root on-chain, direkonstruksi di browser, lalu recovery key menandatangani rotasi.'}
              </p>
              {step && <StepList steps={STEPS} current={step} errorAt={error ? step : null} />}
            </Box>
          </div>

          <aside className="side">
            <Box title="Kurva share" meta={`${approvals.length}/${owner.threshold}`}>
              <ShamirPlot
                n={owner.shareCount}
                k={owner.threshold}
                held={approvals.map(indexOf).filter(Boolean)}
                labels={Array.from({ length: owner.shareCount }, (_, index) => `g${index + 1}`)}
              />
              <p className="note">{plotCaption(owner.threshold, approvals.length)}</p>
            </Box>
            <Box title="Material baru" meta="disiapkan di perangkat" flush>
              <Props
                rows={[
                  ['request', <code>#{pending?.requestId}</code>],
                  ['tx', <Hash value={pending?.initiateTx ?? ''} head={8} tail={6} />],
                  ['authKey', <Hash value={pending?.newAuthAddress ?? ''} head={8} tail={6} />],
                  ['recoveryKey', <Hash value={pending?.newRecoveryAddress ?? ''} head={8} tail={6} />],
                  ['shareRoot', <Hash value={pending?.newShareRoot ?? ''} head={8} tail={6} />],
                  ['threshold', <code>{pending?.newThreshold}-of-{pending?.newShareCount}</code>],
                ]}
              />
            </Box>
          </aside>
        </div>
      )}
    </>
  );
}
