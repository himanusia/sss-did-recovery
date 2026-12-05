import { useMemo, useState, type ReactNode } from 'react';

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

/** A machine value in monospace; click copies the full value. */
export function Hash({ value, head = 10, tail = 6 }: { value: string; head?: number; tail?: number }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="fg-muted">—</span>;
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
      <span className="hash-copy" aria-live="polite">{copied ? 'tersalin' : ''}</span>
    </button>
  );
}

type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent' | 'done';

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

/** Bordered pane with a header strip, the console's one container. */
export function Box({
  title,
  meta,
  actions,
  children,
  className = '',
  flush = false,
  footer,
}: {
  title?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  flush?: boolean;
  footer?: ReactNode;
}) {
  return (
    <section className={`box ${className}`}>
      {(title || actions) && (
        <header className="box-header">
          <div className="box-title">
            {title && <h2>{title}</h2>}
            {meta && <span className="box-meta">{meta}</span>}
          </div>
          {actions && <div className="box-actions">{actions}</div>}
        </header>
      )}
      {children !== undefined && <div className={flush ? 'box-body box-flush' : 'box-body'}>{children}</div>}
      {footer && <footer className="box-footer">{footer}</footer>}
    </section>
  );
}

export function Flash({ tone = 'accent', children, actions }: { tone?: 'accent' | 'warn' | 'danger' | 'ok'; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`flash flash-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <div className="flash-body">{children}</div>
      {actions && <div className="flash-actions">{actions}</div>}
    </div>
  );
}

/** Two-column property table: label on the left, value on the right. */
export function Props({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <table className="props">
      <tbody>
        {rows.map(([label, value], index) => (
          <tr key={index}>
            <th scope="row">{label}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PageHead({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="pagehead-actions">{actions}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="blankslate">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

export type StepStatus = 'idle' | 'active' | 'done' | 'error';

export function StepList({
  steps,
  current,
  errorAt,
  allDone = false,
}: {
  steps: { id: string; label: string; detail: string }[];
  current: string | null;
  errorAt: string | null;
  allDone?: boolean;
}) {
  const currentIndex = current ? steps.findIndex((step) => step.id === current) : -1;
  return (
    <ol className="steps">
      {steps.map((step, index) => {
        let status: StepStatus = allDone ? 'done' : 'idle';
        if (errorAt === step.id) status = 'error';
        else if (currentIndex > index) status = 'done';
        else if (current === step.id) status = 'active';
        return (
          <li className={`step step-${status}`} key={step.id}>
            <span className="step-mark" aria-hidden="true">
              {status === 'done' ? <CheckMark size={12} /> : index + 1}
            </span>
            <span className="step-label">{step.label}</span>
            <span className="step-detail">{step.detail}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Horizontal progress for a multi-stage process. */
export function Track({ stages }: { stages: { label: string; note?: ReactNode; state: 'done' | 'active' | 'idle' | 'error' }[] }) {
  return (
    <ol className="track">
      {stages.map((stage, index) => (
        <li key={stage.label} className={`track-item track-${stage.state}`}>
          <span className="track-mark" aria-hidden="true">
            {stage.state === 'done' ? <CheckMark size={12} /> : index + 1}
          </span>
          <span className="track-label">{stage.label}</span>
          {stage.note && <span className="track-note">{stage.note}</span>}
        </li>
      ))}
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
        <strong className="tnum">{remaining === 0 ? 'selesai' : `${Math.ceil(remaining / 1000)} s lagi`}</strong>
      </div>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((elapsed / total) * 100)}>
        <span style={{ transform: `scaleX(${Math.min(1, elapsed / total)})` }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shamir plot: the secret is f(0), every share is a point. With fewer */
/* than k points many curves fit; with k there is exactly one.         */
/* ------------------------------------------------------------------ */

type Point = [number, number];

function lagrange(points: Point[], x: number): number {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    let term = points[i][1];
    for (let j = 0; j < points.length; j++) {
      if (i !== j) term *= (x - points[j][0]) / (points[i][0] - points[j][0]);
    }
    total += term;
  }
  return total;
}

// Illustrative polynomial of degree k-1 with f(0) = SECRET. The real secret is
// a 256-bit scalar and is never shown anywhere.
const SECRET = 2;
const COEFFICIENTS: Record<number, number[]> = {
  2: [SECRET, 1.3],
  3: [SECRET, 4.2, -0.75],
  4: [SECRET, 6.5, -2.1, 0.22],
};
function truePoint(k: number, x: number): number {
  return (COEFFICIENTS[k] ?? COEFFICIENTS[3]).reduce((sum, c, power) => sum + c * x ** power, 0);
}

export function ShamirPlot({
  n,
  k,
  held,
  onToggle,
  sealed = false,
  labels,
}: {
  n: number;
  k: number;
  held: number[];
  onToggle?: (x: number) => void;
  sealed?: boolean;
  labels?: string[];
}) {
  const W = 560;
  const H = 240;
  const pad = { l: 40, r: 16, t: 16, b: 34 };
  const xs = Array.from({ length: n }, (_, index) => index + 1);
  const points: Point[] = xs.map((x) => [x, truePoint(k, x)]);
  const known: Point[] = points.filter(([x]) => held.includes(x));
  const solved = known.length >= k;

  const ys = points.map(([, y]) => y).concat([SECRET, 0]);
  const yMin = Math.min(...ys) - 2;
  const yMax = Math.max(...ys) + 2;
  const sx = (x: number) => pad.l + (x / (n + 0.6)) * (W - pad.l - pad.r);
  const sy = (y: number) => pad.t + (1 - (y - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);

  const path = (through: Point[]) => {
    let d = '';
    for (let step = 0; step <= 100; step++) {
      const x = (step / 100) * (n + 0.6);
      const y = Math.max(yMin - 40, Math.min(yMax + 40, lagrange(through, x)));
      d += `${step === 0 ? 'M' : 'L'}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`;
    }
    return d;
  };

  const knownKey = known.map(([x]) => x).join(',');
  const candidates = useMemo(() => {
    if (solved || known.length === 0) return [];
    return [-5, -2.5, 3, 6, 9, 12].map((offset) => path([[0, SECRET + offset], ...known]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solved, knownKey, n, k]);

  const clip = `plot-clip-${n}-${k}-${sealed ? 's' : 'o'}`;

  return (
    <svg className="plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Kurva Shamir ${k}-dari-${n}, ${known.length} share terkumpul`}>
      <defs>
        <clipPath id={clip}>
          <rect x={sx(0)} y={pad.t} width={W - pad.r - sx(0)} height={H - pad.b - pad.t} />
        </clipPath>
      </defs>
      <line className="plot-axis" x1={sx(0)} y1={pad.t} x2={sx(0)} y2={H - pad.b} />
      <line className="plot-axis" x1={sx(0)} y1={H - pad.b} x2={W - pad.r} y2={H - pad.b} />
      <text className="plot-tick" x={sx(0)} y={H - pad.b + 20} textAnchor="middle">0</text>
      {xs.map((x) => (
        <text key={x} className="plot-tick" x={sx(x)} y={H - pad.b + 20} textAnchor="middle">
          {labels?.[x - 1] ?? `x=${x}`}
        </text>
      ))}
      <g clipPath={`url(#${clip})`}>
        {candidates.map((d, index) => (
          <path key={index} className="plot-candidate" d={d} />
        ))}
        {solved && <path className="plot-curve" d={path(known.slice(0, k))} />}
      </g>
      <circle className={`plot-secret ${solved ? 'plot-secret-found' : ''}`} cx={sx(0)} cy={sy(SECRET)} r={7} />
      <text className="plot-label" x={sx(0) + 12} y={sy(SECRET) + 22}>
        {solved ? 'f(0) = secret, ditemukan' : 'f(0) = secret'}
      </text>
      {points.map(([x, y]) => {
        const isHeld = held.includes(x);
        return (
          <g
            key={x}
            className={`plot-share ${isHeld ? 'plot-share-held' : ''} ${sealed ? 'plot-share-sealed' : ''}`}
            transform={`translate(${sx(x)} ${sy(y)})`}
            onClick={onToggle ? () => onToggle(x) : undefined}
            role={onToggle ? 'button' : undefined}
            tabIndex={onToggle ? 0 : undefined}
            aria-pressed={onToggle ? isHeld : undefined}
            aria-label={onToggle ? `Share ${x}` : undefined}
            onKeyDown={
              onToggle
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onToggle(x);
                    }
                  }
                : undefined
            }
          >
            {onToggle && <circle r={16} className="plot-hit" />}
            {sealed ? <rect x={-6} y={-5} width={12} height={10} rx={1.5} /> : <circle r={5.5} />}
          </g>
        );
      })}
    </svg>
  );
}

export function plotCaption(k: number, count: number) {
  if (count >= k) return `${count} share terkumpul: hanya satu kurva derajat ${k - 1} yang lewat, jadi f(0) pasti.`;
  if (count === 0) return `Belum ada share. Butuh ${k} titik untuk menentukan kurva derajat ${k - 1}.`;
  return `${count} dari ${k} share: banyak kurva masih lewat semua titik ini, f(0) bisa berapa saja.`;
}
