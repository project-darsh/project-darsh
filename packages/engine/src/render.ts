import { color, findItem, firstFrame, fontsOf, project, styleOf, symbolOf, walk } from './scene.ts';
import type {
  BaseLayer,
  ElementLayer,
  FrameLayer,
  Layer,
  LocationLayer,
  LocationType,
  MapData,
  NamesLayer,
  PackItem,
  Point,
  Scene,
  SheetLayer,
  Style,
  TextLayer,
} from './types.ts';

export interface RenderOptions {
  /** Include the bleed around the sheet. */
  bleed?: boolean;
  /** Write style colours as print(name), so the print export can look up their CMYK values. */
  print?: boolean;
  /** Use layer ids in place of names, and let clicks pass through locked layers. */
  edit?: boolean;
}
type Box = [number, number, number, number];

/** Millimetres in one point. */
const PT = 25.4 / 72;
const MARK: Record<LocationType, string> = {
  metro: 'M-1-1H1V1H-1Z',
  stop: 'M-1 0A1 1 0 1 1 1 0A1 1 0 1 1-1 0Z',
  toilet: 'M-1-.6Q-1-1-.6-1H.6Q1-1 1-.6V.6Q1 1 .6 1H-.6Q-1 1-1 .6Z',
  hospital: 'M-.36-1H.36V-.36H1V.36H.36V1H-.36V.36H-1V-.36H-.36Z',
  school: 'M0-1L1 0L0 1L-1 0Z',
  garden: 'M0-1L.95.8H-.95Z',
};
const MARK_SIZE: Record<LocationType, number> = {
  metro: 3.6,
  stop: 2.1,
  toilet: 1.8,
  hospital: 2.1,
  school: 1.8,
  garden: 1.9,
};
/** For types that have no symbol yet. */
const markOf = (type: LocationType) => MARK[type] ?? MARK.stop;
const markSize = (type: LocationType) => MARK_SIZE[type] ?? MARK_SIZE.stop;
const ROAD_COLOUR = { 1: 'mainroad', 2: 'midroad', 3: 'streets', 4: 'paths' } as const;
const ROAD_WIDTH = { 1: 4.4, 2: 3, 3: 1.9, 4: 0.8 } as const;
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
const num = (n: number): string => (Math.round(n * 100) / 100).toString();
const line = (pts: Point[]): string => pts.map((p, i) => (i ? 'L' : 'M') + p.map(num).join(' ')).join('');

const inside = (frame: FrameLayer, [x, y]: Point, margin: number): boolean =>
  x > frame.x - margin && x < frame.x + frame.w + margin && y > frame.y - margin && y < frame.y + frame.h + margin;

/** A rough text width, the same on every computer, because the engine has no fonts to measure. */
function textWidth(text: string, size: number): number {
  let width = 0;
  for (const c of text) {
    if (/[\u0900-\u097f]/.test(c)) width += /[\u093c-\u094d\u0901-\u0903]/.test(c) ? 0.12 : 0.62;
    else width += /[il.,' ]/.test(c) ? 0.3 : 0.57;
  }
  return width * size;
}

const withPrintNames = (style: Style): Style => ({
  ...style,
  colors: Object.fromEntries(Object.entries(style.colors).map(([k, v]) => [k, style.print[k] ? `print(${k})` : v])),
});

/** Illustrator shows a group's id as its name, with _x20_ for a space. */
function layerNamer(): (name: string) => string {
  const used = new Map<string, number>();
  return (name) => {
    const id = [...name]
      .map((c, i) =>
        /[\p{L}\p{M}]/u.test(c) || (i && /[0-9.-]/.test(c)) ? c : `_x${c.codePointAt(0)!.toString(16).toUpperCase()}_`,
      )
      .join('');
    const count = (used.get(id) ?? 0) + 1;
    used.set(id, count);
    return count > 1 ? `${id}_${count - 1}_` : id;
  };
}

/**
 * Draws one canvas as SVG. The editor and the print export both call this, which is what keeps them the same.
 * It needs no browser, and the same scene and data always give the same text.
 */
export function render(scene: Scene, canvasId: string, data: MapData, options: RenderOptions = {}): string {
  const canvas = scene.canvases.find((c) => c.id === canvasId);
  if (!canvas) throw new Error(`There is no canvas ${canvasId} in this project.`);
  const style = options.print ? withPrintNames(styleOf(scene, canvas)) : styleOf(scene, canvas);
  const colors = { ...style.colors, ...scene.project.colors, ...canvas.colors };
  const bleed = options.bleed ? canvas.bleed : 0;
  const defs: string[] = [];
  const layerName = layerNamer();
  const colorOf = (layer: Layer, key?: string) => esc(color(scene, canvas, layer, key, style));
  const fonts = fontsOf(scene, canvas);
  const familyOf = (own?: string) =>
    `font-family="${esc([...(own ? [own] : []), fonts.latin, fonts.deva].map((f) => `'${f}',`).join('') + 'sans-serif')}"`;
  const family = familyOf();
  const edge = 0.28 * (style.halo ?? 1);
  /** Small map scales leave out the parts that the style says are too small to read. */
  const shows = (part: string, frame: FrameLayer) => frame.scale <= (style.visible?.[part] ?? Infinity);
  const bold = (kind: 'street' | 'place') => (style.bold?.includes(kind) ? ' font-weight="700"' : '');
  const sizeOf = (type: LocationType) => markSize(type) * (style.symbols?.[type]?.size ?? 1);

  // Space already used by symbols and names, so that names avoid each other.
  const taken: Box[] = [];
  const clashes = (a: Box) => taken.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);

  function reserve(): void {
    const frame = firstFrame(canvas!);
    let here = false;
    walk(canvas!.layers, (l) => {
      if (l.kind === 'sheet' && l.src === 'here' && !l.hidden) here = true;
    });
    if (frame && here) {
      const x = frame.x + frame.w / 2;
      const y = frame.y + frame.h / 2;
      taken.push([x - 5, y - 11, x + 36, y + 6]);
    }
    walk(canvas!.layers, (l, fr) => {
      if (!fr || l.kind !== 'loc' || fr.hidden || l.hidden || !shows(l.src, fr)) return;
      const at = project(fr);
      const z = sizeOf(l.src);
      for (const p of data.places) {
        if (p.type !== l.src) continue;
        const [x, y] = at(p.x, p.y);
        taken.push([x - z, y - z, x + z, y + z]);
      }
    });
  }

  function art(item: PackItem, x: number, y: number, size: number, tint?: string): string {
    const [vx, vy, vw, vh] = item.vb;
    const k = size / Math.max(vw, vh);
    let svg = item.svg;
    if (item.own) tint = undefined;
    // White stays white, so that a figure on a coloured square can still be seen.
    if (tint) svg = svg.replace(/(fill|stroke)="(?!none|#ffffff)[^"]*"/g, `$1="${esc(tint)}"`);
    const place = `translate(${num(x - (vw * k) / 2)} ${num(y - (vh * k) / 2)}) scale(${k.toFixed(5)})`;
    return `<g transform="${place} translate(${-vx} ${-vy})"${tint ? ` fill="${esc(tint)}"` : ''}>${svg}</g>`;
  }

  function drawBase(l: BaseLayer, frame: FrameLayer): string {
    const at = project(frame);
    const path = (pts: Point[]) => line(pts.map((p) => at(...p)));
    const visible = (pts: Point[], area = false) =>
      touches(
        frame,
        pts.map((p) => at(...p)),
        area,
      );
    const outlines = (rings: Point[][]) =>
      rings
        .filter((r) => visible(r, true))
        .map((r) => path(r) + 'Z')
        .join('');
    const zoom = Math.min(1.4, 2500 / frame.scale);
    switch (l.src) {
      case 'walk': {
        const [x, y] = at(...(data.station ?? [frame.cx, frame.cy]));
        const r = ((l.radius || 400) * 1000) / frame.scale;
        const circle = (look: string) => `<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" ${look}/>`;
        const look = style.walk ?? 'area';
        return (
          (look === 'circle' ? '' : circle(`fill="${colorOf(l)}"`)) +
          (look === 'area'
            ? ''
            : circle(`fill="none" stroke="${esc(colors.ink)}" stroke-width=".5" stroke-dasharray="2 1.5"`))
        );
      }
      case 'metroline':
        return `<path d="${data.metroLines
          .filter((m) => visible(m))
          .map(path)
          .join(
            '',
          )}" fill="none" stroke="${colorOf(l)}" stroke-width="${num((1.8 * zoom + 0.6) * (style.metroline ?? 1))}" stroke-dasharray="6 2"/>`;
      case 'water':
        return (
          `<path d="${data.waterLines
            .filter((w) => visible(w))
            .map(path)
            .join('')}" fill="none" stroke="${colorOf(l)}" stroke-width="${num(70000 / frame.scale)}"/>` +
          (data.waterAreas.length ? `<path d="${outlines(data.waterAreas)}" fill="${colorOf(l)}"/>` : '')
        );
      case 'parks':
        return data.parks
          .filter((p) => p.rings.some((r) => visible(r, true)))
          .map(
            (p) =>
              `<path data-id="${esc(p.id)}" d="${p.rings.map((r) => path(r) + 'Z').join('')}" fill="${colorOf(l)}"/>`,
          )
          .join('');
      case 'buildings':
        return `<path d="${outlines(data.buildings)}" fill="${colorOf(l)}"/>`;
      case 'streets':
        return drawStreets(l, frame, path, visible, zoom);
    }
  }

  function drawStreets(
    l: BaseLayer,
    frame: FrameLayer,
    path: (pts: Point[]) => string,
    visible: (pts: Point[]) => boolean,
    zoom: number,
  ): string {
    const edge = style.streets?.edge ?? 0;
    // Small streets first, so that main roads lie on top.
    const levels = ([4, 3, 2, 1] as const)
      .filter((lvl) => shows(ROAD_COLOUR[lvl], frame))
      .map((lvl) => ({
        lvl,
        width: ROAD_WIDTH[lvl] * (zoom * style.sizes.lines) * (style.streets?.widths?.[lvl - 1] ?? 1),
        streets: data.streets.filter((s) => s.lvl === lvl && visible(s.pts)),
      }));
    const stroke = (pts: Point[], look: string, width: number, id = '') =>
      `<path ${id}d="${path(pts)}" fill="none" stroke="${look}" stroke-width="${num(width)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    // All edges lie below all streets, so that crossings stay open. Footpaths have none.
    const edges = edge
      ? levels.flatMap(({ lvl, width, streets }) =>
          lvl === 4 ? [] : streets.map((s) => stroke(s.pts, esc(colors.streetedge ?? colors.paths), width + 2 * edge)),
        )
      : [];
    return [
      ...edges,
      ...levels.flatMap(({ lvl, width, streets }) =>
        streets.map((s) => stroke(s.pts, colorOf(l, ROAD_COLOUR[lvl]), width, `data-id="${esc(s.id)}" `)),
      ),
    ].join('');
  }

  function drawStreetNames(l: NamesLayer, frame: FrameLayer): string {
    const at = project(frame);
    const size = (l.size || style.sizes.street) * PT;
    const named = new Map<string, number>();
    let out = '';
    for (const street of data.streets) {
      if (street.lvl >= 4) continue;
      const run = longestRun(closer(street.pts.map((p) => at(...p))), (p) => inside(frame, p, -6));
      if (run.length < 2) continue;
      const pts = run[0][0] > run.at(-1)![0] ? run.slice().reverse() : run;
      const text = street.en + '\u2002' + street.mr;
      const need = textWidth(text, size);
      const length = pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
      if (length < need + 6) continue;

      const boxes = (from: number): Box[] => {
        const list: Box[] = [];
        for (let d = from; d < from + need; d += size * 1.5) {
          const [x, y] = pointAlong(pts, d);
          list.push([x - size * 0.7, y - size * 0.7, x + size * 0.7, y + size * 0.7]);
        }
        return list;
      };
      // Try the middle first, then further and further along the street.
      const start = [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92]
        .map((q) => 3 + (length - need - 6) * q)
        .find((from) => !boxes(from).some(clashes));
      if (start === undefined) continue;
      taken.push(...boxes(start));
      const pieces = (named.get(street.id) ?? 0) + 1;
      named.set(street.id, pieces);
      const id = esc(`${canvasId}-${l.id}-${street.id}${pieces > 1 ? `-${pieces}` : ''}`);
      defs.push(`<path id="${id}" d="${line(pts)}"/>`);
      out += `<text data-id="${esc(street.id)}" font-size="${num(size)}" dy="${num(size * 0.34)}"><textPath href="#${id}" startOffset="${num(start)}">${esc(text)}</textPath></text>`;
    }
    return `<g ${family} fill="${colorOf(l)}" stroke="${esc(colors.halo)}" stroke-width="${num(size * edge)}" stroke-linejoin="round" paint-order="stroke"${bold('street')}>${out}</g>`;
  }

  function drawLocations(l: LocationLayer, frame: FrameLayer): string {
    const at = project(frame);
    const size = (l.size || (l.src === 'metro' ? style.sizes.station : style.sizes.place)) * PT;
    const mark = sizeOf(l.src) * (l.scale || 1);
    const item = symbolOf(scene, canvas!, l);
    const halo = `stroke="${esc(colors.halo)}"`;
    let out = '';
    for (const p of data.places) {
      if (p.type !== l.src) continue;
      const [x, y] = at(p.x, p.y);
      if (!inside(frame, [x, y], 0)) continue;
      const moved = canvas!.adjust[l.id]?.[p.id] ?? {};
      if (moved.hidden) continue;
      const symbol = item
        ? art(item, x, y, mark * 2.6, l.keep ? undefined : color(scene, canvas!, l, undefined, style))
        : `<path d="${markOf(l.src)}" transform="translate(${num(x)} ${num(y)}) scale(${num(mark)})" fill="${colorOf(l)}" ${halo} stroke-width="${num(0.5 / mark)}"/>`;
      let label = '';
      if (l.labels !== false && shows('names', frame)) {
        const w = Math.max(textWidth(p.en, size), textWidth(p.mr, size));
        const h = size * 2.35;
        const gap = (item ? mark * 1.3 : mark) + 1;
        const choices: [number, number, 'start' | 'end' | 'middle'][] = [
          [x + gap, y - h / 2, 'start'],
          [x - gap - w, y - h / 2, 'end'],
          [x - w / 2, y - gap - h, 'middle'],
          [x - w / 2, y + gap, 'middle'],
          // Further away, for a place right under “You are here”.
          [x - gap - w - 2, y - h / 2, 'end'],
          [x - w / 2, y + gap + 3, 'middle'],
        ];
        const [left, top, anchor] =
          choices.find(
            ([a, b]) => a > frame.x + 1 && a + w < frame.x + frame.w - 1 && !clashes([a, b, a + w, b + h]),
          ) ?? choices[0];
        const tx = anchor === 'start' ? left : anchor === 'end' ? left + w : left + w / 2;
        const dx = moved.dx || 0;
        const dy = moved.dy || 0;
        taken.push([left + dx, top + dy, left + w + dx, top + h + dy]);
        const row = (text: string, ty: number) =>
          `<text ${halo} stroke-width="${num(size * edge)}" paint-order="stroke" x="${num(tx)}" y="${num(ty)}">${esc(text)}</text>`;
        label = `<g data-label="${esc(p.id)}" transform="translate(${num(dx)} ${num(dy)})" text-anchor="${anchor}" font-size="${num(size)}"${l.src === 'metro' ? ' font-weight="700"' : bold('place')}>${row(p.en, top + size)}${row(p.mr, top + size * 2.15)}</g>`;
      }
      out += `<g data-id="${esc(p.id)}">${symbol}${label}</g>`;
    }
    return `<g ${family} fill="${esc(l.ink || colors.ink)}" stroke-linejoin="round"><g class="halo">${out}</g></g>`;
  }

  function drawElements(l: ElementLayer, frame?: FrameLayer): string {
    return l.items
      .map((e, i) => {
        const [x, y] = frame ? project(frame)(e.x, e.y) : [e.x, e.y];
        const item = findItem(scene, e.item);
        return `<g data-el="${i}">${item ? art(item, x, y, e.size, l.color) : ''}</g>`;
      })
      .join('');
  }

  function drawText(l: TextLayer, frame?: FrameLayer): string {
    const [x, y] = frame ? project(frame)(l.x, l.y) : [l.x, l.y];
    const size = l.size * PT;
    const rows = l.text
      .split('\n')
      .map((t, i) => `<text x="${num(x)}" y="${num(y + i * size * 1.3)}">${esc(t)}</text>`);
    return `<g ${familyOf(l.font)} fill="${colorOf(l)}" font-size="${num(size)}"${l.bold ? ' font-weight="700"' : ''} data-el="0">${rows.join('')}</g>`;
  }

  function drawSheetItem(l: SheetLayer): string {
    const c = colorOf(l);
    const { x = 0, y = 0 } = l;
    const frame = firstFrame(canvas!);
    const text = (tx: number, ty: number, size: number, s: unknown, extra = '') =>
      `<text x="${num(tx)}" y="${num(ty)}" font-size="${num(size * PT)}" ${extra}>${esc(s)}</text>`;
    const wrap = (inner: string) => `<g ${family} fill="${c}" data-el="0">${inner}</g>`;
    switch (l.src) {
      case 'here': {
        if (!frame) return wrap('');
        const hx = frame.x + frame.w / 2;
        const hy = frame.y + frame.h / 2;
        const fill = esc(l.color || colors.here);
        const halo = esc(colors.halo);
        return `<g data-el="0" ${family}><circle cx="${num(hx)}" cy="${num(hy)}" r="4" fill="${fill}" stroke="${halo}" stroke-width=".8"/><path d="M${num(hx)} ${num(hy - 10)}l3 4.6h-6z" fill="${fill}" stroke="${halo}" stroke-width=".6"/><g fill="${esc(colors.ink)}" stroke="${halo}" stroke-width="1.1" paint-order="stroke" font-weight="700">${text(hx + 6, hy - 1, 12, 'You are here')}${text(hx + 6, hy + 4.6, 12, 'तुम्ही येथे आहात')}</g></g>`;
      }
      case 'north':
        if (!frame) return wrap('');
        return wrap(
          `<g transform="translate(${num(x)} ${num(y)}) rotate(${-frame.bearing})"><path d="M0-7L3.4 5L0 2.6L-3.4 5Z" fill="${c}"/><text y="-8.4" font-size="4" text-anchor="middle">N</text></g>`,
        );
      case 'scale': {
        if (!frame) return wrap('');
        const unit = frame.scale > 8000 ? 500 : 100;
        const w = (unit * 1000) / frame.scale;
        const bar = (left: number, look: string) =>
          `<path d="M${num(left)} ${num(y)}h${num(w)}v2h${num(-w)}z" ${look}/>`;
        return wrap(
          bar(x, `fill="${c}"`) +
            bar(x + w, `fill="none" stroke="${c}" stroke-width=".3"`) +
            text(x, y - 1.4, 8, '0') +
            text(x + w, y - 1.4, 8, unit) +
            text(x + 2 * w, y - 1.4, 8, `${2 * unit} m`),
        );
      }
      case 'credit':
        return wrap(text(x, y, 8, data.credit));
      case 'version':
        return wrap(text(x, y, 8, data.versionLine));
      case 'qr':
        return wrap(
          `<rect x="${num(x)}" y="${num(y)}" width="24" height="24" fill="none" stroke="${c}" stroke-width=".4" stroke-dasharray="1.5 1"/>` +
            text(x + 12, y + 11, 8, 'QR code', 'text-anchor="middle"') +
            text(x + 12, y + 15, 8, 'goes here', 'text-anchor="middle"'),
        );
    }
  }

  function drawFrame(l: FrameLayer): string {
    const id = esc(`clip-${canvasId}-${l.id}`);
    const box = `x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}"`;
    defs.push(`<clipPath id="${id}"><rect ${box}/></clipPath>`);
    return `<g clip-path="url(#${id})"><rect data-ground="1" ${box} fill="${esc(colors.ground)}"/>${paint(l.layers, l)}</g><rect ${box} fill="none" stroke="${esc(colors.ink)}" stroke-width=".3"/>`;
  }

  function drawLayer(l: Layer, frame?: FrameLayer): string {
    switch (l.kind) {
      case 'frame':
        return drawFrame(l);
      case 'group':
        return paint(l.layers, frame);
      case 'base':
        return frame && shows(l.src, frame) ? drawBase(l, frame) : '';
      case 'names':
        return frame && shows('streetnames', frame) ? drawStreetNames(l, frame) : '';
      case 'loc':
        return frame && shows(l.src, frame) ? drawLocations(l, frame) : '';
      case 'element':
        return drawElements(l, frame);
      case 'text':
        return drawText(l, frame);
      case 'sheet':
        return drawSheetItem(l);
    }
  }

  // The top of the layer list gets first claim on space for names, but is drawn last so that it lies on top.
  function paint(layers: Layer[], frame?: FrameLayer): string {
    return layers
      .map((l) => {
        if (l.hidden) return '';
        const inner = drawLayer(l, frame);
        const id = options.edit ? esc(`${canvasId}-${l.id}`) : layerName(l.name);
        const opacity = l.opacity !== undefined && l.opacity < 1 ? ` opacity="${l.opacity}"` : '';
        const locked = options.edit && l.locked ? ' pointer-events="none"' : '';
        return `<g id="${id}" data-layer="${esc(l.id)}" inkscape:groupmode="layer" inkscape:label="${esc(l.name)}"${opacity}${locked}>${inner}</g>`;
      })
      .reverse()
      .join('\n');
  }

  reserve();
  const body = paint(canvas.layers);
  const w = canvas.w + 2 * bleed;
  const h = canvas.h + 2 * bleed;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${w}mm" height="${h}mm" viewBox="${-bleed} ${-bleed} ${w} ${h}"><defs>${defs.join('')}</defs><rect data-paper="1" x="${-bleed}" y="${-bleed}" width="${w}" height="${h}" fill="${esc(colors.paper)}"/>\n${body}</svg>`;
}

/** Whether a line or an area shows in the frame, also when all its corners lie outside. */
function touches(frame: FrameLayer, pts: Point[], area: boolean): boolean {
  if (pts.some((p) => inside(frame, p, 12))) return true;
  const { x, y, w, h } = frame;
  const middle: Point = [x + w / 2, y + h / 2];
  let around = false;
  for (let i = area ? 0 : 1; i < pts.length; i++) {
    const a = pts.at(i - 1)!;
    const b = pts[i];
    // Cut the line down to the part that lies between the sides, then between the top and bottom.
    let from = 0;
    let to = 1;
    for (const [start, step, low, high] of [
      [a[0], b[0] - a[0], x, x + w],
      [a[1], b[1] - a[1], y, y + h],
    ]) {
      if (step === 0) {
        if (start < low || start > high) to = -1;
        continue;
      }
      const ends = [(low - start) / step, (high - start) / step];
      from = Math.max(from, Math.min(...ends));
      to = Math.min(to, Math.max(...ends));
    }
    if (from <= to) return true;
    if (a[1] > middle[1] !== b[1] > middle[1]) {
      if (middle[0] < a[0] + ((middle[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) around = !around;
    }
  }
  return area && around;
}

/** Adds points to long straight pieces, so that a name can use the part inside the frame. */
function closer(pts: Point[]): Point[] {
  const all = pts.slice(0, 1);
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const length = Math.hypot(bx - ax, by - ay);
    const steps = length > 30 ? Math.min(Math.ceil(length / 10), 2000) : 1;
    for (let n = 1; n < steps; n++) all.push([ax + ((bx - ax) * n) / steps, ay + ((by - ay) * n) / steps]);
    all.push(pts[i]);
  }
  return all;
}

/** The longest unbroken stretch of points that pass the test. */
function longestRun(pts: Point[], keep: (p: Point) => boolean): Point[] {
  let run: Point[] = [];
  let best: Point[] = [];
  for (const p of pts) {
    if (keep(p)) run.push(p);
    else {
      if (run.length > best.length) best = run;
      run = [];
    }
  }
  return run.length > best.length ? run : best;
}

function pointAlong(pts: Point[], distance: number): Point {
  let left = distance;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const h = Math.hypot(bx - ax, by - ay);
    if (left <= h) return [ax + ((bx - ax) * left) / h, ay + ((by - ay) * left) / h];
    left -= h;
  }
  return pts.at(-1)!;
}
