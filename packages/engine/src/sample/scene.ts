import { LOCATION_TYPES } from '../scene.ts';
import { FONTS, STARTER_STYLES } from '../styles.ts';
import { SCENE_FORMAT, type Layer, type Scene } from '../types.ts';

// The scene file a new test project opens with.
const L = (id: string, kind: Layer['kind'], name: string, x: object) =>
  ({ id, kind, name, locked: false, hidden: false, ...x }) as Layer;
const map = (p: string, full: boolean): Layer[] => [
  ...(full
    ? [
        L(p + 'pick', 'element', 'My icons', {
          items: [
            { item: 'starter-tree', x: 262, y: -215, size: 9 },
            { item: 'starter-tree', x: 330, y: -180, size: 9 },
          ],
        }),
      ]
    : []),
  ...(full ? (['metro', 'stop', 'hospital', 'toilet', 'school', 'garden'] as const) : (['metro'] as const)).map((t) =>
    L(p + t, 'loc', LOCATION_TYPES[t], { src: t, labels: full, ...(full ? {} : { scale: 0.55 }) }),
  ),
  ...(full ? [L(p + 'names', 'names', 'Street names', { locked: true })] : []),
  L(p + 'line', 'base', 'Metro line', { src: 'metroline', locked: true }),
  L(p + 'streets', 'base', 'Streets', { src: 'streets', locked: true }),
  ...(full ? [L(p + 'bld', 'base', 'Buildings', { src: 'buildings', locked: true })] : []),
  L(p + 'water', 'base', 'Water', { src: 'water', locked: true }),
  L(p + 'parks', 'base', 'Parks', { src: 'parks', locked: true }),
  ...(full ? [L(p + 'walk', 'base', 'Walk range, 400 m', { src: 'walk', radius: 400, locked: true })] : []),
];
const sheet = (): Layer[] => [
  L('here', 'sheet', 'You are here', { src: 'here' }),
  L('title', 'text', 'Title', { text: 'Test Station\nचाचणी स्थानक', x: 20, y: 27, size: 34, bold: true }),
];
const rest = (x: number[], y: number[]): Layer[] => [
  L('north', 'sheet', 'North arrow', { src: 'north', x: x[0], y: y[0] }),
  L('scale', 'sheet', 'Scale bar', { src: 'scale', x: x[1], y: y[1] }),
  L('qr', 'sheet', 'QR code', { src: 'qr', x: x[2], y: y[2] }),
  L('credit', 'sheet', 'Data credit', { src: 'credit', x: x[3], y: y[3] }),
  L('version', 'sheet', 'Version line', { src: 'version', x: x[3], y: y[3] + 5 }),
];
export const sampleScene = (): Scene => ({
  format: SCENE_FORMAT,
  project: { name: 'Test project', colors: {} },
  fonts: FONTS,
  styles: STARTER_STYLES,
  packs: [
    {
      id: 'starter',
      name: 'Starter icons',
      licence: 'Made for this test',
      items: [
        {
          id: 'starter-tree',
          name: 'Tree',
          vb: [0, 0, 24, 24],
          svg: '<path d="M10.8 14h2.4v8h-2.4z" fill="#6b4a2b"/><circle cx="12" cy="9" r="7" fill="#3f8f45"/>',
        },
        {
          id: 'starter-info',
          name: 'Information',
          vb: [0, 0, 24, 24],
          svg: '<circle cx="12" cy="12" r="11" fill="#1f5fbf"/><path d="M10.6 10h2.8v8h-2.8zM10.6 5.6h2.8v2.8h-2.8z" fill="#ffffff"/>',
        },
        {
          id: 'starter-star',
          name: 'Star',
          vb: [0, 0, 24, 24],
          svg: '<path d="M12 1.6l3.2 6.8 7.3.9-5.4 5.1 1.4 7.4L12 18.1l-6.5 3.7 1.4-7.4L1.500 9.300l7.300-.9z" fill="#e0a100"/>',
        },
        {
          id: 'starter-seat',
          name: 'Seat',
          vb: [0, 0, 24, 24],
          svg: '<path d="M4 5h2.500v7H19v2.500h-1.500V20H15v-5.500H7V20H4z" fill="#7a4b1e"/>',
        },
      ],
    },
  ],
  canvases: [
    {
      id: 'a',
      name: 'Sign 1, east exit',
      w: 420,
      h: 594,
      bleed: 3,
      style: { id: 'light', ver: 1 },
      adjust: {},
      colors: {},
      layers: [
        ...sheet(),
        L('area', 'frame', 'Area map', {
          x: 20,
          y: 54,
          w: 380,
          h: 380,
          cx: 0,
          cy: 0,
          scale: 2500,
          bearing: 125,
          layers: map('a-', true),
        }),
        L('plan', 'frame', 'Planner inset', {
          x: 20,
          y: 446,
          w: 128,
          h: 128,
          cx: 0,
          cy: 0,
          scale: 21000,
          bearing: 125,
          layers: map('p-', false),
        }),
        ...rest([384, 162, 376, 162], [30, 456, 546, 565]),
      ],
    },
    {
      id: 'b',
      name: 'Sign 2, west exit',
      w: 420,
      h: 297,
      bleed: 3,
      style: { id: 'dark', ver: 1 },
      adjust: {},
      colors: {},
      layers: [
        ...sheet(),
        L('area', 'frame', 'Area map', {
          x: 20,
          y: 54,
          w: 380,
          h: 205,
          cx: -150,
          cy: 40,
          scale: 2500,
          bearing: 290,
          layers: map('a-', true),
        }),
        ...rest([384, 20, 376, 160], [30, 272, 264, 272]),
      ],
    },
  ],
});
