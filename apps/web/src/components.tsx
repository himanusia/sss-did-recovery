import { useState, type ReactNode } from 'react';

export function CheckMark({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
      <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function short(value: string, head = 8, tail = 6): string {
  if (!value) return '';
  if (value.length <= head + tail + 2) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/** A machine value; click copies the full value. */
export function Hash({ value, head = 10, tail = 6 }: { value: string; head?: number; tail?: number }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="muted">—</span>;
  return (
    <button
      type="button"
      className="hash"
      title={`${value} (klik untuk menyalin)`}
      aria-label={`Salin ${value}`}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1200);
      }}
    >
      <code translate="no">{short(value, head, tail)}</code>
      {copied && <span className="hash-copied" aria-live="polite">tersalin</span>}
    </button>
  );
}

type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent';

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

/** A white sheet on the ground. The only container. */
export function Sheet({
  title,
  aside,
  children,
  className = '',
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`sheet ${className}`}>
      {(title || aside) && (
        <header className="sheet-head">
          {title && <h2>{title}</h2>}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHead({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="pagehead">
      <div className="pagehead-text">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="pagehead-actions">{actions}</div>}
    </header>
  );
}

export function Flash({ tone = 'warn', children, actions }: { tone?: 'warn' | 'danger' | 'ok'; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`flash flash-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <div className="flash-body">{children}</div>
      {actions && <div className="flash-actions">{actions}</div>}
    </div>
  );
}

export function Props({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="props">
      {rows.map(([label, value], index) => (
        <div className="props-row" key={index}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The guardian copies: one carbonless sheet per guardian, always the   */
/* same colour for the same guardian, across every screen.             */
/* ------------------------------------------------------------------ */

const COPY_NAMES = ['putih', 'merah', 'kuning', 'hijau', 'biru'];

export function guardianIndex(id: string): number {
  return Math.max(1, Number(id.replace(/\D/g, '')) || 1);
}

export type CopyState = 'sealed' | 'back' | 'waiting' | 'blank';

export function Copies({
  n,
  state,
  note,
  label = 'Guardian',
}: {
  n: number;
  state: (index: number) => CopyState;
  note?: (index: number) => ReactNode;
  label?: string;
}) {
  return (
    <ol className="copies" style={{ ['--n' as string]: n }}>
      {Array.from({ length: n }, (_, i) => i + 1).map((index) => {
        const s = state(index);
        return (
          <li key={index} className={`copy copy-${index} copy-${s}`}>
            <span className="copy-sheet">lembar {COPY_NAMES[index - 1]}</span>
            <strong>
              {label} {index}
            </strong>
            <span className="copy-state">
              {s === 'back' && <CheckMark size={14} />}
              {note ? note(index) : COPY_STATE[s]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const COPY_STATE: Record<CopyState, string> = {
  sealed: 'tersegel',
  back: 'kembali',
  waiting: 'menunggu',
  blank: 'belum dibuat',
};

export function GuardianDot({ id }: { id: string }) {
  return <span className={`gdot copy-${guardianIndex(id)}`} aria-hidden="true" />;
}

export type StepStatus = 'idle' | 'active' | 'done' | 'error';

export function StepList({
  steps,
  current,
  errorAt,
}: {
  steps: { id: string; label: string; detail: string }[];
  current: string | null;
  errorAt: string | null;
}) {
  const currentIndex = current ? steps.findIndex((step) => step.id === current) : -1;
  return (
    <ol className="steps">
      {steps.map((step, index) => {
        let status: StepStatus = 'idle';
        if (errorAt === step.id) status = 'error';
        else if (currentIndex > index) status = 'done';
        else if (current === step.id) status = 'active';
        return (
          <li className={`step step-${status}`} key={step.id}>
            <span className="step-mark" aria-hidden="true">
              {status === 'done' ? <CheckMark size={11} /> : null}
            </span>
            <span className="step-label">{step.label}</span>
            <span className="step-detail">{step.detail}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function Countdown({ from, to }: { from: number; to: number }) {
  const now = Date.now();
  const remaining = Math.max(0, to * 1000 - now);
  const total = Math.max(1, to * 1000 - from);
  const elapsed = Math.min(total, Math.max(0, now - from));
  return (
    <div className="countdown">
      <div className="countdown-row">
        <span>Timelock</span>
        <strong>{remaining === 0 ? 'selesai' : `${Math.ceil(remaining / 1000)} detik lagi`}</strong>
      </div>
      <div className="track-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((elapsed / total) * 100)}>
        <span style={{ transform: `scaleX(${Math.min(1, elapsed / total)})` }} />
      </div>
    </div>
  );
}
