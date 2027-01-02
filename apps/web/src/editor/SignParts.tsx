import {
  LOCATION_TYPES,
  languagesOf,
  type Arrow,
  type BadgeLayer,
  type Canvas,
  type Direction,
  type DirectionLayer,
  type MapData,
  type Scene,
  type ShapeForm,
  type ShapeLayer,
} from '@darsh/engine';
import { wordStyle } from '../languages';
import { PlacePicker } from '../parts/PlacePicker';
import { NumberField, Row } from './fields';
import { newId } from './layers';
import { shownName } from './WordFields';

type Set = (label: string, changes: object, key?: string) => void;
interface Part<L> {
  layer: L;
  set: Set;
  fixed: boolean;
}

export const SHAPES: Record<ShapeForm, string> = {
  rect: 'Rectangle',
  round: 'Rounded rectangle',
  circle: 'Circle',
  triangle: 'Triangle',
  octagon: 'Octagon',
  line: 'Line',
  arrow: 'Arrow',
};
const ARROWS: [Arrow, string][] = [
  ['ahead', '↑ Ahead'],
  ['ahead-right', '↗ Ahead on the right'],
  ['right', '→ Right'],
  ['back-right', '↘ Back on the right'],
  ['back', '↓ Back'],
  ['back-left', '↙ Back on the left'],
  ['left', '← Left'],
  ['ahead-left', '↖ Ahead on the left'],
];

export function Shape({ layer: l, set, fixed, chooseSymbol }: Part<ShapeLayer> & { chooseSymbol: () => void }) {
  const length = (label: string, key: 'w' | 'h') => (
    <NumberField label={label} unit="mm" min={0.5} max={5000} value={l[key]} disabled={fixed} set={(v) => set('Size', { [key]: v })} />
  ); // prettier-ignore
  return (
    <>
      {l.sample && !fixed && (
        <>
          <p className="note amber">This shape keeps the place of a symbol.</p>
          <button onClick={chooseSymbol}>Choose a symbol</button>
        </>
      )}
      <Row label="Shape">
        <select
          disabled={fixed}
          value={l.form}
          onChange={(e) => set('Change shape', { form: e.target.value, sample: undefined }, '')}
        >
          {Object.entries(SHAPES).map(([form, name]) => (
            <option key={form} value={form}>
              {name}
            </option>
          ))}
        </select>
      </Row>
      <div className="pair">
        {length('Width', 'w')}
        {length('Height', 'h')}
      </div>
      <NumberField
        label="Turned by"
        unit="°"
        min={-360}
        max={360}
        value={l.turn ?? 0}
        disabled={fixed}
        set={(turn) => set('Turn', { turn: turn || undefined })}
      />
      {l.form !== 'line' && (
        <label className="check">
          <input
            type="checkbox"
            disabled={fixed}
            checked={!!l.hollow}
            onChange={(e) => set('Outline only', { hollow: e.target.checked || undefined }, '')}
          />
          Only the outline
        </label>
      )}
      {(l.hollow || l.form === 'line') && (
        <NumberField
          label="Line"
          unit="mm"
          min={0.1}
          max={200}
          value={l.line ?? 1}
          disabled={fixed}
          set={(line) => set('Line width', { line })}
        />
      )}
    </>
  );
}

export function Badge({ layer: l, set, fixed }: Part<BadgeLayer>) {
  return (
    <>
      <Row label="Text">
        <input
          maxLength={12}
          disabled={fixed}
          value={l.text}
          onChange={(e) => set('Change text', { text: e.target.value, sample: undefined })}
        />
      </Row>
      <Row label="Shape">
        <select disabled={fixed} value={l.form} onChange={(e) => set('Change shape', { form: e.target.value }, '')}>
          <option value="round">Rounded square</option>
          <option value="circle">Circle</option>
        </select>
      </Row>
      <NumberField
        label="Height"
        unit="mm"
        min={2}
        max={2000}
        value={l.size}
        disabled={fixed}
        set={(size) => set('Size', { size })}
      />
    </>
  );
}

/** The lines of a direction list. */
export function DirectionRows(
  p: Part<DirectionLayer> & { scene: Scene; canvas: Canvas; data: MapData; city: string; canEdit: boolean },
) {
  const { layer: l, set, fixed } = p;
  const languages = languagesOf(p.scene, p.canvas);
  const change = (i: number, label: string, changes: Partial<Direction>, key = label) =>
    set(label, { rows: l.rows.map((r, n) => (n === i ? { ...r, ...changes } : r)) }, key && `${key} ${i}`);
  const move = (i: number, by: number) => {
    const rows = [...l.rows];
    rows.splice(i + by, 0, ...rows.splice(i, 1));
    set('Move line', { rows }, '');
  };
  return (
    <>
      <div className="pair">
        <NumberField
          label="Width"
          unit="mm"
          min={10}
          max={5000}
          value={l.w}
          disabled={fixed}
          set={(w) => set('Size', { w })}
        />
        <NumberField
          label="Text size"
          unit="pt"
          min={4}
          max={2000}
          value={l.size}
          disabled={fixed}
          set={(size) => set('Text size', { size })}
        />
      </div>
      <label className="check">
        <input
          type="checkbox"
          disabled={fixed}
          checked={!l.plain}
          onChange={(e) => set('Lines between', { plain: !e.target.checked || undefined }, '')}
        />
        Thin lines between the rows
      </label>
      <ol className="directions" aria-label="Lines of the list">
        {l.rows.map((row, i) => {
          const named = row.place ? p.data.named?.[row.place] : undefined;
          const title = shownName(named ?? row.names ?? {}, languages, `Line ${i + 1}`);
          return (
            <li key={row.id} aria-label={`Line ${i + 1}`}>
              <div className="row tight">
                <b className="grow">
                  {i + 1}. {title}
                </b>
                {!fixed && (
                  <>
                    <button aria-label={`Move line ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}>
                      Up
                    </button>
                    <button
                      aria-label={`Move line ${i + 1} down`}
                      disabled={i === l.rows.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      Down
                    </button>
                    <button
                      className="link"
                      aria-label={`Delete line ${i + 1}`}
                      onClick={() => set('Delete line', { rows: l.rows.filter((r) => r !== row) }, '')}
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
              {row.sample && <p className="note amber">Sample words. Choose a place, or type the name.</p>}
              {!fixed && (
                <PlacePicker
                  city={p.city}
                  label={`Place for line ${i + 1}`}
                  pick={(_, __, place) =>
                    change(i, 'Choose place', { place: place.uid, type: place.type.code, names: undefined, sample: undefined }, '')
                  } // prettier-ignore
                />
              )}
              {row.place ? (
                <p className="quiet">
                  Named as in the register, {row.place}.{' '}
                  {!fixed && (
                    <button
                      className="link"
                      onClick={() => change(i, 'Type the name', { place: undefined, names: named ?? {} }, '')}
                    >
                      Type another name
                    </button>
                  )}
                </p>
              ) : (
                languages.map((lang) => (
                  <Row key={lang.code} label={lang.name}>
                    <input
                      maxLength={200}
                      disabled={fixed}
                      lang={lang.code}
                      dir={lang.rtl ? 'rtl' : 'ltr'}
                      style={wordStyle(lang.code)}
                      value={row.names?.[lang.code] ?? ''}
                      onChange={(e) => {
                        const { [lang.code]: _, ...rest } = row.names ?? {};
                        const names = e.target.value ? { ...rest, [lang.code]: e.target.value } : rest;
                        change(i, 'Change name', { names, sample: undefined }, lang.code);
                      }}
                    />
                  </Row>
                ))
              )}
              <div className="pair">
                <Row label="Arrow">
                  <select
                    disabled={fixed}
                    value={row.arrow ?? ''}
                    onChange={(e) => change(i, 'Arrow', { arrow: (e.target.value as Arrow) || undefined }, '')}
                  >
                    <option value="">None</option>
                    {ARROWS.map(([arrow, name]) => (
                      <option key={arrow} value={arrow}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Row>
                <NumberField
                  label="Walk"
                  unit="min"
                  min={0}
                  max={600}
                  value={row.minutes ?? 0}
                  disabled={fixed}
                  set={(n) => change(i, 'Walking time', { minutes: Math.round(n) || undefined })}
                />
                <Row label="Number">
                  <input
                    maxLength={12}
                    disabled={fixed}
                    value={row.badge ?? ''}
                    onChange={(e) => change(i, 'Number', { badge: e.target.value || undefined })}
                  />
                </Row>
                <Row label="Symbol">
                  <select
                    disabled={fixed}
                    value={row.type ?? ''}
                    onChange={(e) => change(i, 'Symbol', { type: e.target.value || undefined }, '')}
                  >
                    <option value="">None</option>
                    {[...new Set([...Object.keys(LOCATION_TYPES), ...(row.type ? [row.type] : [])])].map((code) => (
                      <option key={code} value={code}>
                        {LOCATION_TYPES[code] ?? code}
                      </option>
                    ))}
                  </select>
                </Row>
              </div>
            </li>
          );
        })}
      </ol>
      {!fixed && l.rows.length < 40 && (
        <button onClick={() => set('Add line', { rows: [...l.rows, { id: newId('row'), names: {} }] }, '')}>
          Add a line
        </button>
      )}
    </>
  );
}
