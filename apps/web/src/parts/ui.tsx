import type { ReactNode } from 'react';
import type { ApiError } from '../api';
import { T, type Tone } from '../text';

export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`pill ${tone}`}>{children}</span>
);

/** A Marathi and English name pair, each marked with its language for screen readers. */
export function Names({ mr, en }: { mr: string; en: string }) {
  if (!mr && !en) return <span className="quiet">{T.noName}</span>;
  return (
    <span className="names">
      {mr && <span lang="mr">{mr}</span>}
      {en && <span lang="en">{en}</span>}
    </span>
  );
}

export function Problem({ error, retry }: { error?: ApiError | null; retry?: () => void }) {
  if (!error) return null;
  return (
    <div className="note red" role="alert">
      {error.message} {retry && <button onClick={retry}>{T.tryAgain}</button>}
    </div>
  );
}

export function Field(p: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{p.label}</span>
      {p.children}
      {p.hint && <small>{p.hint}</small>}
      {p.error && <small className="bad">{p.error}</small>}
    </label>
  );
}

const SIZE = 50;
export function Pager({ page, total, go }: { page: number; total: number; go: (page: number) => void }) {
  if (total <= SIZE) return null;
  const last = Math.ceil(total / SIZE);
  return (
    <nav className="pager" aria-label="Pages">
      <button disabled={page <= 1} onClick={() => go(page - 1)}>
        {T.previous}
      </button>
      <span>
        Page {page} of {last}
      </span>
      <button disabled={page >= last} onClick={() => go(page + 1)}>
        {T.next}
      </button>
    </nav>
  );
}
