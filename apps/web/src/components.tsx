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

/** A machine value (address, hash, token). Click copies the full value. */
export function Hash({ value, head = 10, tail = 6 }: { value: string; head?: number; tail?: number; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="hash"
      title={`${value} — klik untuk menyalin`}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1200);
      }}
    >
      <span className="hash-value">{short(value, head, tail)}</span>
      {copied && <span className="hash-copy">tersalin</span>}
    </button>
  );
}

export function Pill({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'accent'; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

/**
 * The page composition: a statement with its action on the left (5 parts),
 * the working fragment on the right (7 parts).
 */
export function Stage({
  title,
  lead,
  children,
  work,
  tone,
  level = 1,
}: {
  level?: 1 | 2;
  title: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
  work?: ReactNode;
  tone?: 'danger' | 'ok';
}) {
  return (
    <section className={`stage stage-l${level} ${tone ? `stage-${tone}` : ''}`}>
      <div className="stage-copy">
        {level === 1 ? <h1>{title}</h1> : <h2>{title}</h2>}
        {lead && <p className="lead">{lead}</p>}
        {children}
      </div>
      {work && <div className="stage-work">{work}</div>}
    </section>
  );
}

/** Two-ended rows in one narrow column: name on the left, value on the right. */
export function Rows({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rows">
      {title && <h2>{title}</h2>}
      <ul>{children}</ul>
    </section>
  );
}

export function Row({
  name,
  note,
  value,
  mark,
}: {
  name: ReactNode;
  note?: ReactNode;
  value?: ReactNode;
  mark?: 'ok' | 'off' | 'warn' | 'accent' | 'check' | 'none';
}) {
  return (
    <li className="row">
      {mark && mark !== 'none' && (
        <span className={`row-mark row-mark-${mark}`}>{mark === 'check' ? <CheckMark size={14} /> : null}</span>
      )}
      <span className="row-name">
        {name}
        {note && <span className="row-note">{note}</span>}
      </span>
      {value !== undefined && <span className="row-value">{value}</span>}
    </li>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <Stage title={title} lead={children} />;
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
            <span className="step-mark">{status === 'done' ? <CheckMark size={13} /> : null}</span>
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
  const seconds = Math.ceil(remaining / 1000);
  return (
    <div className="countdown">
      <span className="countdown-value">{remaining === 0 ? 'selesai' : `${seconds} s`}</span>
      <span className="countdown-label">sisa timelock</span>
      <div className="meter" data-ui>
        <span style={{ transform: `scaleX(${Math.min(1, elapsed / total)})` }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The Shamir plot: the secret is f(0), every guardian's share is a    */
/* point on the curve. With fewer than k points many curves still fit; */
/* with k points there is exactly one, and f(0) falls out.             */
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

// A fixed illustrative polynomial of degree k-1 with f(0) = SECRET. The real
// secret is a 256-bit scalar and is never shown anywhere.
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
  caption,
  sealed = false,
  labels,
}: {
  n: number;
  k: number;
  held: number[];
  onToggle?: (x: number) => void;
  caption?: ReactNode;
  sealed?: boolean;
  labels?: string[];
}) {
  const W = 640;
  const H = 360;
  const pad = { l: 56, r: 28, t: 28, b: 52 };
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
    for (let step = 0; step <= 120; step++) {
      const x = (step / 120) * (n + 0.6);
      const y = Math.max(yMin - 40, Math.min(yMax + 40, lagrange(through, x)));
      d += `${step === 0 ? 'M' : 'L'}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`;
    }
    return d;
  };

  // With fewer than k shares, every candidate f(0) gives a curve that still
  // passes through every known point: the shares say nothing about the secret.
  const candidates = useMemo(() => {
    if (solved) return [];
    if (known.length === 0) return [];
    const spread = [-5, -2.5, 3, 6, 9, 12];
    return spread.map((offset) => path([[0, SECRET + offset], ...known]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solved, known.map(([x]) => x).join(','), n, k]);

  return (
    <figure className="plot" data-ui>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Kurva Shamir ${k}-dari-${n}, ${known.length} share terkumpul`}>
        <defs>
          <clipPath id={`plot-clip-${n}-${k}`}>
            <rect x={sx(0)} y={pad.t - 8} width={W - pad.r - sx(0)} height={H - pad.b - pad.t + 8} />
          </clipPath>
        </defs>
        <line className="plot-axis" x1={sx(0)} y1={pad.t - 8} x2={sx(0)} y2={H - pad.b} />
        <line className="plot-axis" x1={sx(0)} y1={H - pad.b} x2={W - pad.r} y2={H - pad.b} />
        {xs.map((x) => (
          <text key={x} className="plot-tick" x={sx(x)} y={H - pad.b + 22} textAnchor="middle">
            {labels?.[x - 1] ?? `x=${x}`}
          </text>
        ))}
        <text className="plot-tick" x={sx(0)} y={H - pad.b + 22} textAnchor="middle">0</text>

        <g clipPath={`url(#plot-clip-${n}-${k})`}>
          {candidates.map((d, index) => (
            <path key={index} className="plot-candidate" d={d} />
          ))}
          {solved && <path className="plot-curve" d={path(known.slice(0, k))} />}
        </g>

        <circle className={`plot-secret ${solved ? 'plot-secret-found' : ''}`} cx={sx(0)} cy={sy(SECRET)} r={11} />
        <text className="plot-secret-label" x={sx(0) + 20} y={sy(SECRET) + 34}>
          {solved ? 'f(0) ditemukan' : 'f(0) = secret, belum diketahui'}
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
              <circle r={onToggle ? 22 : 0} className="plot-hit" />
              {sealed ? <rect x={-9} y={-7} width={18} height={14} rx={2} /> : <circle r={8} />}
            </g>
          );
        })}
      </svg>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export function plotCaption(k: number, count: number) {
  if (count >= k) return `${count} share terkumpul: hanya satu kurva derajat ${k - 1} yang lewat, jadi f(0) pasti.`;
  if (count === 0) return `Belum ada share. Butuh ${k} titik untuk menentukan kurva derajat ${k - 1}.`;
  return `${count} dari ${k} share: banyak kurva masih lewat semua titik ini, f(0) bisa berapa saja.`;
}
