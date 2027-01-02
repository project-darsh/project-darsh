import { useState } from 'react';
import { Link } from 'react-router';
import {
  color,
  contrast,
  KEY_SIZE,
  PLAIN,
  QR_SIZE,
  recolourBase,
  styleOf,
  symbolOf,
  WALK_SPEED,
  languagesOf,
  type Canvas,
  type ElementLayer,
  type Layer,
  type LocationLayer,
  type MapData,
  type Point,
  type Scene,
  type TextLayer,
  type WordNote,
} from '@darsh/engine';
import { wordStyle } from '../languages';
import { FontSelect } from '../library/Fonts';
import { ItemPicture } from '../library/Packs';
import { keepStyle, type KnownItem, type KnownStyle, type Parts } from '../library/parts';
import { StyleDialog } from '../library/Styles';
import { PlacePicker } from '../parts/PlacePicker';
import { Badge, DirectionRows, Shape } from './SignParts';
import { CanvasLanguages } from './CanvasLanguages';
import { ownColour, parts, resetColour, setColour, source, type Part, type Scope } from './colours';
import { ColourInput, NumberField, Row } from './fields';
import { find, resizeSheet } from './layers';
import { SignPicker } from './SignPicker';
import type { CanvasStore, Doc } from './store';
import { shownName, WordFields } from './WordFields';

const KINDS: Record<Layer['kind'], string> = {
  base: 'base map layer',
  names: 'base map layer',
  loc: 'location layer',
  element: 'element layer',
  text: 'text',
  shape: 'shape',
  badge: 'badge',
  directions: 'direction list',
  sheet: 'sheet item',
  group: 'group',
  frame: 'map frame',
};
const FROM = { layer: 'this layer', canvas: 'this canvas', project: 'the project', style: 'the style' };

interface Props {
  store: CanvasStore;
  doc: Doc;
  scene: Scene;
  canvas: Canvas;
  layer?: Layer;
  chosen: number;
  canEdit: boolean;
  city: string;
  canvasCount: number;
  parts: Parts;
  data: MapData;
  /** The fixed words and location types on this canvas. */
  words: WordNote[];
  /** Opens the library to choose a symbol for the layer. */
  chooseSymbol: () => void;
  /** Map position of “You are here”. */
  reader?: Point;
  moveNames: () => void;
}

export function Properties(p: Props) {
  const { layer: l, canEdit } = p;
  if (p.chosen > 1)
    return <p className="quiet">{p.chosen} layers chosen. Group, move, duplicate or delete them together.</p>;
  /** Changes the chosen layer. Steps of the same kind that follow quickly are undone together. */
  const set = (label: string, changes: object, key = label) =>
    p.store.change(
      label,
      (doc) => Object.assign(find(doc.scene.layers, l!.id)!.layer, changes),
      key && `${l!.id} ${key}`,
    );
  const fixed = !canEdit || !!l?.locked;
  return (
    <>
      <h2>
        {l ? l.name : 'Canvas'} <small>{l ? KINDS[l.kind] : `${p.canvas.w} × ${p.canvas.h} mm`}</small>
      </h2>
      {l?.locked && <p className="quiet">Locked. Its colours can still be changed.</p>}
      {!l && <Sheet {...p} />}
      <Colours key={l?.id ?? 'sheet'} {...p} />
      {l?.kind === 'text' && (
        <>
          <div className="prop">
            <span>Font</span>
            <FontSelect
              label="Font"
              none="As in the project"
              value={l.font ?? ''}
              disabled={fixed}
              set={(font) => set('Change font', { font: font || undefined })}
            />
          </div>
          <TextWords {...p} layer={l} set={set} fixed={fixed} />
          <Row label="Side">
            <select
              disabled={fixed}
              value={l.align ?? ''}
              onChange={(e) => set('Side of the text', { align: e.target.value || undefined }, '')}
            >
              <option value="">Starts at the left</option>
              <option value="middle">In the middle</option>
              <option value="right">Ends at the right</option>
            </select>
          </Row>
          <NumberField
            label="Size"
            unit="pt"
            min={2}
            max={2000}
            value={l.size}
            disabled={fixed}
            set={(size) => set('Text size', { size })}
          />
          <label className="check">
            <input
              type="checkbox"
              disabled={fixed}
              checked={!!l.bold}
              onChange={(e) => set('Bold', { bold: e.target.checked })}
            />
            Bold
          </label>
        </>
      )}
      {l?.kind === 'shape' && <Shape layer={l} set={set} fixed={fixed} chooseSymbol={p.chooseSymbol} />}
      {l?.kind === 'badge' && <Badge layer={l} set={set} fixed={fixed} />}
      {l?.kind === 'directions' && <DirectionRows key={`rows ${l.id}`} {...p} layer={l} set={set} fixed={fixed} />}
      {l?.kind === 'element' && <Element {...p} layer={l} set={set} fixed={fixed} />}
      {l?.kind === 'loc' && (
        <>
          <Symbol {...p} layer={l} set={set} fixed={fixed} />
          <NumberField
            label="Symbol size"
            unit="%"
            step={10}
            min={10}
            max={1000}
            value={(l.scale ?? 1) * 100}
            disabled={fixed}
            set={(v) => set('Symbol size', { scale: v / 100 })}
          />
          <label className="check">
            <input
              type="checkbox"
              disabled={fixed}
              checked={l.labels !== false}
              onChange={(e) => set('Show names', { labels: e.target.checked })}
            />
            Show names
          </label>
          {l.labels !== false && (
            <NumberField
              label="Name size"
              unit="pt"
              min={2}
              max={200}
              value={l.size ?? nameSize(p, l.src)}
              disabled={fixed}
              set={(size) => set('Name size', { size })}
            />
          )}
        </>
      )}
      {l?.kind === 'names' && (
        <NumberField
          label="Name size"
          unit="pt"
          min={2}
          max={200}
          value={l.size ?? styleSizes(p).street}
          disabled={fixed}
          set={(size) => set('Name size', { size })}
        />
      )}
      {(l?.kind === 'names' || (l?.kind === 'loc' && l.labels !== false)) && !fixed && (
        <button onClick={p.moveNames}>Move names</button>
      )}
      {l?.kind === 'base' && l.src === 'walk' && (
        <>
          <NumberField
            label="Walk range"
            unit="m"
            step={50}
            min={50}
            max={20000}
            value={l.radius ?? 400}
            disabled={fixed}
            set={(radius) => set('Walk range', { radius })}
          />
          <div className="row tight" role="group" aria-label="Minutes">
            {[5, 10, 15].map((m) => (
              <button
                key={m}
                disabled={fixed}
                aria-pressed={(l.radius ?? 400) === m * WALK_SPEED}
                onClick={() => set('Walk range', { radius: m * WALK_SPEED }, '')}
              >
                {m} minutes
              </button>
            ))}
          </div>
          <Row label="Look">
            <select
              disabled={fixed}
              value={l.look ?? ''}
              onChange={(e) => set('Walk range look', { look: e.target.value || undefined }, '')}
            >
              <option value="">As in the style</option>
              <option value="area">Coloured area</option>
              <option value="circle">Dashed circle</option>
              <option value="both">Both</option>
            </select>
          </Row>
          <p className="quiet">
            About {Math.round((l.radius ?? 400) / WALK_SPEED)} minutes, in a straight line from “You are here”.
          </p>
        </>
      )}
      {l?.kind === 'frame' && (
        <>
          <NumberField
            label="Map scale 1 :"
            step={100}
            min={100}
            max={500000}
            value={l.scale}
            disabled={fixed}
            set={(scale) => set('Map scale', { scale })}
          />
          <NumberField
            label="Facing"
            unit="°"
            step={5}
            min={-360}
            max={360}
            value={l.bearing}
            disabled={fixed}
            set={(v) => set('Facing direction', { bearing: (v + 360) % 360 })}
          />
          <div className="pair">
            <NumberField
              label="Width"
              unit="mm"
              min={20}
              max={5000}
              value={l.w}
              disabled={fixed}
              set={(w) => set('Frame size', { w })}
            />
            <NumberField
              label="Height"
              unit="mm"
              min={20}
              max={5000}
              value={l.h}
              disabled={fixed}
              set={(h) => set('Frame size', { h })}
            />
          </div>
          {!fixed && (
            <div className="prop">
              <span>Middle</span>
              <PlacePicker
                city={p.city}
                label="Put a place in the middle"
                pick={([cx, cy], name) => set(`Centre on ${name}`, { cx, cy }, '')}
              />
            </div>
          )}
          <BaseColour {...p} />
        </>
      )}
      {l && <LayerWords key={`words ${l.id}`} {...p} layer={l} />}
      {l?.kind === 'sheet' && l.src === 'here' && !fixed && (
        <>
          <div className="prop">
            <span>Position</span>
            <PlacePicker
              city={p.city}
              label="Put it on a place"
              pick={(spot, name) => set(`“You are here” at ${name}`, { spot }, '')}
            />
          </div>
          <p className="quiet">You can also drag it on the map. The walk range moves with it.</p>
          {l.spot && (
            <button onClick={() => set('“You are here” in the middle', { spot: undefined }, '')}>
              Back to the middle of the map
            </button>
          )}
        </>
      )}
      {l?.kind === 'sheet' && l.src === 'qr' && (
        <>
          <Sign {...p} />
          <NumberField
            label="Size"
            unit="mm"
            min={10}
            max={500}
            value={l.size ?? QR_SIZE}
            disabled={fixed}
            set={(size) => set('QR code size', { size })}
          />
          <p className="quiet">Phones read it from about ten times its width.</p>
        </>
      )}
      {l?.kind === 'sheet' && l.src === 'key' && (
        <>
          <div className="pair">
            <NumberField
              label="Text size"
              unit="pt"
              min={4}
              max={200}
              value={l.size ?? KEY_SIZE}
              disabled={fixed}
              set={(size) => set('Key size', { size })}
            />
            <NumberField
              label="Columns"
              min={1}
              max={12}
              value={l.cols ?? 1}
              disabled={fixed}
              set={(v) => set('Key columns', { cols: Math.round(v) })}
            />
          </div>
          <p className="quiet">It lists what the first map frame shows, and follows when the map changes.</p>
        </>
      )}
      {l && 'x' in l && !(l.kind === 'sheet' && l.src === 'here') && inSheet(p, l.id) && (
        <div className="pair">
          <NumberField
            label="Left"
            unit="mm"
            min={-5000}
            max={5000}
            value={l.x ?? 0}
            disabled={fixed}
            set={(x) => set('Move', { x })}
          />
          <NumberField
            label="Top"
            unit="mm"
            min={-5000}
            max={5000}
            value={l.y ?? 0}
            disabled={fixed}
            set={(y) => set('Move', { y })}
          />
        </div>
      )}
      {l && (
        <Row label="Opacity">
          <input
            type="range"
            min={0}
            max={100}
            disabled={!canEdit}
            value={Math.round((l.opacity ?? 1) * 100)}
            onChange={(e) => set('Opacity', { opacity: +e.target.value / 100 })}
          />
        </Row>
      )}
      {l?.kind === 'loc' && (
        <p className="note purple">
          <b>Shared data.</b> These places come from the register. Hiding or recolouring them here changes this map
          only.
        </p>
      )}
    </>
  );
}

/** Says when an item has a newer version, or no licence. */
function ItemNews(p: { item: KnownItem; fixed: boolean; update: (id: string) => void }) {
  return (
    <>
      {p.item.newer && (
        <p className="note blue">
          New version available.{' '}
          {!p.fixed && (
            <button className="link" onClick={() => p.update(p.item.newer!)}>
              Use it here
            </button>
          )}
        </p>
      )}
      {!p.item.licence && (
        <p className="note amber">The pack “{p.item.pack}” has no licence yet, so this is for drafts only.</p>
      )}
    </>
  );
}

const Sign = (p: Props) => (
  <SignPicker
    city={p.city}
    sign={p.canvas.sign}
    canEdit={p.canEdit}
    at={p.reader}
    set={(sign) => p.store.change('Choose sign', (doc) => void (doc.scene.sign = sign))}
  />
);

type Set = (label: string, changes: object, key?: string) => void;
function Symbol(p: Props & { layer: LocationLayer; set: Set; fixed: boolean }) {
  const { layer, set, fixed } = p;
  const item = symbolOf(p.scene, p.canvas, layer) as KnownItem | undefined;
  return (
    <>
      <div className="prop">
        <span>Symbol</span>
        <span className="row tight">
          {item ? <ItemPicture item={item} /> : null}
          <span>{item ? item.name : 'Plain shape'}</span>
          {!fixed && (
            <button className="link" aria-label="Change symbol" onClick={p.chooseSymbol}>
              Change
            </button>
          )}
          {!fixed && item && (
            <button className="link" onClick={() => set('Plain symbol', { symbol: PLAIN }, '')}>
              Plain
            </button>
          )}
          {!fixed && layer.symbol && (
            <button
              className="link"
              title="This symbol was chosen on this canvas"
              onClick={() => set('Reset symbol', { symbol: undefined }, '')}
            >
              Reset
            </button>
          )}
        </span>
      </div>
      {item && layer.symbol && (
        <ItemNews item={item} fixed={fixed} update={(symbol) => set('Update symbol', { symbol }, '')} />
      )}
    </>
  );
}

function Element(p: Props & { layer: ElementLayer; set: Set; fixed: boolean }) {
  const { layer, set, fixed } = p;
  const items = layer.items.map((i) => p.parts.items.find((k) => k.id === i.item));
  const first = items[0];
  if (!first) return null;
  const size = layer.items[0].size;
  const change = (label: string, changes: object, key?: string) =>
    set(label, { items: layer.items.map((i) => ({ ...i, ...changes })) }, key);
  const most = (Math.max(first.vb[2], first.vb[3]) / 300) * 25.4;
  return (
    <>
      <div className="prop">
        <span>From</span>
        <span className="row tight">
          <ItemPicture item={first} />
          {first.pack}
        </span>
      </div>
      <ItemNews item={first} fixed={fixed} update={(item) => change('Update element', { item }, '')} />
      {items.every((i) => i && !i.own) && (
        <div className="prop">
          <span>Colour</span>
          <span className="row tight">
            <ColourInput
              label="Colour"
              value={layer.color ?? first.svg.match(/"(#(?!ffffff)[0-9a-f]{6})"/)?.[1] ?? '#000000'}
              disabled={!p.canEdit}
              set={(color) => set('Set colour', { color })}
            />
            {layer.color && p.canEdit && (
              <button className="link" onClick={() => set('Reset colour', { color: undefined }, '')}>
                Reset
              </button>
            )}
          </span>
        </div>
      )}
      <NumberField
        label="Size"
        unit="mm"
        min={0.5}
        max={5000}
        value={size}
        disabled={fixed}
        set={(v) => change('Size', { size: v })}
      />
      {first.png && size > most && (
        <p className="note amber">This picture is only sharp up to {Math.floor(most)} mm in print.</p>
      )}
      {layer.items.length === 1 && inSheet(p, layer.id) && (
        <div className="pair">
          {(['x', 'y'] as const).map((k) => (
            <NumberField
              key={k}
              label={k === 'x' ? 'Middle, from left' : 'Middle, from top'}
              unit="mm"
              min={-5000}
              max={5000}
              value={layer.items[0][k]}
              disabled={fixed}
              set={(v) => change('Move', { [k]: v })}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** What a text layer says, once or in each language. */
function TextWords(p: Props & { layer: TextLayer; set: Set; fixed: boolean }) {
  const { layer, set, fixed } = p;
  const languages = languagesOf(p.scene, p.canvas);
  const { names } = layer;
  if (!names)
    return (
      <>
        <Row label="Text">
          <textarea
            rows={3}
            maxLength={2000}
            disabled={fixed}
            value={layer.text}
            onChange={(e) => set('Change text', { text: e.target.value, sample: undefined })}
          />
        </Row>
        {!fixed && (
          <button onClick={() => set('Text in each language', { names: { [languages[0].code]: layer.text } }, '')}>
            Write it in each language
          </button>
        )}
      </>
    );
  return (
    <>
      {languages.map((l) => (
        <Row key={l.code} label={l.name}>
          <textarea
            rows={2}
            maxLength={2000}
            disabled={fixed}
            lang={l.code}
            style={wordStyle(l.code)}
            dir={l.rtl ? 'rtl' : 'ltr'}
            value={names[l.code] ?? ''}
            onChange={(e) => {
              const { [l.code]: _, ...rest } = names;
              set(
                'Change text',
                { names: e.target.value ? { ...rest, [l.code]: e.target.value } : rest, sample: undefined },
                l.code,
              );
            }}
          />
        </Row>
      ))}
      {!fixed && (
        <button
          onClick={() =>
            set('One text', { names: undefined, text: languages.flatMap((l) => names[l.code] ?? []).join('\n') }, '')
          }
        >
          Make it one text
        </button>
      )}
    </>
  );
}

/** The fixed words of a layer, such as those in the key, or what a location type is called. */
function LayerWords(p: Props & { layer: Layer }) {
  const [open, setOpen] = useState('');
  const { layer } = p;
  const languages = languagesOf(p.scene, p.canvas);
  const words = [...new Map(p.words.filter((w) => w.key && w.layer === layer.id).map((w) => [w.key, w])).values()];
  if (!words.length) return null;
  const fields = (w: WordNote, title?: string) => (
    <WordFields
      key={w.key}
      store={p.store}
      doc={p.doc}
      data={p.data}
      word={w.key}
      title={title}
      languages={languages}
      canEdit={p.canEdit}
      canvasCount={p.canvasCount}
    />
  );
  if (words.length === 1) return fields(words[0], 'Words');
  return (
    <div className="words">
      <b>Words</b>
      <ul className="names" aria-label="Words of this layer">
        {words.map((w) => (
          <li key={w.key}>
            <button aria-expanded={open === w.key} onClick={() => setOpen(open === w.key ? '' : w.key)}>
              {shownName(w.names, languages, w.key)}
            </button>
            {open === w.key && fields(w)}
          </li>
        ))}
      </ul>
    </div>
  );
}

const styleSizes = (p: Props) => styleOf(p.scene, p.canvas).sizes;
const nameSize = (p: Props, type: string) => (type === 'metro' ? styleSizes(p).station : styleSizes(p).place);
const inSheet = (p: Props, id: string) => !find(p.canvas.layers, id)?.frame;

function Colours(p: Props) {
  const { layer, doc, scene, canvas } = p;
  const [scope, setScope] = useState<Scope>('canvas');
  const list = parts(layer);
  if (!list.length) return null;
  const mayLayer = list.some((x) => ownColour(layer, x.key));
  const warnings = list.flatMap((x) => warning(p, x));
  return (
    <div className="colours">
      {list.map((x) => {
        const value = color(scene, canvas, layer ?? ({ kind: 'sheet' } as Layer), x.key);
        const from = source(scene, canvas, layer, x.key);
        return (
          <div key={x.key} className="prop">
            <span>{x.label}</span>
            <span className="row tight">
              <ColourInput
                label={x.label}
                value={value}
                disabled={!p.canEdit}
                set={(v) =>
                  p.store.change(
                    'Set colour',
                    (d) => setColour(d, layer?.id, x.key, v, scope),
                    `${layer?.id} ${x.key} ${scope}`,
                  )
                }
              />
              {from !== 'style' && p.canEdit && (
                <button
                  className="link"
                  title={`This colour comes from ${FROM[from]}`}
                  onClick={() => p.store.change('Reset colour', (d) => resetColour(d, layer?.id, x.key))}
                >
                  Reset
                </button>
              )}
            </span>
          </div>
        );
      })}
      {p.canEdit && (
        <Row label="Applies to">
          <select
            value={scope === 'layer' && !mayLayer ? 'canvas' : scope}
            onChange={(e) => setScope(e.target.value as Scope)}
          >
            {mayLayer && <option value="layer">This layer</option>}
            <option value="canvas">This canvas</option>
            <option value="project">
              Whole project, {p.canvasCount} {p.canvasCount === 1 ? 'canvas' : 'canvases'}
            </option>
          </select>
        </Row>
      )}
      {doc &&
        warnings.map((w) => (
          <p key={w} className="note amber">
            {w}
          </p>
        ))}
    </div>
  );
}

/** Early hints. The full checks come with the proof. */
function warning({ scene, canvas, layer }: Props, part: Part): string[] {
  const get = (key: string) => color(scene, canvas, { kind: 'sheet' } as Layer, key);
  const value = color(scene, canvas, layer ?? ({ kind: 'sheet' } as Layer), part.key);
  const against = (other: string, least: number, what: string) =>
    contrast(value, other) < least
      ? [`${what} Contrast is ${contrast(value, other).toFixed(1)}, and ${least} or more is readable.`]
      : [];
  if (part.key === 'streetnames')
    return against(get('halo'), 4.5, 'These letters are hard to read against their edge.');
  if (part.key === 'ink') return against(get('paper'), 4.5, 'This text is hard to read on the paper colour.');
  if (layer?.kind === 'text') return against(get('paper'), 3, 'This text is hard to read on the paper colour.');
  if (layer?.kind !== 'loc') return [];
  const red = value.toLowerCase() === get('here').toLowerCase();
  return [
    ...against(get('ground'), 3, 'These symbols are hard to see on the ground colour.'),
    ...(red ? ['This colour is kept for “You are here”. Choose another one.'] : []),
  ];
}

function Sheet(p: Props) {
  const [outside, setOutside] = useState<string[]>([]);
  const [choosing, setChoosing] = useState(false);
  const size = (w: number, h: number) => {
    let left: string[] = [];
    p.store.change('Canvas size', (doc) => (left = resizeSheet(doc.scene, w, h)));
    setOutside(left);
  };
  const c = p.canvas;
  const style = styleOf(p.scene, c) as KnownStyle;
  const set = (label: string, changes: object) =>
    p.store.change(label, (doc) => Object.assign(doc.scene, changes), label);
  return (
    <>
      <div className="pair">
        <NumberField
          label="Width"
          unit="mm"
          min={20}
          max={5000}
          value={c.w}
          disabled={!p.canEdit}
          set={(w) => size(w, c.h)}
        />
        <NumberField
          label="Height"
          unit="mm"
          min={20}
          max={5000}
          value={c.h}
          disabled={!p.canEdit}
          set={(h) => size(c.w, h)}
        />
        <NumberField
          label="Bleed"
          unit="mm"
          min={0}
          max={100}
          value={c.bleed}
          disabled={!p.canEdit}
          set={(bleed) => set('Bleed', { bleed })}
        />
        <NumberField
          label="Safe margin"
          unit="mm"
          min={0}
          max={500}
          value={c.margin ?? 0}
          disabled={!p.canEdit}
          set={(margin) => set('Safe margin', { margin })}
        />
      </div>
      {outside.length > 0 && <p className="note amber">No longer fits on the sheet: {outside.join(', ')}.</p>}
      <Row label="Cut to">
        <select
          disabled={!p.canEdit}
          value={c.outline ?? ''}
          onChange={(e) => set('Outline of the sheet', { outline: e.target.value || undefined })}
        >
          <option value="">Rectangle</option>
          <option value="round">Rounded corners</option>
          <option value="circle">Circle</option>
          <option value="triangle">Triangle</option>
          <option value="octagon">Octagon</option>
          <option value="blade-right">Arrow blade, right</option>
          <option value="blade-left">Arrow blade, left</option>
        </select>
      </Row>
      <NumberField
        label="Read from"
        unit="m"
        min={0}
        max={500}
        value={c.read ?? 0}
        disabled={!p.canEdit}
        set={(read) => set('Reading distance', { read: read || undefined })}
      />
      <Sign {...p} />
      <CanvasLanguages store={p.store} doc={p.doc} canEdit={p.canEdit} />
      <div className="prop">
        <span>Style</span>
        <span className="row tight">
          <b>{style.name}</b>
          {p.canEdit && (
            <button className="link" aria-label="Change style" onClick={() => setChoosing(true)}>
              Change
            </button>
          )}
          {p.canEdit && (
            <Link to={`/library/styles/new?canvas=${p.store.state.canvas.uid}`} title="Make a style from this canvas">
              Save as a style
            </Link>
          )}
        </span>
      </div>
      {style.newest > style.ver && (
        <p className="note blue">
          Version {style.newest} of this style is available. This canvas has version {style.ver}.{' '}
          {p.canEdit && (
            <button
              className="link"
              onClick={() => set('Update style', { style: { id: style.id, ver: style.newest } })}
            >
              Use version {style.newest}
            </button>
          )}
        </p>
      )}
      {choosing && (
        <StyleDialog
          title="Choose a style"
          value={c.style.id}
          close={() => setChoosing(false)}
          pick={(chosen) => {
            keepStyle(chosen);
            set('Change style', { style: { id: chosen.id, ver: chosen.ver } });
            setChoosing(false);
          }}
        />
      )}
    </>
  );
}

/** Works out every part of the base map from one colour. */
function BaseColour(p: Props) {
  const ground = color(p.scene, p.canvas, { kind: 'sheet' } as Layer, 'ground');
  if (!p.canEdit) return null;
  return (
    <div className="prop">
      <span>Recolour base map</span>
      <ColourInput
        label="Recolour base map"
        value={ground}
        set={(v) =>
          p.store.change('Recolour base map', (d) => Object.assign(d.scene.colors, recolourBase(v)), 'recolour')
        }
      />
    </div>
  );
}
