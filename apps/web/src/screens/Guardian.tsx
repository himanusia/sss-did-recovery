import { useEffect, useState } from 'react';
import { api, ApiError, type GuardianTicket } from '../api';
import { Hash, Stage } from '../components';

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
    // Every signed-in guardian costs one request per poll, and nginx allows 60 a
    // minute on these routes, so poll slowly and refresh only what changed.
    const timer = window.setInterval(() => load(sessions), 20000);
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
      const mine = (await api.guardianTickets(session.token)).tickets;
      setTickets((current) => {
        const next: Record<string, GuardianTicket[]> = { ...current, [session.id]: mine };
        const fresh = mine.find((item) => item.ticketId === ticket.ticketId);
        if (fresh) {
          for (const id of Object.keys(next)) {
            next[id] = next[id].map((item) => (item.ticketId === fresh.ticketId ? { ...item, ...fresh, holders: item.holders } : item));
          }
        }
        return next;
      });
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
    <div className="screen">
      <Stage
        title="Konsol guardian."
        lead="Guardian memegang satu share yang tersegel. Saat pemilik kehilangan perangkat, ia menelepon dan membacakan kode; guardian menyetujui hanya tiket dengan kode itu."
        work={
          <div className="signin" data-ui>
            <label className="signin-field">
              <span>Token guardian</span>
              <input
                type="password"
                placeholder="g1.…"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && draft.trim()) signIn();
                }}
              />
            </label>
            <button className="app-btn app-btn-main" disabled={!draft.trim()} onClick={signIn}>
              Masuk
            </button>
            <p className="signin-note">
              Token dibuat sekali lewat <code>scripts/stack.sh provision</code>. Server tidak menyimpannya; tanpa token
              itu kunci guardian dan share-nya tidak bisa dibuka.
            </p>
            {sessions.length > 0 && (
              <div className="signin-sessions">
                <span>Masuk sebagai</span>
                {sessions.map((session) => (
                  <button
                    key={session.id}
                    className="chip"
                    title="Keluar"
                    onClick={() => setSessions((list) => list.filter((item) => item.id !== session.id))}
                  >
                    {session.label} ✕ {/* taste-skill-ignore: close glyph, also the e2e selector */}
                  </button>
                ))}
              </div>
            )}
          </div>
        }
      >
        {error && <p className="error-box">{error}</p>}
      </Stage>

      {sessions.length > 0 && (
        <section className="typeline">
          <label className="typeline-label" htmlFor="heard-code">
            Kode yang dibacakan pemilik · {open.length} tiket terbuka untuk share yang kamu pegang
          </label>
          <input
            id="heard-code"
            className="typeline-input"
            data-ui
            placeholder="XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            value={heard}
            onChange={(event) => setHeard(event.target.value)}
          />
          <div className="typeline-answer">
            {typed.length < 9 && <p className="hint">Ketik sembilan karakter, termasuk tanda hubung. Daftar kode tidak pernah ditampilkan.</p>}
            {typed.length === 9 && match.length === 0 && (
              <p className="error-box">
                Tidak ada tiket dengan kode itu. Jangan setujui apa pun: minta pemilik membacakan ulang kodenya.
              </p>
            )}
            {match.map(({ ticket, holders }) => (
              <div className="ticket" data-ui key={ticket.ticketId}>
                <div className="ticket-head">
                  <strong>
                    Tiket {ticket.code} · request #{ticket.requestId}
                  </strong>
                  <span className={`ticket-state ${ticket.ready ? 'ticket-ready' : ''}`}>
                    {ticket.ready ? 'siap' : `${ticket.approvals.length}/${ticket.threshold} setuju`}
                  </span>
                </div>
                <dl className="app-facts">
                  <dt>DID hash</dt>
                  <dd><Hash value={ticket.didHash} head={10} tail={6} /></dd>
                  <dt>dibuat</dt>
                  <dd>{new Date(ticket.createdAt).toLocaleString('id-ID')}</dd>
                </dl>
                <div className="app-actions">
                  {holders.map((session) => {
                    const done = ticket.approvals.includes(session.id);
                    return (
                      <button
                        key={session.id}
                        className={`app-btn ${done ? 'app-btn-done' : 'app-btn-main'}`}
                        disabled={done || busy !== null}
                        onClick={() => approve(session, ticket)}
                      >
                        {done ? `${session.label} ✓` : `Setujui sebagai ${session.label}`} {/* taste-skill-ignore: e2e selector */}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
