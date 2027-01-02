import type { Canvas, FrameLayer, Layer, LocationType, SheetSource } from './types.ts';

export interface StartOptions {
  w: number;
  h: number;
  bleed: number;
  margin: number;
  style: Canvas['style'];
  /** Map position of the viewer. */
  cx: number;
  cy: number;
  scale: number;
  bearing: number;
  title: string;
  types: { code: LocationType; name: string }[];
}
export type NewCanvas = Omit<Canvas, 'id' | 'name'>;

const round = (n: number) => Math.round(n * 10) / 10;
type Rest<T> = T extends Layer ? Omit<T, 'id' | 'name' | 'locked' | 'hidden'> : never;
export const layer = (id: string, name: string, rest: Rest<Layer>, locked = false) =>
  ({ id, name, locked, hidden: false, ...rest }) as Layer;

const BASE = [
  ['metroline', 'Metro line'],
  ['streets', 'Streets'],
  ['buildings', 'Buildings'],
  ['water', 'Water'],
  ['parks', 'Parks'],
] as const;

/** The layers of a new map frame. Base map layers start locked, so that they are not moved by accident. */
export function mapLayers(prefix: string, types: StartOptions['types'], detail: boolean): Layer[] {
  return [
    ...types.map((t) =>
      layer(`${prefix}-${t.code}`, t.name, {
        kind: 'loc',
        src: t.code,
        ...(detail ? {} : { labels: false, scale: 0.55 }),
      }),
    ),
    ...(detail ? [layer(`${prefix}-names`, 'Street names', { kind: 'names' })] : []),
    ...BASE.filter(([src]) => detail || src !== 'buildings').map(([src, name]) =>
      layer(`${prefix}-${src}`, name, { kind: 'base', src }, true),
    ),
    ...(detail ? [layer(`${prefix}-walk`, 'Walk range', { kind: 'base', src: 'walk', radius: 400 }, true)] : []),
  ];
}

export function blankCanvas(o: StartOptions): NewCanvas {
  return { w: o.w, h: o.h, bleed: o.bleed, margin: o.margin, style: o.style, adjust: {}, colors: {}, layers: [] };
}

/** The area map template: title, a large map, and a strip with the inset, scale and credits that fits the sheet. */
export function areaMap(o: StartOptions): NewCanvas {
  const m = Math.min(o.margin, o.w / 8, o.h / 8);
  const u = Math.min(o.w, o.h) / 420;
  const tall = o.h >= o.w;
  const top = m + 34 * u;
  const strip = (tall ? 140 : 44) * u;
  const bottom = o.h - m - strip;
  const frame = (id: string, name: string, box: Partial<FrameLayer>, layers: Layer[], scale: number) =>
    layer(id, name, {
      kind: 'frame', x: m, y: top, w: 0, h: 0, cx: o.cx, cy: o.cy, bearing: o.bearing, ...box, scale, layers,
    }); // prettier-ignore
  const inset = strip - 12 * u;
  const left = tall ? m + inset + 14 * u : m;
  const size = (pt: number) => Math.max(6, Math.round(pt * u));
  const code = Math.round(Math.min(50, Math.max(20, 40 * u)));
  const sheet = (src: SheetSource, name: string, x: number, y: number) =>
    layer(src, name, { kind: 'sheet', src, x: round(x), y: round(y) });
  return {
    ...blankCanvas(o),
    layers: [
      sheet('here', 'You are here', 0, 0),
      layer('title', 'Title', {
        kind: 'text',
        text: o.title,
        x: m,
        y: round(m + 12.5 * u),
        size: size(34),
        bold: true,
      }),
      frame(
        'area',
        'Area map',
        { w: round(o.w - 2 * m), h: round(bottom - top) },
        mapLayers('area', o.types, true),
        o.scale,
      ),
      ...(tall
        ? [
            frame(
              'inset', 'Planner inset', { y: round(bottom + 12 * u), w: round(inset), h: round(inset) },
              mapLayers('inset', o.types.filter((t) => t.code === 'metro'), false),
              Math.round((o.scale * 8) / 500) * 500,
            ), // prettier-ignore
          ]
        : []),
      sheet('north', 'North arrow', tall ? o.w - m - 8 : o.w - m - 36, bottom + 20 * u + 6),
      sheet('scale', 'Scale bar', left, bottom + (tall ? 20 : 14) * u),
      { ...sheet('qr', 'QR code', o.w - m - code, o.h - m - code - 4), size: code } as Layer,
      // A very small sheet has no room for the key.
      ...(u < 0.7
        ? []
        : [
            {
              ...sheet('key', 'Key', tall ? left : m + 110 * u, bottom + (tall ? 36 : 8) * u),
              size: Math.max(9, size(10)),
              cols: tall ? 2 : 3,
            } as Layer,
          ]),
      sheet('credit', 'Data credit', left, o.h - m - 6),
      sheet('version', 'Version line', left, o.h - m - 1),
    ],
  };
}
