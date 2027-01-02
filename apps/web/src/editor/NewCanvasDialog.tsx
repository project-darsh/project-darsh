import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { blankCanvas, fromTemplate, LOCATION_TYPES, TEMPLATES, type NewCanvas, type ProjectLook } from '@darsh/engine';
import { api, useApi, type ApiError, type CanvasLink, type City, type LocationType } from '../api';
import { Dialog } from '../parts/Dialog';
import { PlacePicker } from '../parts/PlacePicker';
import { Field, Problem } from '../parts/ui';
import { T } from '../text';
import { keepStyle, useParts } from '../library/parts';
import { StyleDialog } from '../library/Styles';
import { Picture } from './Picture';

const SIZES = [
  ['A3', 297, 420],
  ['A2', 420, 594],
  ['A1', 594, 841],
  ['Phone', 103.2, 223.3],
] as const;
/** Millimetres in one of each unit. A pixel is a 96th of an inch, as in a browser. */
const UNITS = { mm: 1, cm: 10, in: 25.4, px: 25.4 / 96 };
type Unit = keyof typeof UNITS;
const SCALES = [500, 1000, 1500, 2000, 2250, 2500, 5000, 10000];

const limit = (n: number, low: number, high: number) => Math.min(high, Math.max(low, Number.isFinite(n) ? n : low));

/** Everything a canvas starts with. It can all be changed later. */
export function NewCanvasDialog(p: {
  project: {
    uid: string;
    city: string;
    style: NewCanvas['style'] | null;
  } & ProjectLook;
  close: () => void;
  made: (uid: string) => void;
}) {
  const cities = useApi<City[]>('cities');
  const types = useApi<LocationType[]>('location-types');
  const city = cities.data?.find((c) => c.code === p.project.city);
  const [v, setV] = useState({
    name: '', w: 594, h: 841, unit: 'mm' as Unit, bleed: 3, margin: 15, style: p.project.style ?? { id: 'light', ver: 1 }, from: 'T1', scale: 2500, facing: 0,
  }); // prettier-ignore
  const [centre, setCentre] = useState<{ at: [number, number]; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const set = (changes: Partial<typeof v>) => setV((old) => ({ ...old, ...changes }));
  const show = (mm: number) => Math.round((mm / UNITS[v.unit]) * 100) / 100;

  const template = TEMPLATES.find((t) => t.code === v.from);
  const scene = useMemo((): NewCanvas | null => {
    if (!city || !types.data) return null;
    const at = centre?.at ?? (city.centre as [number, number]);
    const options = {
      w: limit(v.w, 20, 5000),
      h: limit(v.h, 20, 5000),
      bleed: limit(v.bleed, 0, 100),
      margin: limit(v.margin, 0, 500),
      style: v.style,
      cx: at[0],
      cy: at[1],
      scale: limit(v.scale, 100, 500_000),
      bearing: ((limit(v.facing, -360, 360) % 360) + 360) % 360,
      title: v.name || 'New canvas',
      types: types.data.map((t) => ({ code: t.code, name: LOCATION_TYPES[t.code] ?? t.name })),
      languages: p.project.languages?.list.map((l) => l.code) ?? ['en', 'mr'],
    };
    return template ? fromTemplate(template, options) : blankCanvas(options);
  }, [v, template, centre, city, types.data, p.project.languages]);

  const { parts } = useParts([scene]);
  const styleName = parts.styles.find((s) => s.id === v.style.id && s.ver === v.style.ver)?.name;
  const look = useMemo(
    () => ({ colors: p.project.colors, languages: p.project.languages, words: p.project.words }),
    [p.project.colors, p.project.languages, p.project.words],
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!scene) return;
    setBusy(true);
    try {
      const made = await api<CanvasLink>(`projects/${p.project.uid}/canvases`, 'POST', { name: v.name.trim(), scene });
      p.made(made.uid);
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
    }
  };
  const number = (label: string, key: 'bleed' | 'margin' | 'facing' | 'scale', min: number, max: number) => (
    <Field label={label}>
      <input
        type="number"
        min={min}
        max={max}
        step="any"
        required
        value={Number.isNaN(v[key]) ? '' : v[key]}
        onChange={(e) => set({ [key]: e.target.valueAsNumber })}
      />
    </Field>
  );
  const length = (label: string, key: 'w' | 'h') => (
    <Field label={label}>
      <LengthInput value={show(v[key])} set={(n) => set({ [key]: n * UNITS[v.unit] })} />
    </Field>
  );
  return (
    <Dialog label="New canvas" close={p.close} wide>
      <div className="setup">
        <form onSubmit={submit}>
          <h1>New canvas</h1>
          <Problem error={error ?? cities.error ?? types.error} />
          <Field label="Name" error={error?.fields.name}>
            <input
              autoFocus
              required
              maxLength={120}
              placeholder="Exit 1, Face A"
              value={v.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </Field>
          <div className="templates" role="group" aria-label="Start from">
            <button type="button" aria-pressed={!template} onClick={() => set({ from: '' })}>
              <b>Blank sheet</b>
              <small>A brand new sign of any size and shape</small>
            </button>
            {TEMPLATES.map((t, i) => (
              <Fragment key={t.code}>
                {t.group !== TEMPLATES[i - 1]?.group && <h3>{t.group}</h3>}
                <button
                  type="button"
                  aria-pressed={t === template}
                  onClick={() => set({ from: t.code, w: t.w, h: t.h })}
                >
                  <b>{t.name}</b>
                  <small>{t.about}</small>
                  <small>
                    {t.w.toLocaleString('en-IN')} × {t.h.toLocaleString('en-IN')} mm
                  </small>
                </button>
              </Fragment>
            ))}
          </div>
          <div className="presets" role="group" aria-label="Size">
            {SIZES.map(([name, w, h]) => (
              <button
                key={name}
                type="button"
                aria-pressed={(v.w === w && v.h === h) || (v.w === h && v.h === w)}
                onClick={() => set(v.w > v.h ? { w: h, h: w } : { w, h })}
              >
                {name}
                <small>{name === 'Phone' ? '390 × 844 px' : `${w} × ${h} mm`}</small>
              </button>
            ))}
          </div>
          <div className="grid four">
            {length('Width', 'w')}
            {length('Height', 'h')}
            <Field label="Units">
              <select value={v.unit} onChange={(e) => set({ unit: e.target.value as Unit })}>
                <option value="mm">mm</option>
                <option value="cm">cm</option>
                <option value="in">inches</option>
                <option value="px">pixels</option>
              </select>
            </Field>
            <Field label="Direction">
              <select
                value={v.w > v.h ? 'landscape' : 'portrait'}
                onChange={(e) => (e.target.value === 'landscape') !== v.w > v.h && set({ w: v.h, h: v.w })}
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </Field>
            {number('Bleed, mm', 'bleed', 0, 100)}
            {number('Safe margin, mm', 'margin', 0, 500)}
            <div className="field">
              <span>Style</span>
              <button type="button" aria-label="Choose a style" onClick={() => setChoosing(true)}>
                {styleName ?? '…'}
              </button>
            </div>
          </div>
          {template?.map && (
            <div className="grid three">
              <div className="field">
                <span>Middle of the map</span>
                <PlacePicker
                  city={p.project.city}
                  label="Middle of the map"
                  pick={(at, name) => setCentre({ at, name })}
                />
                <small>{centre ? centre.name : `The middle of ${city?.name ?? 'the city'}`}</small>
              </div>
              <Field label="Map scale, 1 :" hint="A smaller number shows less ground.">
                <input
                  type="number"
                  list="scales"
                  min={100}
                  max={500000}
                  required
                  value={Number.isNaN(v.scale) ? '' : v.scale}
                  onChange={(e) => set({ scale: e.target.valueAsNumber })}
                />
                <datalist id="scales">
                  {SCALES.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </Field>
              {number('Facing, °', 'facing', -360, 360)}
            </div>
          )}
          <div className="row">
            <button className="main" disabled={busy || !scene}>
              Create canvas
            </button>
            <button type="button" onClick={p.close}>
              Cancel
            </button>
            <span className="quiet">Everything here can be changed later.</span>
          </div>
        </form>
        <div className="preview">
          {scene ? <Picture city={p.project.city} name={v.name} scene={scene} look={look} bleed /> : T.loading}
          <p className="quiet">Preview, with the bleed line in red</p>
        </div>
      </div>
      {choosing && (
        <StyleDialog
          title="Choose a style"
          value={v.style.id}
          close={() => setChoosing(false)}
          pick={(style) => {
            keepStyle(style);
            set({ style: { id: style.id, ver: style.ver } });
            setChoosing(false);
          }}
        />
      )}
    </Dialog>
  );
}

/** Keeps what was typed until it is a number, so that a field can be emptied and filled again. */
function LengthInput({ value, set }: { value: number; set: (n: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const mine = useRef(value);
  useEffect(() => {
    if (value !== mine.current) setTyped(null);
  }, [value]);
  return (
    <input
      type="number"
      step="any"
      min={0.1}
      required
      value={typed ?? value}
      onChange={(e) => {
        setTyped(e.target.value);
        if (!(e.target.valueAsNumber > 0)) return;
        mine.current = e.target.valueAsNumber;
        set(e.target.valueAsNumber);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
