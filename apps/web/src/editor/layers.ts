// Changes to the layer list, as plain functions, so that they can be tested without a browser.
import {
  firstFrame,
  walk,
  project,
  unproject,
  type Adjustment,
  type FrameLayer,
  type GroupLayer,
  type Layer,
  type NewCanvas,
  type Point,
} from '@darsh/engine';

type Parent = FrameLayer | GroupLayer;
export const isParent = (l: Layer): l is Parent => l.kind === 'frame' || l.kind === 'group';
export interface Spot {
  layer: Layer;
  /** The list that holds the layer. */
  list: Layer[];
  index: number;
  parent?: Parent;
  frame?: FrameLayer;
}

export function find(layers: Layer[], id: string, parent?: Parent, frame?: FrameLayer): Spot | undefined {
  for (const [index, layer] of layers.entries()) {
    if (layer.id === id) return { layer, list: layers, index, parent, frame };
    if (isParent(layer)) {
      const found = find(layer.layers, id, layer, layer.kind === 'frame' ? layer : frame);
      if (found) return found;
    }
  }
  return undefined;
}

export const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

/** Leaves out layers whose group or frame is chosen too, and puts the rest in list order. */
export function topmost(layers: Layer[], ids: string[]): string[] {
  return layers.flatMap((l) => (ids.includes(l.id) ? [l.id] : isParent(l) ? topmost(l.layers, ids) : []));
}

/** Parts of a sign that are drawn on the sheet, and never on the ground. */
const isDrawn = (l: Layer) => l.kind === 'shape' || l.kind === 'badge' || l.kind === 'directions';

/** Map data only makes sense inside a map frame, and sheet items only outside one. */
export function fits(layer: Layer, inFrame: boolean): boolean {
  if (layer.kind === 'base' || layer.kind === 'names' || layer.kind === 'loc') return inFrame;
  if (isDrawn(layer) || layer.kind === 'sheet' || layer.kind === 'frame') return !inFrame;
  return layer.kind === 'group' ? layer.layers.every((l) => fits(l, inFrame)) : true;
}

/** Runs `move` on every position that a layer holds itself. Map layers have none. */
function positions(layer: Layer, move: (p: Point) => Point): void {
  if (layer.kind === 'element') for (const item of layer.items) [item.x, item.y] = move([item.x, item.y]);
  else if (layer.kind === 'group') layer.layers.forEach((l) => positions(l, move));
  else if ('x' in layer && layer.kind !== 'sheet') [layer.x, layer.y] = move([layer.x, layer.y]);
  else if (layer.kind === 'sheet' && layer.src !== 'here') [layer.x, layer.y] = move([layer.x ?? 0, layer.y ?? 0]);
}

export function canDrag(layer: Layer): boolean {
  if (layer.locked) return false;
  if (layer.kind === 'group') return layer.layers.some(canDrag);
  return (
    isDrawn(layer) ||
    layer.kind === 'text' ||
    layer.kind === 'element' ||
    layer.kind === 'frame' ||
    layer.kind === 'sheet'
  );
}

const tidy = (n: number) => Math.round(n * 100) / 100;

/** Moves layers by millimetres on the sheet. Inside a map frame, that becomes metres on the ground. */
export function shift(canvas: NewCanvas, ids: string[], dx: number, dy: number): void {
  for (const id of topmost(canvas.layers, ids)) {
    const { layer, frame } = find(canvas.layers, id)!;
    if (!canDrag(layer)) continue;
    const move = ([x, y]: Point): Point => {
      if (!frame) return [tidy(x + dx), tidy(y + dy)];
      const [sx, sy] = project(frame)(x, y);
      return unproject(frame)(sx + dx, sy + dy).map(tidy) as Point;
    };
    positions(layer, move);
    // “You are here” has a position on the map, and not on the sheet.
    const main = mainFrame(canvas);
    walk([layer], (l) => {
      if (!main || l.kind !== 'sheet' || l.src !== 'here') return;
      const [x, y] = project(main)(...(l.spot ?? [main.cx, main.cy]));
      l.spot = unproject(main)(x + dx, y + dy).map(tidy) as Point;
    });
  }
}

const mainFrame = (canvas: NewCanvas) => firstFrame({ ...canvas, id: '', name: '' });

/** Changes what was done by hand to one name. undefined takes something back, and nothing is kept of what is empty. */
export function adjust(canvas: NewCanvas, layer: string, id: string, changes: Partial<Adjustment>): void {
  const own = { ...canvas.adjust[layer]?.[id], ...changes };
  const kept = Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined));
  const list = { ...canvas.adjust[layer], [id]: kept };
  if (!Object.keys(kept).length) delete list[id];
  canvas.adjust[layer] = list;
  if (!Object.keys(list).length) delete canvas.adjust[layer];
}

export type Where = 'before' | 'after' | 'inside';

/** Whether the layers may be put at this place in the list. */
export function mayPlace(canvas: NewCanvas, ids: string[], target: string, where: Where): boolean {
  const spot = find(canvas.layers, target);
  if (!spot || (where === 'inside' && !isParent(spot.layer))) return false;
  const inFrame = where === 'inside' && spot.layer.kind === 'frame' ? true : !!spot.frame;
  return topmost(canvas.layers, ids).every((id) => {
    const { layer } = find(canvas.layers, id)!;
    return id !== target && !(isParent(layer) && find(layer.layers, target)) && fits(layer, inFrame);
  });
}

/** Puts layers above, below or inside another one. Items that enter or leave a map frame stay where they are seen. */
export function place(canvas: NewCanvas, ids: string[], target: string, where: Where): boolean {
  if (!mayPlace(canvas, ids, target, where)) return false;
  const moving = topmost(canvas.layers, ids).map((id) => {
    const spot = find(canvas.layers, id)!;
    spot.list.splice(spot.index, 1);
    return spot;
  });
  const to = find(canvas.layers, target)!;
  const frame = where === 'inside' && to.layer.kind === 'frame' ? to.layer : to.frame;
  for (const { layer, frame: from } of moving) {
    if (from === frame) continue;
    if (from) positions(layer, (p) => project(from)(...p).map(tidy) as Point);
    if (frame) positions(layer, (p) => unproject(frame)(...p).map(tidy) as Point);
  }
  const list = where === 'inside' ? (to.layer as Parent).layers : to.list;
  const at = where === 'inside' ? 0 : to.index + (where === 'after' ? 1 : 0);
  list.splice(at, 0, ...moving.map((m) => m.layer));
  return true;
}

/** One step up or down within the same list. */
export function step(canvas: NewCanvas, ids: string[], by: -1 | 1): void {
  const order = topmost(canvas.layers, ids);
  for (const id of by < 0 ? order : order.reverse()) {
    const { list, index } = find(canvas.layers, id)!;
    const next = list[index + by];
    if (!next || ids.includes(next.id)) continue;
    [list[index], list[index + by]] = [next, list[index]];
  }
}

export function remove(canvas: NewCanvas, ids: string[]): void {
  for (const id of topmost(canvas.layers, ids)) {
    const { layer, list, index } = find(canvas.layers, id)!;
    if (!layer.locked) list.splice(index, 1);
  }
}

export function duplicate(canvas: NewCanvas, ids: string[]): string[] {
  return topmost(canvas.layers, ids).map((id) => {
    const { layer, list, index } = find(canvas.layers, id)!;
    const copy = structuredClone(layer);
    const rename = (l: Layer) => {
      const old = l.id;
      l.id = newId(l.kind);
      if (canvas.adjust[old]) canvas.adjust[l.id] = structuredClone(canvas.adjust[old]);
      if (isParent(l)) l.layers.forEach(rename);
    };
    rename(copy);
    copy.name = `${layer.name} copy`.slice(0, 120);
    list.splice(index, 0, copy);
    return copy.id;
  });
}

/** Puts the chosen layers into a new group where the topmost one was. Returns the id of the group. */
export function group(canvas: NewCanvas, ids: string[]): string | undefined {
  const order = topmost(canvas.layers, ids);
  const first = order.length ? find(canvas.layers, order[0])! : undefined;
  if (!first || order.some((id) => find(canvas.layers, id)!.frame !== first.frame)) return undefined;
  const made: GroupLayer = {
    id: newId('group'),
    name: 'Group',
    kind: 'group',
    locked: false,
    hidden: false,
    layers: [],
  };
  first.list.splice(first.index, 0, made);
  for (const id of order) {
    const { layer, list, index } = find(canvas.layers, id)!;
    list.splice(index, 1);
    made.layers.push(layer);
  }
  return made.id;
}

export function ungroup(canvas: NewCanvas, id: string): string[] {
  const spot = find(canvas.layers, id);
  if (spot?.layer.kind !== 'group') return [];
  spot.list.splice(spot.index, 1, ...spot.layer.layers);
  return spot.layer.layers.map((l) => l.id);
}

const MIN_FRAME = 20;

/**
 * Gives the sheet another size. Every edge keeps its distance to the nearest edge of the sheet, so the map keeps its
 * scale and shows more or less ground. Returns the names of layers that no longer fit.
 */
export function resizeSheet(canvas: NewCanvas, w: number, h: number): string[] {
  const along = (v: number, old: number, now: number) => (v > old / 2 ? tidy(v + now - old) : v);
  const size = { w: canvas.w, h: canvas.h };
  const outside: string[] = [];
  const visit = (l: Layer): void => {
    if (l.kind === 'group') return l.layers.forEach(visit);
    if (l.kind === 'frame') {
      const right = along(l.x + l.w, size.w, w);
      const bottom = along(l.y + l.h, size.h, h);
      l.x = along(l.x, size.w, w);
      l.y = along(l.y, size.h, h);
      l.w = Math.max(MIN_FRAME, tidy(right - l.x));
      l.h = Math.max(MIN_FRAME, tidy(bottom - l.y));
      if (l.x < 0 || l.y < 0 || l.x + l.w > w || l.y + l.h > h) outside.push(l.name);
      return;
    }
    let fits = true;
    positions(l, ([x, y]) => {
      const at: Point = [along(x, size.w, w), along(y, size.h, h)];
      if (at[0] < 0 || at[1] < 0 || at[0] > w || at[1] > h) fits = false;
      return at;
    });
    if (!fits) outside.push(l.name);
  };
  canvas.layers.forEach(visit);
  canvas.w = w;
  canvas.h = h;
  return outside;
}

/** The frame that a new map layer goes into: the one chosen, the one around the chosen layer, or the first. */
export function targetFrame(canvas: NewCanvas, selection: string[]): FrameLayer | undefined {
  for (const id of selection) {
    const spot = find(canvas.layers, id);
    if (spot?.layer.kind === 'frame') return spot.layer;
    if (spot?.frame) return spot.frame;
  }
  return mainFrame(canvas);
}

/** Adds a layer above the chosen one, or on top of the list where it belongs. */
export function add(canvas: NewCanvas, layer: Layer, selection: string[], frame?: FrameLayer): void {
  const spot = selection.length ? find(canvas.layers, selection[0]) : undefined;
  if (spot && spot.frame === frame && fits(layer, !!frame)) spot.list.splice(spot.index, 0, layer);
  else (frame?.layers ?? canvas.layers).unshift(layer);
}
