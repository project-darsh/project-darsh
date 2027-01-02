import {
  LOCATION_TYPES,
  mapLayers,
  walk,
  type FrameLayer,
  type Layer,
  type NewCanvas,
  type ShapeForm,
  type SheetSource,
} from '@darsh/engine';
import type { LocationType } from '../api';
import { newId } from './layers';
import { SHAPES } from './SignParts';

const SHEET: [SheetSource, string][] = [
  ['here', 'You are here'],
  ['north', 'North arrow'],
  ['scale', 'Scale bar'],
  ['key', 'Key'],
  ['qr', 'QR code'],
  ['credit', 'Data credit'],
  ['version', 'Version line'],
  ['mark', 'Sign ID and copyright'],
];

/** Lists what can be added. Base map layers and sheet items that are already there are left out. */
export function AddMenu(p: {
  canvas: NewCanvas;
  frame?: FrameLayer;
  types: LocationType[];
  counts: Map<string, number>;
  add: (layer: Layer, inFrame: boolean) => void;
  close: () => void;
}) {
  const fresh = (l: Layer): Layer => ({ ...l, id: newId(l.kind) });
  const there = new Set<string>();
  walk(p.canvas.layers, (l, frame) => {
    if (l.kind === 'sheet') there.add(l.src);
    if (frame === p.frame && (l.kind === 'base' || l.kind === 'names')) there.add(l.kind === 'names' ? 'names' : l.src);
  });
  const base = mapLayers('new', [], true).filter((l) => !there.has(l.kind === 'names' ? 'names' : (l as { src: string }).src)); // prettier-ignore
  const sheet = SHEET.filter(([src]) => !there.has(src));
  const item = (key: string, name: string, run: () => void, note?: string) => (
    <li key={key}>
      <button
        onClick={() => {
          run();
          p.close();
        }}
      >
        <span className="grow">{name}</span>
        {note && <small>{note}</small>}
      </button>
    </li>
  );
  const drawn = Math.max(5, Math.round(Math.min(p.canvas.w, p.canvas.h) / 8));
  const common = { locked: false, hidden: false };
  const middle = { x: Math.round(p.canvas.w / 2), y: Math.round(p.canvas.h / 2) };
  return (
    <div className="menu" role="group" aria-label="Add layer" onKeyDown={(e) => e.key === 'Escape' && p.close()}>
      {p.frame && (
        <>
          <h3>Locations in {p.frame.name}</h3>
          <ul>
            {p.types.map((t) =>
              item(
                t.code,
                LOCATION_TYPES[t.code] ?? t.name,
                () =>
                  p.add(
                    {
                      id: newId('loc'),
                      name: LOCATION_TYPES[t.code] ?? t.name,
                      kind: 'loc',
                      src: t.code,
                      locked: false,
                      hidden: false,
                    },
                    true,
                  ),
                `${p.counts.get(t.code) ?? 0} here`,
              ),
            )}
          </ul>
          {base.length > 0 && <h3>Base map</h3>}
          <ul>{base.map((l) => item(l.id, l.name, () => p.add(fresh(l), true)))}</ul>
        </>
      )}
      <h3>On the sheet</h3>
      <ul>
        {item('text', 'Text', () =>
          p.add(
            {
              id: newId('text'),
              name: 'Text',
              kind: 'text',
              text: 'New text',
              ...middle,
              size: 24,
              locked: false,
              hidden: false,
            },
            false,
          ),
        )}
        {item('directions', 'Direction list', () =>
          p.add(
            {
              id: newId('directions'),
              name: 'Directions',
              kind: 'directions',
              x: Math.round(p.canvas.w * 0.1),
              y: middle.y,
              w: Math.round(p.canvas.w * 0.8),
              size: Math.max(12, drawn),
              rows: [{ id: newId('row'), arrow: 'ahead', names: {} }],
              ...common,
            },
            false,
          ),
        )}
        {item('badge', 'Number badge', () =>
          p.add(
            {
              id: newId('badge'),
              name: 'Badge',
              kind: 'badge',
              text: '1',
              form: 'round',
              ...middle,
              size: drawn,
              ...common,
            },
            false,
          ),
        )}
        {sheet.map(([src, name]) =>
          item(src, name, () =>
            p.add({ id: newId(src), name, kind: 'sheet', src, ...middle, locked: false, hidden: false }, false),
          ),
        )}
      </ul>
      <h3>Shapes</h3>
      <ul>
        {(Object.entries(SHAPES) as [ShapeForm, string][]).map(([form, name]) =>
          item(form, name, () =>
            p.add(
              {
                id: newId('shape'),
                name,
                kind: 'shape',
                form,
                ...middle,
                w: drawn * (form === 'line' || form === 'arrow' ? 2 : 1),
                h: form === 'line' ? 2 : drawn,
                ...common,
              },
              false,
            ),
          ),
        )}
      </ul>
    </div>
  );
}
