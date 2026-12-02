import { useEffect, useState } from 'react';
import { api, ApiError, type GuardianInfo, type GuardianTicket } from '../api';
import { Card, Empty, Hash, KeyValue, Pill } from '../components';

const TOKEN_KEY = 'sss-did-guardian-token';

/**
 * Guardian console. In this prototype one operator plays every guardian: they
 * check the code the owner reads out (phone, in person) against the ticket and
 * approve on behalf of each guardian that holds a share. Without k approvals
 * no share leaves the mailboxes.
 */
export function GuardianScreen({ toast }: { toast: (message: string, tone?: 'ok' | 'warn' | 'danger') => void }) {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? '');
  const [draft, setDraft] = useState('');
  const [tickets, setTickets] = useState<GuardianTicket[]>([]);
  const [guardians, setGuardians] = useState<GuardianInfo[]>([]);
  const [heard, setHeard] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load(current = token) {
    if (!current) return;
    try {
      const body = await api.guardianTickets(current);
      setTickets(body.tickets);
      setGuardians(body.guardians);
      setError(null);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        sessionStorage.removeItem(TOKEN_KEY);
        setToken('');
        setError('Token guardian ditolak.');
      } else {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  }

  useEffect(() => {
    if (!token) return;
    load(token);
    const timer = window.setInterval(() => load(token), 5000);
    return () => window.clearInterval(timer);
  }, [token]);

  async function approve(ticket: GuardianTicket, guardianId: string) {
    setBusy(`${ticket.ticketId}:${guardianId}`);
    try {
      await api.guardianApprove(token, ticket.ticketId, guardianId);
      toast(`${guardianId} menyetujui tiket ${ticket.code}`, 'ok');
      await load();
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  if (!token) {
    return (
      <Card title="Masuk sebagai guardian" subtitle="Token konsol ada di GUARDIAN_CONSOLE_TOKEN pada .env server.">
        <div className="config">
          <label className="field">
            <span>Token guardian</span>
            <input type="password" value={draft} onChange={(event) => setDraft(event.target.value)} />
          </label>
        </div>
        <div className="actions">
          <button
            className="btn btn-primary"
            disabled={!draft}
            onClick={() => {
              sessionStorage.setItem(TOKEN_KEY, draft);
              setToken(draft);
              setDraft('');
            }}
          >
            Masuk
          </button>
        </div>
        {error && <p className="error-box">{error}</p>}
      </Card>
    );
  }

  const label = (id: string) => guardians.find((item) => item.id === id)?.label ?? id;

  return (
    <div className="stack">
      {error && <p className="error-box">{error}</p>}
      {tickets.length === 0 ? (
        <Empty title="Tidak ada tiket terbuka">
          Tiket muncul saat perangkat yang sedang memulihkan akun meminta share untuk permintaan pemulihan yang masih
          terbuka di chain.
        </Empty>
      ) : (
        tickets.map((ticket) => {
          const typed = (heard[ticket.ticketId] ?? '').trim().toUpperCase();
          const matches = typed === ticket.code;
          return (
            <Card
              key={ticket.ticketId}
              title={`Tiket untuk request #${ticket.requestId}`}
              subtitle="Setujui hanya jika pemilik membacakan kode yang sama lewat jalur di luar aplikasi ini."
              action={
                ticket.ready ? (
                  <Pill tone="ok">siap</Pill>
                ) : (
                  <Pill tone="warn">
                    {ticket.approvals.length}/{ticket.threshold}
                  </Pill>
                )
              }
            >
              <div className="kv-grid">
                <KeyValue label="DID hash">
                  <Hash value={ticket.didHash} head={10} tail={6} />
                </KeyValue>
                <KeyValue label="Dibuat">
                  <span className="mono">{new Date(ticket.createdAt).toLocaleString('id-ID')}</span>
                </KeyValue>
              </div>
              <div className="config">
                <label className="field">
                  <span>Kode yang dibacakan pemilik</span>
                  <input
                    className="mono"
                    placeholder="XXXX-XXXX"
                    value={heard[ticket.ticketId] ?? ''}
                    onChange={(event) => setHeard({ ...heard, [ticket.ticketId]: event.target.value })}
                  />
                </label>
              </div>
              {typed.length === 9 && !matches && (
                <p className="error-box">Kode tidak cocok. Jangan setujui: tiket ini bukan milik pemilik yang menelepon.</p>
              )}
              <div className="actions">
                {ticket.holders.map((guardianId) => {
                  const done = ticket.approvals.includes(guardianId);
                  return (
                    <button
                      key={guardianId}
                      className={`btn btn-small ${done ? 'btn-ghost' : 'btn-primary'}`}
                      disabled={done || !matches || busy !== null}
                      onClick={() => approve(ticket, guardianId)}
                    >
                      {done ? `${label(guardianId)} ✓` : `Setujui sebagai ${label(guardianId)}`}
                    </button>
                  );
                })}
              </div>
            </Card>
          );
        })
      )}
      <div className="actions actions-end">
        <button
          className="btn btn-small btn-ghost"
          onClick={() => {
            sessionStorage.removeItem(TOKEN_KEY);
            setToken('');
          }}
        >
          Keluar dari konsol guardian
        </button>
      </div>
    </div>
  );
}
