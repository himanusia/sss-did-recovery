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
import { Card, Countdown, Empty, Hash, KeyValue, Pill, StepList, CheckMark } from '../components';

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

  if (result) {
    return (
      <div className="stack">
        <Card className="success-card">
          <div className="success-head">
            <span className="success-mark">
              <CheckMark size={26} />
            </span>
            <div>
              <h2>Akun dipulihkan</h2>
              <p className="muted">
                Auth key dirotasi ke kunci baru, versi dokumen naik ke {result.document.version}. Kunci lama sudah
                tidak berlaku di semua aplikasi.
              </p>
            </div>
            <Pill tone="ok">v{result.document.version}</Pill>
          </div>
          <div className="kv-grid">
            <KeyValue label="Auth key baru">
              <Hash value={result.document.authKey} head={10} tail={6} />
            </KeyValue>
            <KeyValue label="Recovery key baru">
              <Hash value={result.document.recoveryKey} head={10} tail={6} />
            </KeyValue>
            <KeyValue label="Share root baru">
              <Hash value={result.document.shareRoot} head={10} tail={6} />
            </KeyValue>
            <KeyValue label="Transaksi">
              <Hash value={result.txHash} head={10} tail={6} />
            </KeyValue>
          </div>
          <p className="footnote">
            Set share baru sudah disegel ke guardian sebelum halaman ini tampil. Tanpa share, pemulihan berikutnya
            tidak mungkin.
          </p>
        </Card>

        <Card
          title="Share set baru"
          subtitle="Secret lama sudah tidak dipakai. Set baru sudah tersebar otomatis dengan root yang tercatat di dokumen."
        >
          <div className="grid three">
            <div className="metric">
              <span className="metric-label">Share tersegel</span>
              <span className="metric-value">{result.identity.shareCount}</span>
              <span className="metric-note">satu per guardian, acak</span>
            </div>
            <div className="metric">
              <span className="metric-label">Threshold</span>
              <span className="metric-value">
                {result.identity.threshold}-of-{result.identity.shareCount}
              </span>
              <span className="metric-note">berlaku untuk pemulihan berikutnya</span>
            </div>
            <div className="metric">
              <span className="metric-label">Set lama</span>
              <span className="metric-value">mati</span>
              <span className="metric-note">root lama tidak lagi cocok</span>
            </div>
          </div>
          <div className="actions">
            <button className="btn btn-primary" onClick={goAuth}>
              Lanjut ke autentikasi
            </button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="stack">
      {!owner.authPrivateKey && !isPending && (
        <div className="banner banner-warn">
          <div>
            <strong>Perangkat hilang.</strong> Mulai permintaan pemulihan, bacakan kode tiketnya ke guardian, dan setelah{' '}
            {owner.threshold} guardian menyetujui, share terenkripsi dikirim ke perangkat ini.
          </div>
        </div>
      )}

      {foreign && (
        <Card
          title="Ada permintaan pemulihan yang bukan dari perangkat ini"
          subtitle="Selama permintaan ini terbuka, permintaan baru ditolak. Siapa pun bisa membukanya, tapi hanya recovery key yang bisa mengeksekusinya."
          action={<Pill tone="danger">request #{foreign.requestId}</Pill>}
        >
          <div className="kv-grid">
            <KeyValue label="Auth key yang diminta">
              <Hash value={foreign.newAuthKey} head={10} tail={6} />
            </KeyValue>
            <KeyValue label="Kedaluwarsa">
              <span className="mono">{new Date(foreign.expiresAt * 1000).toLocaleString('id-ID')}</span>
            </KeyValue>
          </div>
          {owner.authPrivateKey ? (
            <div className="actions">
              <button className="btn btn-danger" onClick={cancelForeignByAuth} disabled={busy !== null}>
                {busy === 'cancel' ? 'Membatalkan…' : 'Batalkan dengan auth key perangkat ini'}
              </button>
            </div>
          ) : claim ? (
            <>
              <div className="did-block">
                <span className="label">Kode verifikasi tiket (bacakan ke guardian)</span>
                <span className="mono metric-value">{claim.ticketCode}</span>
              </div>
              <p className="muted">
                Persetujuan {foreignTicket?.approvals.length ?? 0}/{owner.threshold}
                {foreignTicket?.approvals.length ? ` · ${foreignTicket.approvals.join(', ')}` : ''}
              </p>
              <div className="actions">
                <button
                  className="btn btn-danger"
                  onClick={cancelForeignByRecovery}
                  disabled={!foreignTicket?.ready || busy !== null}
                >
                  {busy === 'cancel' ? 'Membatalkan…' : 'Rekonstruksi recovery key & batalkan'}
                </button>
              </div>
            </>
          ) : (
            <div className="actions">
              <button className="btn btn-primary" onClick={claimForeign} disabled={busy !== null}>
                Batalkan lewat guardian (recovery key)
              </button>
              <span className="hint">
                Atau tunggu sampai kedaluwarsa, setelah itu permintaan baru bisa dibuka.
              </span>
            </div>
          )}
        </Card>
      )}

      {stale && (
        <div className="banner banner-warn">
          <div>
            <strong>Permintaan ini sudah tidak berlaku.</strong> Dibatalkan atau melewati batas waktu eksekusi.
          </div>
          <button className="btn btn-small btn-primary" onClick={startOver}>
            Mulai ulang
          </button>
        </div>
      )}

      <Card
        title="Permintaan pemulihan"
        subtitle="Dua fase: permintaan terbuka untuk siapa saja, share hanya keluar setelah k guardian menyetujui tiket perangkat ini, eksekusi butuh tanda tangan recovery key."
        action={
          isPending ? (
            ready ? (
              <Pill tone="accent">siap dieksekusi</Pill>
            ) : (
              <Pill tone="warn">menunggu timelock</Pill>
            )
          ) : (
            <Pill>idle</Pill>
          )
        }
      >
        {!isPending ? (
          <>
            <div className="config">
              <label className="field">
                <span>Ambang set baru (k)</span>
                <select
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
                <span>Total share baru (n)</span>
                <select
                  value={shareCount}
                  disabled={busy !== null}
                  onChange={(event) => setShareCount(Number(event.target.value))}
                >
                  {[3, 4, 5].map((value) => (
                    <option key={value} value={value} disabled={value < threshold}>
                      {value} guardian
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="muted recovery-copy">
              Sistem membuat kunci autentikasi baru dan recovery secret baru di perangkat ini, lalu menyegel share-nya
              untuk guardian. Registry hanya menerima alamat publik dan root share. Eksekusi menunggu timelock
              {delaySeconds !== null ? ` ${delaySeconds} detik` : ''} — jendela pembatalan untuk kunci lama.
            </p>
            <div className="actions">
              <button className="btn btn-primary" onClick={start} disabled={busy !== null || Boolean(foreign)}>
                {busy === 'start' ? 'Membuka permintaan…' : 'Mulai permintaan pemulihan'}
              </button>
              {foreign && <span className="hint">Selesaikan permintaan asing di atas dulu.</span>}
            </div>
          </>
        ) : (
          <>
            <div className="recovery-meta">
              <div>
                <span className="label">Request</span>
                <span className="mono">#{pending?.requestId}</span>
              </div>
              <div>
                <span className="label">Kunci baru</span>
                <Hash value={pending?.newAuthAddress ?? ''} head={10} tail={6} />
              </div>
              <div>
                <span className="label">Transaksi</span>
                <Hash value={pending?.initiateTx ?? ''} head={10} tail={6} />
              </div>
            </div>
            {!ready && pending && <Countdown from={pending.initiatedAt} to={pending.executeAfter} />}
            {ready && (
              <p className="ready-note">
                Timelock selesai. Minta share dari jaringan, rekonstruksi secret di browser, lalu tanda tangani
                rotasi.
              </p>
            )}
            <div className="actions">
              {confirmCancel ? (
                <div className="confirm">
                  <span>Batalkan dengan auth key di perangkat ini?</span>
                  <button className="btn btn-small btn-danger" onClick={cancel} disabled={busy !== null}>
                    {busy === 'cancel' ? 'Membatalkan…' : 'Ya, batalkan'}
                  </button>
                  <button className="btn btn-small btn-ghost" onClick={() => setConfirmCancel(false)}>
                    Tidak
                  </button>
                </div>
              ) : (
                <button
                  className="btn btn-small btn-ghost"
                  onClick={() => setConfirmCancel(true)}
                  disabled={!owner.authPrivateKey || busy !== null}
                >
                  Batalkan permintaan
                </button>
              )}
            </div>
          </>
        )}
        {error && <p className="error-box">{error}</p>}
      </Card>

      {isPending && (
        <div className="grid two">
          <Card
            title="Kumpulkan share"
            subtitle={`Bacakan kode ini ke guardian lewat jalur lain (telepon, tatap muka). Setelah ${owner.threshold} guardian menyetujui, jaringan memilih ${owner.threshold} di antaranya secara acak dan membungkus ulang share-nya ke kunci transport perangkat ini.`}
            action={
              approved ? (
                <Pill tone="ok">disetujui</Pill>
              ) : (
                <Pill tone="warn">
                  {ticket?.approvals.length ?? 0}/{owner.threshold} guardian
                </Pill>
              )
            }
          >
            {pending?.ticketCode ? (
              <div className="did-block">
                <span className="label">Kode verifikasi tiket</span>
                <span className="mono metric-value">{pending.ticketCode}</span>
              </div>
            ) : (
              <div className="actions">
                <button className="btn btn-small btn-primary" onClick={makeTicket} disabled={busy !== null}>
                  Buat tiket share
                </button>
              </div>
            )}
            <div className="grid three">
              <div className="metric">
                <span className="metric-label">Persetujuan</span>
                <span className="metric-value">
                  {ticket?.approvals.length ?? 0}/{owner.threshold}
                </span>
                <span className="metric-note">{ticket?.approvals.join(', ') || 'menunggu guardian'}</span>
              </div>
              <div className="metric">
                <span className="metric-label">Envelope</span>
                <span className="metric-value">tersegel</span>
                <span className="metric-note">hanya bisa dibuka perangkat ini</span>
              </div>
              <div className="metric">
                <span className="metric-label">Share ke server</span>
                <span className="metric-value">0</span>
                <span className="metric-note">server hanya memindahkan ciphertext</span>
              </div>
            </div>
            <div className="actions">
              <button
                className="btn btn-primary"
                onClick={execute}
                disabled={!ready || !approved || stale || busy !== null}
              >
                {busy === 'execute' ? 'Memulihkan…' : 'Ambil share, rekonstruksi & pulihkan'}
              </button>
              {!ready && <span className="hint">Tombol aktif setelah timelock selesai.</span>}
              {ready && !approved && (
                <span className="hint">Menunggu {owner.threshold} guardian menyetujui tiket.</span>
              )}
            </div>
            {step && <StepList steps={STEPS} current={step} errorAt={error ? step : null} />}
          </Card>

          <Card title="Material baru" subtitle="Disiapkan di perangkat sebelum eksekusi.">
            <div className="kv-grid single">
              <KeyValue label="Auth key baru">
                <Hash value={pending?.newAuthAddress ?? ''} head={10} tail={6} />
              </KeyValue>
              <KeyValue label="Recovery key baru">
                <Hash value={pending?.newRecoveryAddress ?? ''} head={10} tail={6} />
              </KeyValue>
              <KeyValue label="Share root baru">
                <Hash value={pending?.newShareRoot ?? ''} head={10} tail={6} />
              </KeyValue>
              <KeyValue label="Threshold baru">
                <span className="mono">
                  {pending?.newThreshold}-of-{pending?.newShareCount}
                </span>
              </KeyValue>
              <KeyValue label="Envelope baru">
                <span className="mono">{pending?.newEnvelopes.length ?? 0} tersegel</span>
              </KeyValue>
            </div>
            <p className="footnote">
              Envelope baru sudah disegel ke guardian dan baru dikirim setelah rotasi, karena root-nya harus cocok
              dengan dokumen yang baru.
            </p>
          </Card>
        </div>
      )}

      {!isPending && (
        <Card title="Kenapa k-of-n" subtitle="Apa yang bisa dan tidak bisa dilakukan penyerang.">
          <div className="grid two">
            <div className="fact">
              <h3>k − 1 share</h3>
              <p className="muted">
                Tidak memberi informasi tentang secret: setiap nilai secret tetap mungkin untuk setiap kombinasi
                share yang kurang dari ambang.
              </p>
            </div>
            <div className="fact">
              <h3>k share atau lebih</h3>
              <p className="muted">
                Cukup untuk interpolasi polinomial dan membentuk kembali recovery key — hanya di perangkat yang
                menjalankan rekonstruksi.
              </p>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
