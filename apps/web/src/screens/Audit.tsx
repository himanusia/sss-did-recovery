import { useEffect, useState } from 'react';
import { api, type AuditEvent } from '../api';
import type { Store } from '../identity';
import { Empty, Hash, Row, Rows, Stage, short } from '../components';

const LABELS: Record<AuditEvent['type'], { title: string; tone: 'ok' | 'warn' | 'danger' | 'accent' | 'neutral' }> = {
  registered: { title: 'DID terdaftar', tone: 'ok' },
  'recovery-initiated': { title: 'Permintaan pemulihan dibuka', tone: 'warn' },
  'recovery-cancelled': { title: 'Pemulihan dibatalkan', tone: 'neutral' },
  'recovery-executed': { title: 'Pemulihan dieksekusi', tone: 'accent' },
  'key-rotated': { title: 'Auth key dirotasi', tone: 'accent' },
  deactivated: { title: 'DID dinonaktifkan', tone: 'danger' },
};

function formatValue(key: string, value: string | number): string {
  if (/(At|After)$/.test(key) && typeof value === 'number') {
    return new Date(value * 1000).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  }
  return String(value);
}

function detailRows(event: AuditEvent): { label: string; value: string }[] {
  return Object.entries(event.data).map(([key, value]) => ({
    label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (char) => char.toUpperCase()),
    value: formatValue(key, value),
  }));
}

function fullTime(seconds: number | null): string {
  if (!seconds) return '—';
  return new Date(seconds * 1000).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'medium' });
}

export function AuditScreen({ store, health }: { store: Store; health: { chainId: number; registry: string } | null }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const identity = store.identity;

  async function load() {
    if (!identity) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api.audit(identity.did);
      setEvents(response.events);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.did, identity?.version]);

  if (!identity) {
    return (
      <Empty title="Belum ada identitas.">
        Audit trail dibaca langsung dari event registry. Terbitkan identitas dulu.
      </Empty>
    );
  }

  const list = events ?? [];
  const blocks = list.filter((event, index) => index === 0 || list[index - 1].txHash !== event.txHash);

  return (
    <div className="screen">
      <Stage
        title={events ? `${list.length} event, ${blocks.length} transaksi.` : 'Membaca event…'}
        lead={`Setiap perubahan pada identitas ini tercatat sebagai event di registry${health ? ` (chain ${health.chainId})` : ''}, bukan baris database. Urutan dan waktunya bisa diperiksa siapa pun yang membaca chain.`}
        work={
          <div className="blocks" data-ui>
            {blocks.length === 0 && <span className="blocks-empty">{error ?? 'Belum ada blok.'}</span>}
            {blocks.map((event) => {
              const meta = LABELS[event.type];
              return (
                <div key={event.txHash} className={`block block-${meta.tone}`} title={meta.title}>
                  <span className="block-number">#{event.blockNumber}</span>
                  <span className="block-title">{meta.title}</span>
                </div>
              );
            })}
          </div>
        }
      >
        <div className="actions">
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? 'Memuat…' : 'Muat ulang'}
          </button>
          {health && <span className="hint">registry {short(health.registry, 8, 6)}</span>}
        </div>
      </Stage>

      {error && <p className="error-box">{error}</p>}

      {list.length > 0 && (
        <Rows title="Audit trail">
          {list.map((event, index) => {
            const meta = LABELS[event.type];
            const sameTransaction = index > 0 && list[index - 1].txHash === event.txHash;
            return (
              <li key={`${event.txHash}-${event.logIndex}`} className="row row-event">
                <span className={`row-mark row-mark-${meta.tone}`} />
                <span className="row-name">
                  {meta.title}
                  <span className="row-note">
                    {sameTransaction ? 'transaksi yang sama dengan event di atas' : fullTime(event.timestamp)}
                    {!sameTransaction && <> · <Hash value={event.txHash} head={8} tail={6} /></>}
                  </span>
                  <span className="row-data">
                    {detailRows(event).map((row) => (
                      <span key={row.label}>
                        {row.label} <b>{short(row.value, 10, 6)}</b>
                      </span>
                    ))}
                  </span>
                </span>
                <span className="row-value">blok {event.blockNumber}</span>
              </li>
            );
          })}
        </Rows>
      )}

      <Rows title="Kenapa dicatat on-chain">
        <Row mark="none" name="Urutan bisa diperiksa" note="event memberi urutan dan bukti waktu untuk registrasi, pembatalan, dan rotasi" value="blok + log index" />
        <Row mark="none" name="Tanpa data pribadi" note="hanya hash DID, alamat publik, root share, dan versi" value="NFR-17" />
        <Row mark="none" name="Berlaku di semua aplikasi" note="semua aplikasi membaca dokumen yang sama" value="NFR-13" />
      </Rows>
    </div>
  );
}
