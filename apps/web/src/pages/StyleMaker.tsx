import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  checkStyle,
  fromThree,
  LOCATION_TYPES,
  MAP_COLOURS,
  PLAIN,
  rulesFrom,
  startRules,
  toCmyk,
  type Check,
  type Cmyk,
  type Colours,
  type NewCanvas,
  type StyleRules,
} from '@darsh/engine';
import {
  api,
  useApi,
  type ApiError,
  type CanvasDetail,
  type CanvasLink,
  type LibraryStyle,
  type LocationType,
  type Page,
} from '../api';
import { ColourInput, NumberField, Row } from '../editor/fields';
import { Drawing } from '../editor/Picture';
import { useMapData } from '../editor/mapdata';
import { sceneOf } from '../editor/scene';
import { AddFont, FontSelect } from '../library/Fonts';
import { FONTS } from '@darsh/engine';
import { SCRIPTS } from '../languages';
import { ItemDialog, ItemPicture } from '../library/Packs';
import { asStyle, keepItem, useKnownParts, useParts, type KnownStyle } from '../library/parts';
import { SampleMap } from '../library/Sample';
import { STARTERS } from '../library/Styles';
import { Pill, Problem } from '../parts/ui';
import { COLOURS, T } from '../text';

const GROUPS = {
  colours: 'Colours',
  text: 'Text and fonts',
  symbols: 'Symbols',
  lines: 'Lines and streets',
  walk: 'Walk range',
  visible: 'Visibility',
  sheet: 'Title and sheet',
  print: 'Print colours',
};
type Group = keyof typeof GROUPS;

const rulesOf = ({ id: _, ver: _v, name: _n, note: _t, shared: _s, newest: _w, ...rules }: KnownStyle): StyleRules =>
  rules;

interface Start {
  /** The style that is being changed. A new style has none. */
  uid?: string;
  name: string;
  note: string;
  rules: StyleRules;
  /** The number of the shared version that canvases may already use. */
  shared?: number;
}

/** Loads what the style starts from: itself, another style, or a finished canvas. */
export function StyleMaker() {
  const { uid } = useParams();
  const [query] = useSearchParams();
  const from = query.get('from') ?? '';
  const canvas = query.get('canvas') ?? '';
  const starter = STARTERS.find((s) => s.id === (from || 'light'));
  const style = useApi<LibraryStyle>(
    uid !== 'new'
      ? `styles/${encodeURIComponent(uid!)}`
      : canvas || starter
        ? null
        : `styles/${encodeURIComponent(from)}`,
  );
  const source = useApi<CanvasDetail>(canvas ? `canvases/${encodeURIComponent(canvas)}` : null);
  const scene = source.data?.scene as unknown as NewCanvas | undefined;
  const { parts, ready, error } = useParts([scene]);
  const start = useMemo((): Start | null => {
    if (canvas) {
      if (!scene || !ready) return null;
      const look = source.data!.project;
      const all = sceneOf('', scene, look, parts);
      return { name: '', note: '', rules: rulesFrom(all, all.canvases[0]) };
    }
    if (style.data) {
      const version = style.data.draft ?? style.data.shared!;
      const { name, note, ...rest } = asStyle(version);
      const rules = rulesOf({ name, note, ...rest });
      if (uid === 'new') return { name: '', note: '', rules };
      return { uid, name, note, rules, shared: style.data.shared?.number };
    }
    return uid === 'new' && starter ? { name: '', note: '', rules: startRules(starter.id) } : null;
  }, [uid, canvas, scene, ready, style.data, starter?.id]);
  const problem = style.error ?? source.error ?? error;
  if (problem) return <Problem error={problem} />;
  if (!start) return <p>{T.loading}</p>;
  return <Maker key={`${uid} ${from} ${canvas} ${style.data?.draft?.saved_at ?? ''}`} start={start} />;
}

const typesOf = (rules: StyleRules, types: LocationType[]) => [
  ...new Set([
    ...Object.keys(LOCATION_TYPES),
    ...types.map((t) => t.code),
    ...Object.keys(rules.colors).filter((k) => !MAP_COLOURS.includes(k)),
  ]),
];

function Maker({ start }: { start: Start }) {
  const go = useNavigate();
  const [query, setQuery] = useSearchParams();
  const [name, setName] = useState(start.name);
  const [note, setNote] = useState(start.note);
  const [rules, setRules] = useState(start.rules);
  const [group, setGroup] = useState<Group>('colours');
  const [canvas, setCanvas] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState('');
  const types = useApi<LocationType[]>('location-types');
  const styles = useApi<LibraryStyle[]>(start.uid ? null : 'styles');
  const canvases = useApi<Page<CanvasLink>>('canvases');
  const changed = rules !== start.rules || name !== start.name || note !== start.note;
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => changed && !saved && e.preventDefault();
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [changed, saved]);

  const set = (changes: Partial<StyleRules>) => {
    setSaved('');
    setRules((r) => ({ ...r, ...changes }));
  };
  const setColours = (colors: Colours) =>
    setRules((r) => {
      setSaved('');
      // A print colour belongs to one screen colour, so a changed colour loses it.
      const print = Object.fromEntries(Object.entries(r.print).filter(([k]) => !(k in colors) || colors[k] === r.colors[k])); // prettier-ignore
      return { ...r, colors: { ...r.colors, ...colors }, print };
    });
  const names = typesOf(rules, types.data ?? []);
  const title = (key: string) => COLOURS[key] ?? types.data?.find((t) => t.code === key)?.name ?? key;
  const checks = checkStyle(rules);
  const failed = checks.filter((c) => !c.ok && c.id !== 'print');

  const save = async (share: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), note: note.trim(), rules, share };
      const made = await api<LibraryStyle>(start.uid ? `styles/${start.uid}` : 'styles', start.uid ? 'PUT' : 'POST', body); // prettier-ignore
      setSaved(share ? 'Shared' : 'Draft saved');
      if (share) return void go('/library/styles');
      if (!start.uid) void go(`/library/styles/${made.uid}`, { replace: true });
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };
  const fieldsFor = { rules, set, setColours, names, title };
  return (
    <>
      <div className="head">
        <h1>{start.uid ? 'Change style' : 'New style'}</h1>
        <input
          aria-label="Style name"
          placeholder="Name"
          maxLength={60}
          value={name}
          onChange={(e) => {
            setSaved('');
            setName(e.target.value);
          }}
        />
        <input
          className="grow"
          aria-label="When to use it"
          placeholder="When to use it, in a few words"
          maxLength={200}
          value={note}
          onChange={(e) => {
            setSaved('');
            setNote(e.target.value);
          }}
        />
        <Pill tone="amber">{start.shared ? `Version ${start.shared + 1}, draft` : 'Draft'}</Pill>
        {saved && (
          <span role="status" className="quiet">
            {saved}
          </span>
        )}
        <button disabled={busy || !name.trim()} onClick={() => void save(false)}>
          Save draft
        </button>
        <button
          className="main"
          disabled={busy || !name.trim() || failed.length > 0}
          title={failed.length ? 'Fix what the checks list first' : undefined}
          onClick={() => void save(true)}
        >
          Save and share
        </button>
      </div>
      {start.shared && (
        <p className="quiet">
          Sharing makes a new version. Canvases keep version {start.shared} until someone updates them.
        </p>
      )}
      {error && (
        <div className="note red" role="alert">
          {Object.values(error.fields)[0] ?? error.message}
        </div>
      )}
      <div className="maker">
        <nav className="card" aria-label="Rules">
          {(Object.keys(GROUPS) as Group[]).map((g) => (
            <button key={g} aria-current={g === group ? 'true' : undefined} onClick={() => setGroup(g)}>
              {GROUPS[g]}
            </button>
          ))}
          {!start.uid && (
            <label className="field">
              <span>Start from</span>
              <select
                value={query.get('canvas') ? 'canvas' : (query.get('from') ?? 'light')}
                onChange={(e) => {
                  if (!changed || window.confirm('Start again from this style? Your changes are lost.'))
                    setQuery({ from: e.target.value });
                }}
              >
                {query.get('canvas') && <option value="canvas">A canvas</option>}
                {STARTERS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                {styles.data?.map((s) => (
                  <option key={s.uid} value={s.uid}>
                    {(s.draft ?? s.shared)!.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </nav>
        <section className="card pad rules" aria-label={GROUPS[group]}>
          {group === 'colours' && <ColourRules {...fieldsFor} />}
          {group === 'text' && <TextRules {...fieldsFor} />}
          {group === 'symbols' && <SymbolRules {...fieldsFor} />}
          {group === 'lines' && <LineRules {...fieldsFor} />}
          {group === 'walk' && <WalkRules {...fieldsFor} />}
          {group === 'visible' && <VisibleRules {...fieldsFor} />}
          {group === 'sheet' && <SheetRules {...fieldsFor} />}
          {group === 'print' && <PrintRules {...fieldsFor} />}
        </section>
        <div className="view">
          <div className="card table">
            <label className="row tight">
              Show on
              <select value={canvas} onChange={(e) => setCanvas(e.target.value)}>
                <option value="">a sample map</option>
                {canvases.data?.results.map((c) => (
                  <option key={c.uid} value={c.uid}>
                    {c.project}, {c.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="table-sheet">
              {canvas ? <OnCanvas uid={canvas} rules={rules} /> : <SampleMap rules={rules} />}
            </div>
          </div>
          <section className="card pad" aria-label="Checks">
            <div className="row tight">
              <b>Checks</b>
              {checks.map((c) => (
                <Pill key={c.id} tone={c.ok ? 'green' : c.id === 'print' ? 'amber' : 'red'}>
                  {CHECKS[c.id][c.ok ? 0 : 1]}
                </Pill>
              ))}
            </div>
            {checks.some((c) => !c.ok) && (
              <ul className="findings">
                {checks
                  .filter((c) => !c.ok)
                  .map((c) => (
                    <li key={c.id}>
                      {ADVICE[c.id]}{' '}
                      {c.colours.length > 6 ? `${c.colours.length} colours` : c.colours.map(title).join(', ')}.
                    </li>
                  ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      <Link to="/library/styles">Back to the library</Link>
    </>
  );
}

const CHECKS: Record<Check['id'], [string, string]> = {
  names: ['Names readable', 'Names hard to read'],
  symbols: ['Symbols readable', 'Symbols hard to see'],
  here: ['Red kept for You are here', 'Red used twice'],
  print: ['Print colours set', 'Print colours not set'],
};
const ADVICE: Record<Check['id'], string> = {
  names: 'Give these more contrast with the paper and the edge around names:',
  symbols: 'Give these more contrast with the ground and the walk range:',
  here: 'Choose a colour further from “You are here” for:',
  print: 'This is needed before a canvas goes to print, and not before sharing:',
};

/** The style on a real canvas, without the changes that the canvas has made to its own colours. */
function OnCanvas({ uid, rules }: { uid: string; rules: StyleRules }) {
  const canvas = useApi<CanvasDetail>(`canvases/${uid}`);
  const scene = useMemo(() => {
    const own = canvas.data?.scene as unknown as NewCanvas | undefined;
    return own && { ...own, colors: {}, style: { id: 'made', ver: 1 } };
  }, [canvas.data]);
  const map = useMapData(canvas.data?.project.city ?? '', scene ?? null);
  const stored = useMemo(() => scene && { ...scene, style: { id: 'light', ver: 1 } }, [scene]);
  const { parts, ready, error } = useParts([stored], [rules]);
  const all = useMemo(
    () => ({ ...parts, styles: [{ ...rules, id: 'made', name: '', ver: 1, shared: true, note: '', newest: 1 }] }),
    [parts, rules],
  );
  const problem = canvas.error ?? map.error ?? error;
  if (problem) return <Problem error={problem} />;
  if (!scene || !map.data || !ready) return <p>{T.loading}</p>;
  return <Drawing name="" scene={scene} look={{ colors: {} }} parts={all} data={map.data} />;
}

interface Fields {
  rules: StyleRules;
  set: (changes: Partial<StyleRules>) => void;
  setColours: (colors: Colours) => void;
  names: string[];
  title: (key: string) => string;
}

function Colour({ k, label, rules, setColours, title }: Fields & { k: string; label?: string }) {
  const value = rules.colors[k] ?? (k === 'streetedge' ? rules.colors.paths : rules.colors.accent);
  return (
    <div className="prop">
      <span>{label ?? title(k)}</span>
      <ColourInput label={label ?? title(k)} value={value} set={(v) => setColours({ [k]: v })} />
    </div>
  );
}

function Heading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="head">
      <h2 className="grow">{children}</h2>
      {action}
    </div>
  );
}

function ColourRules(f: Fields) {
  const [three, setThree] = useState<[string, string, string] | null>(null);
  return (
    <>
      <Heading
        action={
          <button
            className="link"
            aria-expanded={!!three}
            onClick={() => setThree(three ? null : [f.rules.colors.ground, f.rules.colors.ink, f.rules.colors.metroline])}
          >
            Suggest from 3 colours
          </button>
        }
      >
        Colours
      </Heading>
      {three && (
        <div className="note blue">
          {(['Ground', 'Names', 'Strong colour'] as const).map((label, i) => (
            <div className="prop" key={label}>
              <span>{label}</span>
              <ColourInput
                label={`${label} to start from`}
                value={three[i]}
                set={(v) => setThree(three.map((c, n) => (n === i ? v : c)) as typeof three)}
              />
            </div>
          ))}
          <p>Darsh works out the other colours, and shifts them until names and symbols can be read.</p>
          <button
            className="main"
            onClick={() => {
              f.setColours(fromThree(...three, f.names));
              setThree(null);
            }}
          >
            Use these
          </button>
        </div>
      )}
      {['ground', 'walk', 'buildings', 'mainroad', 'midroad', 'streets', 'paths', 'parks', 'water', 'metroline', 'streetnames', 'halo'].map((k) => (
        <Colour key={k} k={k} {...f} />
      ))}
      <h3>Locations</h3>
      {f.names.map((k) => (
        <Colour key={k} k={k} {...f} />
      ))}
    </>
  ); // prettier-ignore
}

function TextRules({ rules, set }: Fields) {
  const [adding, setAdding] = useState<string | null>(null);
  const [more, setMore] = useState<string[]>([]);
  const scripts = [...new Set(['deva', 'latin', ...Object.keys(rules.fonts ?? {}), ...more])];
  const size = (key: 'street' | 'place' | 'station', label: string) => (
    <NumberField
      label={label}
      unit="pt"
      min={2}
      max={200}
      value={rules.sizes[key]}
      set={(v) => set({ sizes: { ...rules.sizes, [key]: v } })}
    />
  );
  const choose = (script: string, family: string) => {
    const fonts = { ...rules.fonts };
    if (family) fonts[script] = family;
    else delete fonts[script];
    set({ fonts });
  };
  const bold = (kind: 'street' | 'place', label: string) => (
    <label className="check">
      <input
        type="checkbox"
        checked={!!rules.bold?.includes(kind)}
        onChange={(e) =>
          set({ bold: [...(rules.bold ?? []).filter((b) => b !== kind), ...(e.target.checked ? [kind] : [])] })
        }
      />
      {label}
    </label>
  );
  return (
    <>
      <Heading>Text and fonts</Heading>
      {scripts.map((script) => (
        <div className="prop" key={script}>
          <span>{SCRIPTS[script].name}</span>
          <span className="row tight">
            <FontSelect
              label={`${SCRIPTS[script].name} font`}
              script={script}
              none={FONTS[script] ?? 'None yet'}
              value={rules.fonts?.[script] ?? ''}
              set={(family) => choose(script, family)}
            />
            <button className="link" onClick={() => setAdding(script)}>
              Add a font<span className="unseen"> for {SCRIPTS[script].name}</span>
            </button>
          </span>
        </div>
      ))}
      <div className="prop">
        <span>Another script</span>
        <select
          aria-label="Choose a font for another script"
          value=""
          onChange={(e) => setMore([...more, e.target.value])}
        >
          <option value="">Choose…</option>
          {Object.entries(SCRIPTS)
            .filter(([k]) => !scripts.includes(k))
            .map(([k, s]) => (
              <option key={k} value={k}>
                {s.name}
              </option>
            ))}
        </select>
      </div>
      {size('street', 'Street names')}
      {size('place', 'Place names')}
      {size('station', 'Station names')}
      {bold('street', 'Street names in bold')}
      {bold('place', 'Place names in bold')}
      <NumberField
        label="Edge around names"
        unit="%"
        step={10}
        min={0}
        max={300}
        value={(rules.halo ?? 1) * 100}
        set={(v) => set({ halo: v / 100 })}
      />
      {adding && (
        <AddFont
          script={adding}
          close={() => setAdding(null)}
          done={(family) => {
            choose(adding, family);
            setAdding(null);
          }}
        />
      )}
    </>
  );
}

function SymbolRules({ rules, set, names, title }: Fields) {
  const [choosing, setChoosing] = useState<string | null>(null);
  const { items } = useKnownParts();
  const change = (type: string, changes: { item?: string; size?: number }) =>
    set({ symbols: { ...rules.symbols, [type]: { ...rules.symbols?.[type], ...changes } } });
  return (
    <>
      <Heading>Symbols</Heading>
      <p className="quiet">Symbols with one colour take the colour of their location. White stays white.</p>
      {names.map((type) => {
        const { item: id, size = 1 } = rules.symbols?.[type] ?? {};
        const item = id && id !== PLAIN ? items.find((i) => i.id === id) : undefined;
        return (
          <div className="symbol" key={type}>
            <span className="grow">{title(type)}</span>
            {item ? <ItemPicture item={item} /> : <small>Plain shape</small>}
            <button
              className="link"
              aria-label={`Choose a symbol for ${title(type)}`}
              onClick={() => setChoosing(type)}
            >
              Choose
            </button>
            {item && (
              <button className="link" onClick={() => change(type, { item: undefined })}>
                Reset
              </button>
            )}
            <NumberField
              label={`${title(type)}, size`}
              unit="%"
              step={10}
              min={10}
              max={1000}
              value={size * 100}
              set={(v) => change(type, { size: v / 100 })}
            />
          </div>
        );
      })}
      {choosing && (
        <ItemDialog
          title={`Symbol for ${title(choosing)}`}
          close={() => setChoosing(null)}
          pick={(item) => {
            keepItem(item);
            change(choosing, { item: item.id });
            setChoosing(null);
          }}
        />
      )}
    </>
  );
}

const LEVELS = ['Main roads', 'Middle roads', 'Small streets', 'Footpaths'];
function LineRules(f: Fields) {
  const { rules, set } = f;
  const widths = rules.streets?.widths ?? [1, 1, 1, 1];
  const share = (label: string, value: number, change: (v: number) => void) => (
    <NumberField
      key={label}
      label={label}
      unit="%"
      step={10}
      min={10}
      max={1000}
      value={value * 100}
      set={(v) => change(v / 100)}
    />
  );
  return (
    <>
      <Heading>Lines and streets</Heading>
      {share('All streets', rules.sizes.lines, (lines) => set({ sizes: { ...rules.sizes, lines } }))}
      {LEVELS.map((label, i) =>
        share(label, widths[i], (v) =>
          set({ streets: { ...rules.streets, widths: widths.map((w, n) => (n === i ? v : w)) as typeof widths } }),
        ),
      )}
      <NumberField
        label="Edge of streets"
        unit="mm"
        step={0.1}
        min={0}
        max={5}
        value={rules.streets?.edge ?? 0}
        set={(edge) => set({ streets: { ...rules.streets, edge } })}
      />
      {!!rules.streets?.edge && <Colour k="streetedge" {...f} />}
      {share('Metro line', rules.metroline ?? 1, (metroline) => set({ metroline }))}
    </>
  );
}

function WalkRules(f: Fields) {
  const { rules, set } = f;
  return (
    <>
      <Heading>Walk range</Heading>
      <Row label="Drawn as">
        <select value={rules.walk ?? 'area'} onChange={(e) => set({ walk: e.target.value as StyleRules['walk'] })}>
          <option value="area">A coloured area</option>
          <option value="circle">A dashed circle</option>
          <option value="both">Both</option>
        </select>
      </Row>
      {rules.walk !== 'circle' && <Colour k="walk" {...f} label="Area" />}
      {rules.walk && rules.walk !== 'area' && <p className="quiet">The circle has the colour of the text.</p>}
      <p className="quiet">How far the walk range reaches is set on each canvas.</p>
    </>
  );
}

const SCALES = [1000, 2500, 5000, 10000, 20000];
function VisibleRules({ rules, set, names, title }: Fields) {
  const parts = [
    ['mainroad', 'Main roads'], ['midroad', 'Middle roads'], ['streets', 'Small streets'], ['paths', 'Footpaths'],
    ['buildings', 'Buildings'], ['streetnames', 'Street names'], ['names', 'Place names'], ...names.map((n) => [n, title(n)]),
  ]; // prettier-ignore
  return (
    <>
      <Heading>Visibility</Heading>
      <p className="quiet">
        What a map leaves out when it shows a large area. Hidden layers stay hidden at every scale.
      </p>
      {parts.map(([key, label]) => (
        <Row label={label} key={key}>
          <select
            value={rules.visible?.[key] ?? ''}
            onChange={(e) => {
              const visible = { ...rules.visible };
              if (e.target.value) visible[key] = +e.target.value;
              else delete visible[key];
              set({ visible });
            }}
          >
            <option value="">At every scale</option>
            {[...new Set([...SCALES, ...(rules.visible?.[key] ? [rules.visible[key]] : [])])].map((s) => (
              <option key={s} value={s}>
                Up to 1:{s.toLocaleString('en-IN')}
              </option>
            ))}
          </select>
        </Row>
      ))}
    </>
  );
}

function SheetRules(f: Fields) {
  return (
    <>
      <Heading>Title and sheet</Heading>
      <Colour k="paper" {...f} label="Background" />
      <Colour k="ink" {...f} label="Title, scale and place names" />
      <Colour k="here" {...f} />
      <Colour k="accent" {...f} />
    </>
  );
}

const INKS = ['Cyan', 'Magenta', 'Yellow', 'Black'];
function PrintRules({ rules, set, title }: Fields) {
  const missing = Object.keys(rules.colors).filter((k) => !rules.print[k]);
  const change = (key: string, mix: Cmyk) => set({ print: { ...rules.print, [key]: mix } });
  return (
    <>
      <Heading
        action={
          missing.length > 0 && (
            <button
              className="link"
              onClick={() =>
                set({
                  print: { ...rules.print, ...Object.fromEntries(missing.map((k) => [k, toCmyk(rules.colors[k])])) },
                })
              }
            >
              Fill in {missing.length}
            </button>
          )
        }
      >
        Print colours
      </Heading>
      <p className="quiet">
        The ink for each colour, in percent: cyan, magenta, yellow and black. Filled-in values are a first guess, so
        check them with the printer.
      </p>
      {Object.keys(rules.colors).map((key) => {
        const mix = rules.print[key];
        const total = mix?.reduce((a, b) => a + b, 0) ?? 0;
        return (
          <div className="ink" key={key}>
            <i className="swatch" style={{ background: rules.colors[key] }} />
            <span className="grow">{title(key)}</span>
            {mix ? (
              INKS.map((ink, i) => (
                <input
                  key={ink}
                  type="number"
                  min={0}
                  max={100}
                  aria-label={`${title(key)}, ${ink.toLowerCase()}`}
                  value={mix[i]}
                  onChange={(e) => {
                    const v = Math.min(100, Math.max(0, e.target.valueAsNumber || 0));
                    change(key, mix.map((m, n) => (n === i ? v : m)) as Cmyk);
                  }}
                />
              ))
            ) : (
              <button className="link" onClick={() => change(key, toCmyk(rules.colors[key]))}>
                Set
              </button>
            )}
            {total > 300 && <small className="bad">More than 300% ink can smear.</small>}
          </div>
        );
      })}
    </>
  );
}
