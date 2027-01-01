import { useEffect, useState, type ReactNode } from 'react';

export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="prop">
    <span>{label}</span>
    {children}
  </label>
);

/** A number that takes effect on Enter, on leaving the field, or with the arrow keys. */
export function NumberField(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  set: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const use = (text: string) => {
    setTyped(null);
    const n = Number(text.replace(/,/g, ''));
    if (text.trim() && Number.isFinite(n)) p.set(Math.min(p.max, Math.max(p.min, n)));
  };
  return (
    <Row label={p.label}>
      <span className="with-unit">
        <input
          inputMode="decimal"
          disabled={p.disabled}
          value={typed ?? String(Math.round(p.value * 100) / 100)}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={(e) => typed !== null && use(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            use(String(Number(typed ?? p.value) + by * (p.step ?? 1) * (e.shiftKey ? 10 : 1)));
          }}
        />
        {p.unit && <i>{p.unit}</i>}
      </span>
    </Row>
  );
}

const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;
export const toHex = (text: string): string | null => {
  const m = text.trim().match(HEX)?.[1];
  if (!m) return null;
  return '#' + (m.length === 3 ? [...m].map((c) => c + c).join('') : m).toLowerCase();
};

export function ColourInput(p: { label: string; value: string; disabled?: boolean; set: (value: string) => void }) {
  const [typed, setTyped] = useState(p.value);
  useEffect(() => setTyped(p.value), [p.value]);
  const use = () => {
    const hex = toHex(typed);
    if (hex && hex !== p.value) p.set(hex);
    else setTyped(p.value);
  };
  return (
    <span className="colour">
      <input
        type="color"
        aria-label={`${p.label}, picker`}
        disabled={p.disabled}
        value={p.value}
        onChange={(e) => p.set(e.target.value)}
      />
      <input
        className="hex"
        aria-label={p.label}
        disabled={p.disabled}
        value={typed}
        spellCheck={false}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={use}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </span>
  );
}
