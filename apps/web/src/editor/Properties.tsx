import { useState } from 'react';
import { color, contrast, recolourBase, STARTER_STYLES, type Canvas, type Layer, type Scene } from '@darsh/engine';
import { PlacePicker } from '../parts/PlacePicker';
import { ownColour, parts, resetColour, setColour, source, type Part, type Scope } from './colours';
import { ColourInput, NumberField, Row } from './fields';
import { find, resizeSheet } from './layers';
import type { CanvasStore, Doc } from './store';

const KINDS: Record<Layer['kind'], string> = {
  base: 'base map layer',
  names: 'base map layer',
  loc: 'location layer',
  element: 'element layer',
  text: 'text',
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
          <Row label="Text">
            <textarea
              rows={3}
              maxLength={2000}
              disabled={fixed}
              value={l.text}
              onChange={(e) => set('Change text', { text: e.target.value })}
            />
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
      {l?.kind === 'loc' && (
        <>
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
          <p className="quiet">About {Math.round((l.radius ?? 400) / 80)} minutes, in a straight line.</p>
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

const styleSizes = (p: Props) =>
  STARTER_STYLES.find((s) => s.id === p.canvas.style.id)?.sizes ?? STARTER_STYLES[0].sizes;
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
  const size = (w: number, h: number) => {
    let left: string[] = [];
    p.store.change('Canvas size', (doc) => (left = resizeSheet(doc.scene, w, h)));
    setOutside(left);
  };
  const c = p.canvas;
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
      <Row label="Style">
        <select
          value={c.style.id}
          disabled={!p.canEdit}
          onChange={(e) => {
            const style = STARTER_STYLES.find((s) => s.id === e.target.value)!;
            set('Change style', { style: { id: style.id, ver: style.ver } });
          }}
        >
          {STARTER_STYLES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Row>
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
