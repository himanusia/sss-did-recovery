import { useEffect, useState } from 'react';
import { api, ApiError, type GuardianTicket } from '../api';
import { Card, Hash, KeyValue, Pill } from '../components';

const TOKENS_KEY = 'sss-did-guardian-tokens';

interface Session {
  token: string;
  id: string;
  label: string;
}

function loadSessions(): Session[] {
  try {
    return JSON.parse(sessionStorage.getItem(TOKENS_KEY) ?? '[]') as Session[];
  } catch {
    return [];
  }
}

/**
 * Guardian console. Every guardian signs in with its own token (minted once by
 * scripts/stack.sh provision); the token is also what unseals that guardian's
 * key on the server, so an approval is the guardian's own act. In the demo one
 * person may sign in as several guardians in the same tab.
 */
export function GuardianScreen({ toast }: { toast: (message: string, tone?: 'ok' | 'warn' | 'danger') => void }) {
  const [sessions, setSessions] = useState<Session[]>(loadSessions);
  const [draft, setDraft] = useState('');
  const [tickets, setTickets] = useState<Record<string, GuardianTicket[]>>({});
  const [heard, setHeard] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    sessionStorage.setItem(TOKENS_KEY, JSON.stringify(sessions));
  }, [sessions]);

  async function load(current = sessions) {
    const next: Record<string, GuardianTicket[]> = {};
    for (const session of current) {
      try {
        next[session.id] = (await api.guardianTickets(session.token)).tickets;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 401) {
          setSessions((list) => list.filter((item) => item.id !== session.id));
          setError(`Token ${session.label} ditolak, sesi dilepas.`);
        }
      }
    }
    setTickets(next);
  }

  useEffect(() => {
    if (sessions.length === 0) return;
    load(sessions);
    const timer = window.setInterval(() => load(sessions), 10000);
    return () => window.clearInterval(timer);
  }, [sessions.map((item) => item.id).join(',')]);

  async function signIn() {
    setError(null);
    try {
      const body = await api.guardianTickets(draft.trim());
      const session = { token: draft.trim(), id: body.guardian.id, label: body.guardian.label };
      setSessions((list) => [...list.filter((item) => item.id !== session.id), session]);
      setDraft('');
      toast(`Masuk sebagai ${session.label}`, 'ok');
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    }
  }

  async function approve(session: Session, ticket: GuardianTicket) {
    setBusy(`${ticket.ticketId}:${session.id}`);
    try {
      await api.guardianApprove(session.token, ticket.ticketId);
      toast(`${session.label} menyetujui tiket ${ticket.code}`, 'ok');
      await load();
    } catch (cause) {
      setError(cause instanceof ApiError ? `${cause.code}: ${cause.message}` : String(cause));
    } finally {
      setBusy(null);
    }
  }

  // One card per ticket, with a button for every signed-in guardian that holds a share.
  const byTicket = new Map<string, { ticket: GuardianTicket; holders: Session[] }>();
  for (const session of sessions) {
    for (const ticket of tickets[session.id] ?? []) {
      const entry = byTicket.get(ticket.ticketId) ?? { ticket, holders: [] };
      entry.ticket = ticket.approvals.length >= entry.ticket.approvals.length ? ticket : entry.ticket;
      entry.holders.push(session);
      byTicket.set(ticket.ticketId, entry);
    }
  }

  // A guardian acts on a phone call: the owner reads a code, the guardian types
  // it, and only the ticket with that code is shown. Codes are never listed.
  const typed = heard.trim().toUpperCase();
  const open = [...byTicket.values()];
  const match = typed.length === 9 ? open.filter(({ ticket }) => ticket.code === typed) : [];

  return (
    <div className="stack">
      <Card
        title="Masuk sebagai guardian"
        subtitle="Setiap guardian punya token sendiri (scripts/stack.sh provision → .guardian-tokens). Server tidak menyimpan token; tanpa token guardian itu, kunci dan share-nya tidak bisa dibuka."
      >
        <div className="config">
          <label className="field">
            <span>Token guardian</span>
            <input
              type="password"
              placeholder="g1.…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
        </div>
        <div className="actions">
          <button className="btn btn-primary" disabled={!draft.trim()} onClick={signIn}>
            Masuk
          </button>
          {sessions.map((session) => (
            <button
              key={session.id}
              className="btn btn-small btn-ghost"
              title="Keluar"
              onClick={() => setSessions((list) => list.filter((item) => item.id !== session.id))}
            >
              {session.label} ✕ {/* taste-skill-ignore: close glyph, also the e2e selector */}
            </button>
          ))}
        </div>
        {error && <p className="error-box">{error}</p>}
      </Card>

      {sessions.length > 0 && (
        <Card
          title="Kode dari pemilik"
          subtitle={`${open.length} tiket terbuka untuk identitas yang share-nya kamu pegang. Ketik kode yang dibacakan pemilik lewat telepon atau tatap muka.`}
        >
          <div className="config">
            <label className="field">
              <span>Kode verifikasi</span>
              <input
                className="mono"
                placeholder="XXXX-XXXX"
                value={heard}
                onChange={(event) => setHeard(event.target.value)}
              />
            </label>
          </div>
          {typed.length === 9 && match.length === 0 && (
            <p className="error-box">
              Tidak ada tiket dengan kode itu. Jangan setujui apa pun: minta pemilik membacakan ulang kodenya.
            </p>
          )}
        </Card>
      )}

      {match.map(({ ticket, holders }) => (
        <Card
          key={ticket.ticketId}
          title={`Tiket ${ticket.code} · request #${ticket.requestId}`}
          subtitle="Kode cocok. Setujui atas nama setiap guardian yang kamu wakili."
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
          <div className="actions">
            {holders.map((session) => {
              const done = ticket.approvals.includes(session.id);
              return (
                <button
                  key={session.id}
                  className={`btn btn-small ${done ? 'btn-ghost' : 'btn-primary'}`}
                  disabled={done || busy !== null}
                  onClick={() => approve(session, ticket)}
                >
                  {done ? `${session.label} ✓` : `Setujui sebagai ${session.label}`} {/* taste-skill-ignore: e2e selector */}
                </button>
              );
            })}
          </div>
        </Card>
      ))}
    </div>
  );
}
