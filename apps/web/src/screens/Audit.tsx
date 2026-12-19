import { useEffect, useState } from 'react';
import { api, type AuditEvent } from '../api';
import type { Store } from '../identity';
import { Empty, Flash, Hash, PageHead, Pill, Sheet, short } from '../components';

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
    return <Empty title="Belum ada identitas">Riwayat dibaca langsung dari event registry.</Empty>;
  }

  const list = events ?? [];

  return (
    <>
      <PageHead
        title="Riwayat"
        description={`${list.length} event di chain${health ? ` ${health.chainId}` : ''}, dibaca dari registry.`}
        actions={
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? 'Memuat…' : 'Muat ulang'}
          </button>
        }
      />
      {error && <Flash tone="danger">{error}</Flash>}
      <Sheet>
        {list.length === 0 ? (
          <p className="note">{events ? 'Belum ada event.' : 'Memuat event…'}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Waktu</th>
                <th>Transaksi</th>
                <th className="num">Blok</th>
              </tr>
            </thead>
            <tbody>
              {list.map((event, index) => {
                const meta = LABELS[event.type];
                const same = index > 0 && list[index - 1].txHash === event.txHash;
                return (
                  <tr key={`${event.txHash}-${event.logIndex}`}>
                    <td>
                      <Pill tone={meta.tone}>{meta.title}</Pill>
                      <div className="row-data">
                        {detailRows(event)
                          .slice(0, 3)
                          .map((row) => (
                            <span key={row.label}>
                              {row.label} <code>{/^0x[0-9a-fA-F]{12,}$/.test(row.value) ? short(row.value, 8, 4) : row.value}</code>
                            </span>
                          ))}
                      </div>
                    </td>
                    <td className="nowrap">{same ? <span className="muted">—</span> : fullTime(event.timestamp)}</td>
                    <td>{same ? <span className="muted">transaksi sama</span> : <Hash value={event.txHash} head={8} tail={6} />}</td>
                    <td className="num">
                      <code>{event.blockNumber}</code>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Sheet>
    </>
  );
}
