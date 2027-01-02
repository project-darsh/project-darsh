import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Press } from 'react';
import {
  project,
  unproject,
  walk,
  type Adjustment,
  type FrameLayer,
  type ShapeLayer,
  type NameNote,
  type NewCanvas,
  type Point,
} from '@darsh/engine';
import { DRAG } from '../library/Packs';
import { canDrag, find, topmost } from './layers';
import { lockedName, nameKey, offset } from './NamesPanel';

export type Tool = 'select' | 'pan' | 'ground' | 'frame' | 'text' | 'names';
export interface View {
  /** Screen pixels for one millimetre. */
  zoom: number;
  x: number;
  y: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Props {
  svg: string;
  names: NameNote[];
  chosenName?: NameNote;
  chooseName: (name: NameNote | undefined) => void;
  moveName: (name: NameNote, changes: Partial<Adjustment>) => void;
  /** A filter over the drawing, to see it as others do. */
  filter?: string;
  canvas: NewCanvas;
  tool: Tool;
  selection: string[];
  canEdit: boolean;
  view: View;
  setView: (view: View) => void;
  select: (ids: string[]) => void;
  move: (ids: string[], dx: number, dy: number) => void;
  moveGround: (frame: string, cx: number, cy: number) => void;
  resizeFrame: (frame: string, box: Box) => void;
  drawFrame: (box: Box) => void;
  addText: (at: Point) => void;
  /** Something from the library was dropped on the sheet. */
  drop: (data: DataTransfer, at: Point) => void;
  resizeElement: (layer: string, size: number) => void;
  pointer: (at: { metres: number } | null) => void;
}
/** True size on a screen with 96 pixels to the inch. */
export const TRUE_SIZE = 96 / 25.4;
const SMALLEST = 0.05;
const LARGEST = 40;
const CORNERS = ['nw', 'ne', 'se', 'sw'] as const;

export function fitView(canvas: NewCanvas, width: number, height: number): View {
  const zoom = Math.max(SMALLEST, Math.min((width - 64) / canvas.w, (height - 64) / canvas.h));
  return { zoom, x: (width - canvas.w * zoom) / 2, y: (height - canvas.h * zoom) / 2 };
}
export function zoomAt(view: View, by: number, x: number, y: number): View {
  const zoom = Math.min(LARGEST, Math.max(SMALLEST, view.zoom * by));
  const k = zoom / view.zoom;
  return { zoom, x: x - (x - view.x) * k, y: y - (y - view.y) * k };
}

/** The frame under a position, looking from the top of the list. */
function frameAt(canvas: NewCanvas, [x, y]: Point): FrameLayer | undefined {
  let found: FrameLayer | undefined;
  walk(canvas.layers, (l) => {
    if (!found && l.kind === 'frame' && !l.hidden && x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h)
      found = l;
  });
  return found;
}
const between = (a: Point, b: Point): Box => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.abs(a[0] - b[0]),
  h: Math.abs(a[1] - b[1]),
});

/** The sheet, with what is chosen marked on it. Nothing here changes the canvas: it reports what the person did. */
export function Stage(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [marks, setMarks] = useState<Box[]>([]);
  const [rubber, setRubber] = useState<Box | null>(null);
  const [space, setSpace] = useState(false);
  const drag = useRef<{
    from: Point;
    screen: Point;
    moved: boolean;
    update: (to: Point, screen: Point) => void;
    done: (to: Point) => void;
    undo: () => void;
  }>(null);
  const { canvas, view, selection } = p;
  const now = useRef(p);
  now.current = p;

  // React leaves the drawing alone, so a drag can move parts of it without drawing everything again.
  useLayoutEffect(() => {
    sheet.current!.innerHTML = p.svg;
  }, [p.svg]);

  useLayoutEffect(() => {
    const found: Box[] = [];
    for (const id of topmost(canvas.layers, selection)) {
      const layer = find(canvas.layers, id)!.layer;
      if (layer.hidden) continue;
      if (layer.kind === 'frame') {
        found.push({ x: layer.x, y: layer.y, w: layer.w, h: layer.h });
        continue;
      }
      const group = sheet.current!.querySelector<SVGGElement>(`[data-layer="${id}"]`);
      if (!group) continue;
      const places = layer.kind === 'loc' ? [...group.querySelectorAll<SVGGElement>('g[data-id]')] : [];
      for (const g of places.length ? places : [group]) {
        const b = g.getBBox();
        if (b.width || b.height) found.push({ x: b.x - 1, y: b.y - 1, w: b.width + 2, h: b.height + 2 });
      }
    }
    setMarks(found);
  }, [p.svg, selection, canvas]);

  // React's wheel listener cannot stop the page from zooming, so this one is added by hand.
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { view: v, setView } = now.current;
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) setView(zoomAt(v, Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top));
      else setView({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== ' ' || (e.target as HTMLElement).closest('input, select, textarea, button, a, dialog')) return;
      e.preventDefault();
      setSpace(e.type === 'keydown');
    };
    el.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, []);

  const toSheet = (e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect();
    return [(e.clientX - r.left - view.x) / view.zoom, (e.clientY - r.top - view.y) / view.zoom];
  };
  const group = (id: string) => sheet.current!.querySelector<SVGGElement>(`[data-layer="${id}"]`);
  const shifted = (groups: (SVGElement | null)[], dx: number, dy: number) =>
    groups.forEach((g) => g && (g.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : ''));

  const begin = (e: Press, actions: Partial<NonNullable<typeof drag.current>>) => {
    box.current!.setPointerCapture(e.pointerId);
    const nothing = () => {};
    const start = { from: toSheet(e), screen: [e.clientX, e.clientY] as Point, moved: false };
    drag.current = { ...start, update: nothing, done: nothing, undo: nothing, ...actions };
  };

  const startPan = (e: Press) => {
    const start = view;
    begin(e, {
      update: (_, [x, y]) =>
        p.setView({ ...start, x: start.x + x - drag.current!.screen[0], y: start.y + y - drag.current!.screen[1] }),
    });
  };
  const startMove = (e: Press, ids: string[]) => {
    const moving = topmost(canvas.layers, ids).filter((id) => canDrag(find(canvas.layers, id)!.layer));
    const groups = moving.map(group);
    const by = (to: Point): Point => [to[0] - drag.current!.from[0], to[1] - drag.current!.from[1]];
    begin(e, {
      update: (to) => shifted(groups, ...by(to)),
      done: (to) => {
        shifted(groups, 0, 0);
        if (moving.length) p.move(moving, ...by(to));
      },
      undo: () => shifted(groups, 0, 0),
    });
  };
  const startGround = (e: Press, frame: FrameLayer) => {
    const groups = frame.layers.map((l) => group(l.id));
    const by = (to: Point): Point => [to[0] - drag.current!.from[0], to[1] - drag.current!.from[1]];
    begin(e, {
      update: (to) => shifted(groups, ...by(to)),
      done: (to) => {
        const [dx, dy] = by(to);
        p.moveGround(frame.id, ...unproject(frame)(frame.x + frame.w / 2 - dx, frame.y + frame.h / 2 - dy));
      },
      undo: () => shifted(groups, 0, 0),
    });
  };
  const startCorner = (e: Press, frame: FrameLayer | ShapeLayer, corner: (typeof CORNERS)[number]) => {
    e.stopPropagation();
    const fixed: Point = [
      corner.endsWith('w') ? frame.x + frame.w : frame.x,
      corner.startsWith('n') ? frame.y + frame.h : frame.y,
    ];
    begin(e, {
      update: (to) => setRubber(between(fixed, to)),
      done: (to) => p.resizeFrame(frame.id, between(fixed, to)),
    });
  };

  /** An element grows from its middle. */
  const startSize = (e: Press, id: string, mark: Box, size: number) => {
    e.stopPropagation();
    const middle: Point = [mark.x + mark.w / 2, mark.y + mark.h / 2];
    const g = group(id);
    const by = (to: Point) =>
      Math.max(0.05, Math.hypot(to[0] - middle[0], to[1] - middle[1]) / (Math.hypot(mark.w, mark.h) / 2));
    const show = (k: number) => {
      if (!g) return;
      g.style.transformOrigin = `${middle[0]}px ${middle[1]}px`;
      g.style.transform = k === 1 ? '' : `scale(${k})`;
    };
    begin(e, {
      update: (to) => show(by(to)),
      done: (to) => {
        show(1);
        p.resizeElement(id, Math.min(5000, Math.max(0.5, size * by(to))));
      },
      undo: () => show(1),
    });
  };

  /** A place name goes anywhere. A street name slides along its street. */
  const startName = (e: Press, n: NameNote) => {
    if (!p.canEdit || lockedName(canvas, n.layer)) return begin(e, {});
    const layer = group(n.layer);
    if (n.kind === 'place') {
      const g = layer?.querySelector<SVGGElement>(`[data-label="${n.id}"]`);
      const [dx, dy] = (g?.getAttribute('transform')?.match(/-?[\d.]+/g) ?? ['0', '0']).map(Number);
      const from = offset(n);
      const by = (to: Point): Point => [to[0] - drag.current!.from[0], to[1] - drag.current!.from[1]];
      return begin(e, {
        update: (to) => {
          const [x, y] = by(to);
          shifted([g ?? null], dx + x || 0.001, dy + y);
        },
        done: (to) => {
          const [x, y] = by(to);
          p.moveName(n, { dx: from[0] + x, dy: from[1] + y });
        },
        undo: () => shifted([g ?? null], 0, 0),
      });
    }
    const text = layer?.querySelector(`[data-name="${n.id}"] textPath`);
    const grab = along(n.path!, toSheet(e)) - n.start!;
    const slide = (to: Point) => Math.min(n.room!, Math.max(0, along(n.path!, to) - grab - 3));
    begin(e, {
      update: (to) => text?.setAttribute('startOffset', String(3 + slide(to))),
      done: (to) => p.moveName(n, { along: n.room ? slide(to) / n.room : 0 }),
      undo: () => text?.setAttribute('startOffset', String(n.start)),
    });
  };
  const nameAt = ([x, y]: Point): NameNote | undefined => {
    const near = 3 / view.zoom;
    return p.names.find((n) =>
      n.boxes.some((b) => x > b[0] - near && x < b[2] + near && y > b[1] - near && y < b[3] + near),
    );
  };

  const down = (e: Press) => {
    if (e.button === 1 || (e.button === 0 && (p.tool === 'pan' || space))) return startPan(e);
    if (e.button !== 0) return;
    const at = toSheet(e);
    if (p.tool === 'names') {
      const n = nameAt(at);
      p.chooseName(n);
      return n && startName(e, n);
    }
    if (p.tool === 'text' && p.canEdit) {
      e.preventDefault();
      return p.addText(at);
    }
    if (p.tool === 'frame' && p.canEdit) {
      const from = at;
      return begin(e, { update: (to) => setRubber(between(from, to)), done: (to) => p.drawFrame(between(from, to)) });
    }
    if (p.tool === 'ground' && p.canEdit) {
      const frame = frameAt(canvas, at);
      if (frame) {
        p.select([frame.id]);
        return startGround(e, frame);
      }
      return startPan(e);
    }
    const id = (e.target as Element).closest('[data-layer]')?.getAttribute('data-layer');
    if (!id) return p.select([]);
    const many = e.shiftKey || e.ctrlKey || e.metaKey;
    if (many) return p.select(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]);
    const ids = topmost(canvas.layers, selection).some((s) => s === id || inside(canvas, s, id)) ? selection : [id];
    p.select(ids);
    if (p.canEdit) startMove(e, ids);
  };
  const moved = (e: Press) => {
    const at = toSheet(e);
    const d = drag.current;
    if (d) {
      if (!d.moved && Math.hypot(e.clientX - d.screen[0], e.clientY - d.screen[1]) < 3) return;
      d.moved = true;
      d.update(at, [e.clientX, e.clientY]);
      return;
    }
    const frame = frameAt(canvas, at);
    if (!frame) return p.pointer(null);
    const [x, y] = unproject(frame)(...at);
    p.pointer({ metres: Math.hypot(x - frame.cx, y - frame.cy) });
  };
  const up = (e: Press) => {
    const d = drag.current;
    if (!d) return;
    if (d.moved) d.done(toSheet(e));
    drag.current = null;
    setRubber(null);
  };
  const cancel = () => {
    drag.current?.undo();
    drag.current = null;
    setRubber(null);
  };

  const only = selection.length === 1 ? find(canvas.layers, selection[0])?.layer : undefined;
  const px = 1 / view.zoom;
  const handles =
    p.canEdit &&
    p.tool === 'select' &&
    (only?.kind === 'frame' || (only?.kind === 'shape' && !only.turn)) &&
    !only.locked &&
    !only.hidden;
  const element = p.canEdit && p.tool === 'select' && only?.kind === 'element' && only.items.length === 1 && !only.locked ? only : undefined; // prettier-ignore
  const { w, h, bleed, margin = 0 } = canvas;
  return (
    <div
      ref={box}
      className={`stage ${space ? 'pan' : p.tool}`}
      onPointerDown={down}
      onPointerMove={moved}
      onPointerUp={up}
      onPointerCancel={cancel}
      onPointerLeave={() => p.pointer(null)}
      onDragOver={(e) => {
        if (!p.canEdit || !e.dataTransfer.types.includes(DRAG)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        if (!p.canEdit) return;
        e.preventDefault();
        p.drop(e.dataTransfer, toSheet(e));
      }}
      role="application"
      aria-label="Canvas"
    >
      <div
        className="sheet"
        style={{ width: w * view.zoom, height: h * view.zoom, transform: `translate(${view.x}px, ${view.y}px)` }}
      >
        <div ref={sheet} className="drawing" style={{ filter: p.filter }} />
        <svg className="marks" viewBox={`0 0 ${w} ${h}`} strokeWidth={1.5 * px} fill="none">
          <rect className="bleed" x={-bleed} y={-bleed} width={w + 2 * bleed} height={h + 2 * bleed} />
          {margin > 0 && p.canEdit && (
            <rect
              className="margin"
              x={margin}
              y={margin}
              width={Math.max(0, w - 2 * margin)}
              height={Math.max(0, h - 2 * margin)}
              strokeDasharray={`${4 * px} ${4 * px}`}
            />
          )}
          {p.tool === 'names' &&
            p.names.map((n) =>
              n.kind === 'street'
                ? null
                : n.boxes.map((b) => (
                    <rect
                      key={nameKey(n)}
                      className="name"
                      x={b[0]}
                      y={b[1]}
                      width={b[2] - b[0]}
                      height={b[3] - b[1]}
                    />
                  )),
            )}
          {p.tool === 'names' && p.chosenName && <Chosen n={p.chosenName} px={px} />}
          {(p.tool === 'names' ? [] : marks).map((m, i) => (
            <rect key={i} className="mark" x={m.x} y={m.y} width={m.w} height={m.h} />
          ))}
          {rubber && <rect className="rubber" x={rubber.x} y={rubber.y} width={rubber.w} height={rubber.h} />}
          {handles &&
            CORNERS.map((c) => (
              <rect
                key={c}
                className={`handle ${c}`}
                x={only.x + (c.endsWith('e') ? only.w : 0) - 5 * px}
                y={only.y + (c.startsWith('s') ? only.h : 0) - 5 * px}
                width={10 * px}
                height={10 * px}
                onPointerDown={(e) => startCorner(e, only, c)}
              />
            ))}
          {element &&
            marks.length === 1 &&
            CORNERS.map((c) => (
              <rect
                key={c}
                className={`handle ${c}`}
                x={marks[0].x + (c.endsWith('e') ? marks[0].w : 0) - 5 * px}
                y={marks[0].y + (c.startsWith('s') ? marks[0].h : 0) - 5 * px}
                width={10 * px}
                height={10 * px}
                onPointerDown={(e) => startSize(e, element.id, marks[0], element.items[0].size)}
              />
            ))}
        </svg>
      </div>
    </div>
  );
}

/** The chosen name, or the place or street that has none. */
function Chosen({ n, px }: { n: NameNote; px: number }) {
  if (n.kind === 'street')
    return <polyline className="chosen-street" points={n.path?.map((q) => q.join()).join(' ')} strokeWidth={3 * px} />;
  const [l, t, r, b] = n.boxes[0] ?? [n.at[0] - 4, n.at[1] - 4, n.at[0] + 4, n.at[1] + 4];
  return <rect className="mark" x={l} y={t} width={r - l} height={b - t} />;
}

/** How far along a line the nearest spot to a point lies. */
export function along(path: Point[], [x, y]: Point): number {
  let [best, at, gone] = [Infinity, 0, 0];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const [dx, dy] = [path[i][0] - ax, path[i][1] - ay];
    const length = Math.hypot(dx, dy);
    const k = length ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length ** 2)) : 0;
    const off = Math.hypot(ax + dx * k - x, ay + dy * k - y);
    if (off < best) [best, at] = [off, gone + k * length];
    gone += length;
  }
  return at;
}

const inside = (canvas: NewCanvas, outer: string, id: string) => {
  const layer = find(canvas.layers, outer)?.layer;
  return !!layer && 'layers' in layer && !!find(layer.layers, id);
};

/** How many places of each type lie inside a frame. */
export function countPlaces(frame: FrameLayer, places: { type: string; x: number; y: number }[]): Map<string, number> {
  const at = project(frame);
  const found = new Map<string, number>();
  for (const place of places) {
    const [x, y] = at(place.x, place.y);
    if (x < frame.x || x > frame.x + frame.w || y < frame.y || y > frame.y + frame.h) continue;
    found.set(place.type, (found.get(place.type) ?? 0) + 1);
  }
  return found;
}
