import { useEffect, useState } from 'react';
import { api, type AuditEvent } from '../api';
import type { Store } from '../identity';
import { Box, Empty, Flash, Hash, PageHead, Pill, short } from '../components';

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
      <Empty title="Belum ada identitas">
        Audit trail dibaca langsung dari event registry. Terbitkan identitas dulu.
      </Empty>
    );
  }

  const list = events ?? [];
  const txCount = new Set(list.map((event) => event.txHash)).size;

  return (
    <>
      <PageHead
        title="Audit trail"
        description={`Event registry untuk DID ini${health ? ` di chain ${health.chainId}` : ''}. Urutan dan waktunya bisa diperiksa siapa pun yang membaca chain.`}
        actions={
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? 'Memuat…' : 'Muat ulang'}
          </button>
        }
      />
      {error && <Flash tone="danger">{error}</Flash>}
      <Box title={events ? `${list.length} event · ${txCount} transaksi` : 'Memuat event…'} meta={health ? <span>registry <code>{short(health.registry, 8, 6)}</code></span> : undefined} flush>
        {list.length === 0 ? (
          <p className="box-empty">{events ? 'Belum ada event.' : 'Memuat…'}</p>
        ) : (
          <table className="table table-audit">
            <thead>
              <tr>
                <th className="num">Blok</th>
                <th>Event</th>
                <th>Waktu</th>
                <th>Transaksi</th>
                <th>Data</th>
              </tr>
            </thead>
            <tbody>
              {list.map((event, index) => {
                const meta = LABELS[event.type];
                const sameTransaction = index > 0 && list[index - 1].txHash === event.txHash;
                return (
                  <tr key={`${event.txHash}-${event.logIndex}`}>
                    <td className="num">
                      <code>{event.blockNumber}</code>
                    </td>
                    <td>
                      <Pill tone={meta.tone}>{meta.title}</Pill>
                    </td>
                    <td className="nowrap">{sameTransaction ? <span className="fg-muted">transaksi sama</span> : fullTime(event.timestamp)}</td>
                    <td>{sameTransaction ? <span className="fg-muted">↑</span> : <Hash value={event.txHash} head={8} tail={6} />}</td>
                    <td className="data">
                      {detailRows(event).map((row) => (
                        <span key={row.label}>
                          <span className="fg-muted">{row.label}</span> <code>{short(row.value, 8, 6)}</code>
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Box>
    </>
  );
}
