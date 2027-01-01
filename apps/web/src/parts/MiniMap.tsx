import { useId } from 'react';
import { sampleScene } from '@darsh/engine/sample';
import type { Nearby } from '../api';

// The small map uses the colours of the Light style, so it looks like the maps it feeds.
const C = sampleScene().styles[0].colors;
const ROAD: Record<number, [string, number]> = {
  1: [C.mainroad, 11],
  2: [C.midroad, 8],
  3: [C.streets, 6],
  4: [C.paths, 2.5],
};
const ORDER = ['parks', 'water', 'buildings', 'streets', 'metro', 'places'];
type Lines = number[][][];

const path = (lines: Lines) =>
  lines.map((line) => line.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${-y}`).join('')).join('');
const closed = (line: number[][]) =>
  line.length > 3 && line[0][0] === line.at(-1)![0] && line[0][1] === line.at(-1)![1];
const isPoint = (lines?: Lines) => lines?.length === 1 && lines[0].length === 1;

/** Shows one record in the middle, with what the register already has around it. North is up. */
export function MiniMap(p: { label: string; nearby: Nearby[]; before?: Lines; after?: Lines }) {
  const clip = useId();
  const all = [...(p.before ?? []), ...(p.after ?? [])].flat();
  const reach = Math.max(...all.map(([x, y]) => Math.max(Math.abs(x) * 0.62, Math.abs(y))), 0);
  const h = Math.min(Math.max(90, reach * 1.25), 5000);
  const w = h * 1.5;
  const k = h / 90; // keeps marks the same size on screen at every zoom
  const shown = [...p.nearby].sort(
    (a, b) => ORDER.indexOf(a.layer) - ORDER.indexOf(b.layer) || (b.level ?? 0) - (a.level ?? 0),
  );
  const mark = (lines: Lines | undefined, old: boolean) => {
    if (!lines?.length) return null;
    if (isPoint(lines)) {
      const [x, y] = lines[0][0];
      return <circle cx={x} cy={-y} r={5 * k} className={old ? 'old' : 'new'} strokeWidth={1.6 * k} />;
    }
    return <path d={path(lines)} className={old ? 'old line' : 'new line'} strokeWidth={(old ? 2 : 2.6) * k} />;
  };
  return (
    <svg className="minimap" viewBox={`${-w} ${-h} ${2 * w} ${2 * h}`} role="img" aria-label={p.label}>
      <clipPath id={clip}>
        <rect x={-w} y={-h} width={2 * w} height={2 * h} />
      </clipPath>
      <rect x={-w} y={-h} width={2 * w} height={2 * h} fill={C.ground} />
      <g clipPath={`url(#${clip})`} strokeLinejoin="round" strokeLinecap="round">
        {shown.map((n) => {
          if (n.layer === 'places') {
            const [x, y] = n.lines[0][0];
            return (
              <g key={n.uid} className="place" fontSize={6 * k}>
                <circle cx={x} cy={-y} r={2.4 * k} fill={C[n.type ?? ''] ?? C.accent} stroke="#fff" strokeWidth={k} />
                <text x={x + 4 * k} y={-y + 2 * k} strokeWidth={1.6 * k}>
                  {n.name_mr || n.name_en}
                </text>
              </g>
            );
          }
          const d = path(n.lines);
          if (n.layer === 'streets') {
            const [stroke, width] = ROAD[n.level ?? 3];
            return <path key={n.uid} d={d} fill="none" stroke={stroke} strokeWidth={width} />;
          }
          if (n.layer === 'metro') {
            return <path key={n.uid} d={d} fill="none" stroke={C.metroline} strokeWidth={4} strokeDasharray="12 5" />;
          }
          return n.lines.every(closed) ? (
            <path key={n.uid} d={d} fill={C[n.layer]} fillRule="evenodd" />
          ) : (
            <path key={n.uid} d={d} fill="none" stroke={C[n.layer]} strokeWidth={14} />
          );
        })}
        {mark(p.before, true)}
        {isPoint(p.before) && isPoint(p.after) && (
          <path d={path([[p.before![0][0], p.after![0][0]]])} className="old line" strokeWidth={1.2 * k} />
        )}
        {mark(p.after, false)}
      </g>
    </svg>
  );
}
