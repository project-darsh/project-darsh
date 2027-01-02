// Turns the drawing engine's SVG into a print PDF: CMYK colours, named layers, embedded fonts, true size.
import bidiFactory from 'bidi-js';
import * as hb from 'harfbuzzjs';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import path from 'node:path';

type M = [number, number, number, number, number, number];
type Ink = [number, number, number, number];
type Node = { tag: string; a: Record<string, string>; kids: (Node | string)[] };
type Seg = [string, ...number[]];
type State = Record<string, string>;
export type Fonts = Record<string, { regular: string; bold?: string }>;
export type Options = { bleed: number; title: string; print: Record<string, Ink>; fonts: Fonts; outlines?: boolean };

const n = (v: number) => {
  const s = v.toFixed(4).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

function parse(s: string): Node {
  const ent = (t: string) =>
    t.replace(/&(#x?[\da-f]+|\w+);/gi, (_, e) =>
      e[0] === '#'
        ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))
        : (({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as any)[e] ?? ''),
    );
  const root: Node = { tag: '', a: {}, kids: [] },
    st = [root];
  for (const m of s.matchAll(
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g,
  )) {
    if (m[5]) {
      st.at(-1)!.kids.push(ent(m[5]));
      continue;
    }
    if (!m[2]) continue;
    if (m[1]) {
      st.pop();
      continue;
    }
    const a: Record<string, string> = {};
    for (const q of m[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[q[1]] = ent(q[2] ?? q[3]);
    const e = { tag: m[2], a, kids: [] };
    st.at(-1)!.kids.push(e);
    if (!m[4]) st.push(e);
  }
  return root.kids.find((k) => typeof k !== 'string') as Node;
}
function transform(t = ''): M {
  let r: M = [1, 0, 0, 1, 0, 0];
  for (const m of t.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = m[2]
        .trim()
        .split(/[\s,]+/)
        .map(Number),
      R = Math.PI / 180;
    if (m[1] === 'matrix') r = mul(r, v as M);
    if (m[1] === 'translate') r = mul(r, [1, 0, 0, 1, v[0], v[1] || 0]);
    if (m[1] === 'scale') r = mul(r, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
    if (m[1] === 'rotate') {
      const c = Math.cos(v[0] * R),
        s = Math.sin(v[0] * R),
        x = v[1] || 0,
        y = v[2] || 0;
      r = mul(mul(mul(r, [1, 0, 0, 1, x, y]), [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -x, -y]);
    }
    if (m[1] === 'skewX') r = mul(r, [1, 0, Math.tan(v[0] * R), 1, 0, 0]);
    if (m[1] === 'skewY') r = mul(r, [1, Math.tan(v[0] * R), 0, 1, 0, 0]);
  }
  return r;
}
// path data to absolute m, l, c, h segments
export function segments(d: string): Seg[] {
  const out: Seg[] = [];
  let x = 0,
    y = 0,
    sx = 0,
    sy = 0,
    px = 0,
    py = 0,
    last = '';
  for (const m of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
    let c = m[1];
    const C = c.toUpperCase(),
      rel = c !== C,
      len = ({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 } as any)[C];
    if (C === 'Z') {
      out.push(['h']);
      x = sx;
      y = sy;
      last = 'Z';
      continue;
    }
    const v: number[] = [];
    let s = m[2],
      i = 0;
    while (true) {
      s = s.replace(/^[\s,]+/, '');
      if (!s) break;
      const flag = C === 'A' && (i % 7 === 3 || i % 7 === 4),
        q = flag ? s.match(/^[01]/) : s.match(/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
      if (!q) break;
      v.push(+q[0]);
      s = s.slice(q[0].length);
      i++;
    }
    for (let k = 0; k + len <= v.length; k += len) {
      const a = v.slice(k, k + len),
        X = (i: number) => a[i] + (rel ? x : 0),
        Y = (i: number) => a[i] + (rel ? y : 0);
      const curve = (a1: number, b1: number, a2: number, b2: number, e: number, f: number) => {
        out.push(['c', a1, b1, a2, b2, e, f]);
        x = e;
        y = f;
      };
      if (C === 'M') {
        x = X(0);
        y = Y(1);
        if (k) out.push(['l', x, y]);
        else {
          out.push(['m', x, y]);
          sx = x;
          sy = y;
        }
      } else if (C === 'L') {
        x = X(0);
        y = Y(1);
        out.push(['l', x, y]);
      } else if (C === 'H') {
        x = X(0);
        out.push(['l', x, y]);
      } else if (C === 'V') {
        y = a[0] + (rel ? y : 0);
        out.push(['l', x, y]);
      } else if (C === 'C') {
        const q = [X(0), Y(1), X(2), Y(3), X(4), Y(5)];
        px = q[2];
        py = q[3];
        curve(...(q as [number, number, number, number, number, number]));
      } else if (C === 'S') {
        const u = 'CS'.includes(last) && last ? [2 * x - px, 2 * y - py] : [x, y],
          q = [X(0), Y(1), X(2), Y(3)];
        px = q[0];
        py = q[1];
        curve(u[0], u[1], q[0], q[1], q[2], q[3]);
      } else if (C === 'Q' || C === 'T') {
        const u = C === 'Q' ? [X(0), Y(1)] : 'QT'.includes(last) && last ? [2 * x - px, 2 * y - py] : [x, y],
          e = C === 'Q' ? [X(2), Y(3)] : [X(0), Y(1)];
        px = u[0];
        py = u[1];
        curve(
          x + (2 / 3) * (px - x),
          y + (2 / 3) * (py - y),
          e[0] + (2 / 3) * (px - e[0]),
          e[1] + (2 / 3) * (py - e[1]),
          e[0],
          e[1],
        );
      } else if (C === 'A') {
        const e = X(5),
          f = Y(6);
        let rx = Math.abs(a[0]),
          ry = Math.abs(a[1]);
        if (!rx || !ry) {
          out.push(['l', e, f]);
          x = e;
          y = f;
        } else if (e !== x || f !== y) {
          const t = (a[2] * Math.PI) / 180,
            co = Math.cos(t),
            si = Math.sin(t),
            dx = (x - e) / 2,
            dy = (y - f) / 2,
            x1 = co * dx + si * dy,
            y1 = -si * dx + co * dy,
            L = (x1 * x1) / rx / rx + (y1 * y1) / ry / ry;
          if (L > 1) {
            rx *= Math.sqrt(L);
            ry *= Math.sqrt(L);
          }
          const w =
              Math.sqrt(
                Math.max(
                  0,
                  (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1),
                ),
              ) * (a[3] === a[4] ? -1 : 1),
            cx1 = (w * rx * y1) / ry,
            cy1 = (-w * ry * x1) / rx,
            cx = co * cx1 - si * cy1 + (x + e) / 2,
            cy = si * cx1 + co * cy1 + (y + f) / 2;
          const t0 = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
          let dt = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - t0;
          if (a[4] && dt < 0) dt += 2 * Math.PI;
          if (!a[4] && dt > 0) dt -= 2 * Math.PI;
          const N = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9),
            h = dt / N,
            kk = (4 / 3) * Math.tan(h / 4),
            pt = (u: number, v: number) => [cx + co * rx * u - si * ry * v, cy + si * rx * u + co * ry * v];
          for (let j = 0; j < N; j++) {
            const p = t0 + j * h,
              q = p + h,
              A = pt(Math.cos(p) - kk * Math.sin(p), Math.sin(p) + kk * Math.cos(p)),
              B = pt(Math.cos(q) + kk * Math.sin(q), Math.sin(q) - kk * Math.cos(q)),
              E = j === N - 1 ? [e, f] : pt(Math.cos(q), Math.sin(q));
            curve(A[0], A[1], B[0], B[1], E[0], E[1]);
          }
        }
      }
      last = C;
    }
  }
  return out;
}
function shapeOf(e: Node): Seg[] | null {
  const g = (k: string) => parseFloat(e.a[k] || '0') || 0;
  if (e.tag === 'path') return segments(e.a.d || '');
  if (e.tag === 'rect') {
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(g);
    let r = Math.min(g('rx') || g('ry'), w / 2),
      s = Math.min(g('ry') || g('rx'), h / 2);
    if (!w || !h) return [];
    return segments(
      r && s
        ? `M${x + r} ${y}H${x + w - r}A${r} ${s} 0 0 1 ${x + w} ${y + s}V${y + h - s}A${r} ${s} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${s} 0 0 1 ${x} ${y + h - s}V${y + s}A${r} ${s} 0 0 1 ${x + r} ${y}Z`
        : `M${x} ${y}H${x + w}V${y + h}H${x}Z`,
    );
  }
  if (e.tag === 'circle' || e.tag === 'ellipse') {
    const x = g('cx'),
      y = g('cy'),
      r = g('r') || g('rx'),
      s = g('r') || g('ry');
    return r ? segments(`M${x - r} ${y}A${r} ${s} 0 1 1 ${x + r} ${y}A${r} ${s} 0 1 1 ${x - r} ${y}Z`) : [];
  }
  if (e.tag === 'line')
    return [
      ['m', g('x1'), g('y1')],
      ['l', g('x2'), g('y2')],
    ];
  if (e.tag === 'polygon' || e.tag === 'polyline')
    return segments('M' + (e.a.points || '') + (e.tag === 'polygon' ? 'Z' : ''));
  return null;
}
const segText = (s: Seg[]) =>
  s
    .map(
      (q) =>
        q
          .slice(1)
          .map((v) => n(v as number))
          .join(' ') +
        (q.length > 1 ? ' ' : '') +
        q[0],
    )
    .join('\n');

const NAMED: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  gray: '#808080',
  grey: '#808080',
  orange: '#ffa500',
  purple: '#800080',
  navy: '#000080',
  teal: '#008080',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00ff00',
  aqua: '#00ffff',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  silver: '#c0c0c0',
  currentcolor: '#000000',
};
const toInk = (r: number, g: number, b: number): Ink => {
  const k = 1 - Math.max(r, g, b);
  return k >= 1 ? [0, 0, 0, 100] : ([r, g, b].map((v) => ((1 - v - k) / (1 - k)) * 100).concat(k * 100) as Ink);
};

class Face {
  font: hb.Font;
  upem: number;
  has: Set<number>;
  used = new Map<number, string>();
  data: Uint8Array;
  name: string;
  label: string;
  asc: number;
  desc: number;
  constructor(file: string, i: number) {
    this.data = fs.readFileSync(file);
    const f = new hb.Face(new hb.Blob(this.data));
    if (Object.keys(f.getAxisInfos()).length) throw Error(`${file} is a variable font. Give a fixed-weight file.`);
    this.font = new hb.Font(f);
    this.upem = f.upem;
    this.has = new Set(f.collectUnicodes());
    this.name = 'F' + i;
    this.label = path.basename(file).replace(/\.\w+$/, '');
    const h = f.referenceTable('hhea')!,
      v = new DataView(h.buffer, h.byteOffset);
    this.asc = (v.getInt16(4) * 1000) / this.upem;
    this.desc = (v.getInt16(6) * 1000) / this.upem;
  }
  width(g: number) {
    return (this.font.glyphHAdvance(g) * 1000) / this.upem;
  }
}
type Glyph = { f: Face; g: number; x: number; dx: number; dy: number; adv: number };
/** Lengths are shares of its text size z. */
type Cluster = { glyphs: Glyph[]; adv: number; z: number };
/** A stretch of text in one look. */
type Span = { s: string; st: State };

const bidi = bidiFactory();
/** Letters of these have to be shaped by rules of their own. */
const SCRIPTS = [
  'Latin', 'Devanagari', 'Arabic', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala',
  'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Hebrew', 'Syriac', 'Thaana', 'Cyrillic', 'Greek', 'Meetei_Mayek', 'Ol_Chiki',
].map((s) => new RegExp(`\\p{Script=${s}}`, 'u')); // prettier-ignore
const scriptOf = (c: string) => (/\p{L}/u.test(c) ? SCRIPTS.findIndex((s) => s.test(c)) : undefined);

async function subset(f: Face): Promise<Uint8Array> {
  const w = path.join(path.dirname(createRequire(import.meta.url).resolve('harfbuzzjs')), 'harfbuzz-subset.wasm'),
    mod = await WebAssembly.compile(fs.readFileSync(w)),
    imp: any = {};
  for (const i of WebAssembly.Module.imports(mod)) (imp[i.module] ??= {})[i.name] = () => 0;
  const e = (await WebAssembly.instantiate(mod, imp)).exports as any;
  e._initialize?.();
  const p = e.malloc(f.data.length);
  new Uint8Array(e.memory.buffer).set(f.data, p);
  const face = e.hb_face_create(e.hb_blob_create(p, f.data.length, 2, 0, 0), 0),
    inp = e.hb_subset_input_create_or_fail(),
    set = e.hb_subset_input_glyph_set(inp);
  for (const g of f.used.keys()) e.hb_set_add(set, g);
  e.hb_subset_input_set_flags(inp, 2 | 0x10 /* keep glyph numbers, keep .notdef shape */);
  const out = e.hb_subset_or_fail(face, inp);
  if (!out) throw Error('Could not reduce font ' + f.label);
  const b = e.hb_face_reference_blob(out);
  return new Uint8Array(e.memory.buffer).slice(
    e.hb_blob_get_data(b, 0),
    e.hb_blob_get_data(b, 0) + e.hb_blob_get_length(b),
  );
}
function png(b: Buffer): { w: number; h: number; px: Uint8Array } {
  let i = 8,
    w = 0,
    h = 0,
    t = 0,
    pal: Buffer | null = null,
    tr: Buffer | null = null;
  const z: Buffer[] = [];
  while (i < b.length) {
    const l = b.readUInt32BE(i),
      k = b.toString('latin1', i + 4, i + 8),
      d = b.subarray(i + 8, i + 8 + l);
    if (k === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      t = d[9];
      if (d[8] !== 8 || d[12]) throw Error('only 8-bit, non-interlaced PNG files can be printed');
    }
    if (k === 'PLTE') pal = d;
    if (k === 'tRNS') tr = d;
    if (k === 'IDAT') z.push(d);
    i += l + 12;
  }
  const c = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as any)[t],
    r = zlib.inflateSync(Buffer.concat(z)),
    L = w * c,
    o = new Uint8Array(L * h),
    px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = r[y * (L + 1)];
    for (let x = 0; x < L; x++) {
      const A = x >= c ? o[y * L + x - c] : 0,
        B = y ? o[(y - 1) * L + x] : 0,
        C = x >= c && y ? o[(y - 1) * L + x - c] : 0,
        p = A + B - C,
        pa = Math.abs(p - A),
        pb = Math.abs(p - B),
        pc = Math.abs(p - C);
      o[y * L + x] = r[y * (L + 1) + 1 + x] + [0, A, B, (A + B) >> 1, pa <= pb && pa <= pc ? A : pb <= pc ? B : C][f];
    }
  }
  for (let j = 0; j < w * h; j++) {
    const q = o.subarray(j * c, j * c + c);
    px.set(
      t === 3
        ? [pal![q[0] * 3], pal![q[0] * 3 + 1], pal![q[0] * 3 + 2], tr?.[q[0]] ?? 255]
        : t === 0
          ? [q[0], q[0], q[0], 255]
          : t === 4
            ? [q[0], q[0], q[0], q[1]]
            : t === 2
              ? [q[0], q[1], q[2], 255]
              : [...q],
      j * 4,
    );
  }
  return { w, h, px };
}

export async function toPdf(svg: string, o: Options): Promise<{ pdf: Buffer; warnings: string[] }> {
  const root = parse(svg),
    warnings = new Set<string>(),
    objs: (string | Buffer)[] = [],
    K = 72 / 25.4;
  const add = (s: string | Buffer = '') => objs.push(s),
    stream = (d: Buffer | Uint8Array | string, dict = '') => {
      const z = zlib.deflateSync(typeof d === 'string' ? Buffer.from(d, 'latin1') : d, { level: 9 });
      return Buffer.concat([
        Buffer.from(`<<${dict}/Filter/FlateDecode/Length ${z.length}>>\nstream\n`),
        z,
        Buffer.from('\nendstream'),
      ]);
    };
  const U = (s: string) => {
    let h = 'FEFF';
    for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0');
    return `<${h.toUpperCase()}>`;
  };
  const catalog = add(),
    pages = add(),
    page = add(),
    resId = add();
  const [vx, vy, vw, vh] = root.a.viewBox.split(' ').map(Number),
    byId = new Map<string, Node>();
  (function idx(e: Node) {
    if (e.a.id) byId.set(e.a.id, e);
    e.kids.forEach((k) => typeof k !== 'string' && idx(k));
  })(root);
  const faces = new Map<string, Face>(),
    gs = new Map<string, number>(),
    xo: number[] = [],
    sh: number[] = [],
    ocgs: { id: number; kids: any[] }[] = [];
  let buf: string[] = [];
  const put = (s: string) => buf.push(s);

  const rgb = (c: string): [number, number, number] => {
    c = c.trim().toLowerCase();
    c = NAMED[c] || c;
    let m = c.match(/^#([\da-f]{3})$/);
    if (m) c = '#' + [...m[1]].map((q) => q + q).join('');
    if (/^#[\da-f]{6}$/.test(c)) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as any;
    const q = c.match(/^rgb\(([^)]+)\)$/);
    if (q)
      return q[1]
        .split(/[\s,]+/)
        .filter(Boolean)
        .slice(0, 3)
        .map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : +v / 255)) as any;
    warnings.add(`Colour "${c}" is not known and was printed black.`);
    return [0, 0, 0];
  };
  const ink = (c: string): Ink => {
    const m = c.match(/^print\(([\w-]+)\)$/);
    if (m) {
      const v = o.print[m[1]];
      if (!v) throw Error('No print colour for ' + m[1]);
      return v;
    }
    const v = toInk(...rgb(c));
    // Pure black and white are the same in every ink.
    if (/^(#000000|#ffffff|black|white)$/.test(c)) return v;
    warnings.add(
      `${c} has no CMYK value of its own, so it was converted automatically to ${v.map(Math.round).join(', ')}.`,
    );
    return v;
  };
  const setInk = (c: string, op: string) =>
    put(
      ink(c)
        .map((v) => n(v / 100))
        .join(' ') +
        ' ' +
        op,
    );
  const alpha = (f: number, s: number) => {
    if (f >= 1 && s >= 1) return;
    const k = `/ca ${n(f)}/CA ${n(s)}`;
    if (!gs.has(k)) gs.set(k, add(`<</Type/ExtGState${k}>>`));
    put(`/G${gs.get(k)} gs`);
  };
  const pen = (st: State) => {
    put(
      `${n(parseFloat(st['stroke-width'] ?? '1'))} w ${({ butt: 0, round: 1, square: 2 } as any)[st['stroke-linecap']] ?? 0} J ${({ miter: 0, round: 1, bevel: 2 } as any)[st['stroke-linejoin']] ?? 0} j ${n(+(st['stroke-miterlimit'] || 4))} M [${(
        st['stroke-dasharray'] || ''
      )
        .replace('none', '')
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((v) => n(parseFloat(v)))
        .join(' ')}] 0 d`,
    );
  };

  // ---- text ----
  const face = (fam: string, bold: boolean) => {
    const f = o.fonts[fam];
    if (!f) return null;
    if (bold && !f.bold) warnings.add(`${fam} has no bold file, so its regular weight was used.`);
    const p = bold && f.bold ? f.bold : f.regular;
    if (!faces.has(p)) faces.set(p, new Face(p, faces.size + 1));
    return faces.get(p)!;
  };
  function facesOf(st: State): Face[] {
    const fams = (st['font-family'] || '')
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter((s) => s && s !== 'sans-serif'),
      bold = +(st['font-weight'] || 400) >= 600 || st['font-weight'] === 'bold',
      found = fams
        .map((f) => {
          const r = face(f, bold);
          if (!r) warnings.add(`No font file for ${f}.`);
          return r;
        })
        .filter(Boolean) as Face[];
    if (!found.length) throw Error('No font file for ' + fams.join(', '));
    return found;
  }
  type Run = { f: Face; s: string; z: number; level: number; script?: number; span: Span };
  /** The glyphs of a line from left to right, whichever way its letters run. */
  function layout(spans: Span[], base: 'ltr' | 'rtl'): Cluster[] {
    const whole = spans.map((p) => p.s).join(''),
      { levels } = bidi.getEmbeddingLevels(whole, base),
      runs: Run[] = [];
    let at = 0;
    for (const span of spans) {
      const fs_ = facesOf(span.st),
        z = parseFloat(span.st['font-size'] || '16');
      for (const c of span.s) {
        const level = levels[at];
        at += c.length;
        if (/[\u200e\u200f\u2066-\u2069]/.test(c)) continue; // These only set the direction.
        const cp = c.codePointAt(0)!,
          mark = /[\p{M}\u200c\u200d]/u.test(c),
          script = scriptOf(c),
          prev = runs.at(-1);
        let f = mark && prev && prev.f.has.has(cp) ? prev.f : fs_.find((q) => q.has.has(cp));
        if (!f) {
          f = fs_[0];
          warnings.add(`No font has the character "${c}" (U+${cp.toString(16).toUpperCase()}).`);
        }
        const fits = script === undefined || prev?.script === undefined || prev.script === script;
        if (prev && prev.f === f && prev.span === span && prev.level === level && fits) {
          prev.s += c;
          prev.script ??= script;
        } else runs.push({ f, s: c, z, level, script, span });
      }
    }
    // From the highest level down, every stretch at or above it turns round (rule L2 of the Unicode algorithm).
    for (let level = Math.max(0, ...runs.map((q) => q.level)); level > 0; level--)
      for (let i = 0; i < runs.length; i++) {
        let j = i;
        while (j < runs.length && runs[j].level >= level) j++;
        if (j > i + 1) runs.splice(i, j - i, ...runs.slice(i, j).reverse());
        i = Math.max(i, j);
      }
    return runs.flatMap(shape);
  }
  function shape({ f, s, z, level }: Run): Cluster[] {
    const b = new hb.Buffer(),
      out: Cluster[] = [];
    b.addText(s);
    b.guessSegmentProperties();
    b.setDirection(level % 2 ? hb.Direction.RTL : hb.Direction.LTR);
    hb.shape(f.font, b);
    const gl = b.getGlyphInfosAndPositions(),
      starts = [...new Set(gl.map((g) => g.cluster))].sort((a, b) => a - b);
    let cur = -1;
    for (const g of gl) {
      if (g.cluster !== cur) {
        cur = g.cluster;
        out.push({ glyphs: [], adv: 0, z });
      }
      const c = out.at(-1)!,
        first = !c.glyphs.length;
      if (!f.used.has(g.codepoint))
        f.used.set(g.codepoint, first ? s.slice(g.cluster, starts[starts.indexOf(g.cluster) + 1] ?? s.length) : '');
      c.glyphs.push({
        f,
        g: g.codepoint,
        x: c.adv / f.upem,
        dx: g.xOffset! / f.upem,
        dy: g.yOffset! / f.upem,
        adv: g.xAdvance! / f.upem,
      });
      c.adv += g.xAdvance!;
    }
    for (const c of out) c.adv /= f.upem;
    return out;
  }
  function text(e: Node, st: State) {
    const tp = e.kids.find((k) => typeof k !== 'string' && k.tag === 'textPath') as Node | undefined,
      spans = (tp || e).kids.map((k): Span =>
        typeof k === 'string' ? { s: k, st } : { s: k.kids.join(''), st: { ...st, ...k.a } },
      ),
      str = spans.map((p) => p.s).join(''),
      right = e.a.direction === 'rtl',
      cl = layout(spans, right ? 'rtl' : 'ltr'),
      total = cl.reduce((a, c) => a + c.adv * c.z, 0),
      at: { g: Glyph; m: M; z: number }[] = [];
    if (tp) {
      const pts = segments(byId.get(tp.a.href.slice(1))!.a.d).map((s) => [s[1], s[2]] as [number, number]),
        dy = parseFloat(e.a.dy || '0');
      let pos = parseFloat(tp.a.startOffset || '0');
      for (const c of cl) {
        const { z } = c;
        let d = pos + (c.adv * z) / 2;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1],
            b = pts[i],
            h = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (d <= h) {
            const ux = (b[0] - a[0]) / h,
              uy = (b[1] - a[1]) / h,
              bx = a[0] + ux * d,
              by = a[1] + uy * d;
            for (const g of c.glyphs) {
              const lx = (-c.adv * z) / 2 + (g.x + g.dx) * z,
                ly = dy - g.dy * z;
              at.push({ g, m: [ux * z, uy * z, uy * z, -ux * z, bx + ux * lx - uy * ly, by + uy * lx + ux * ly], z });
            }
            break;
          }
          d -= h;
        }
        pos += c.adv * z;
      }
    } else {
      // In a text that runs from right to left, the start is on the right.
      const anchor = st['text-anchor'] || 'start',
        before = anchor === 'middle' ? total / 2 : (anchor === 'end') !== right ? total : 0,
        y = parseFloat(e.a.y || '0');
      let x = parseFloat(e.a.x || '0') - before;
      for (const c of cl) {
        const { z } = c;
        for (const g of c.glyphs) at.push({ g, m: [z, 0, 0, -z, x + (g.x + g.dx) * z, y - g.dy * z], z });
        x += c.adv * z;
      }
    }
    const draw = (stroke: boolean) => {
      put('q');
      if (stroke) {
        pen(st);
        setInk(st.stroke, 'K');
      } else setInk(st.fill || 'black', 'k');
      if (o.outlines) {
        for (const { g, m } of at) {
          const s = segments(g.f.font.glyphToPath(g.g)),
            u = g.f.upem;
          put(
            segText(
              s.map(
                (q) =>
                  [
                    q[0],
                    ...q
                      .slice(1)
                      .map((v, i, a) =>
                        i % 2
                          ? (m[1] * (a[i - 1] as number)) / u + (m[3] * (v as number)) / u + m[5]
                          : (m[0] * (v as number)) / u + (m[2] * (a[i + 1] as number)) / u + m[4],
                      ),
                  ] as Seg,
              ),
            ),
          );
        }
        put(stroke ? 'S' : 'f');
      } else {
        put(`/Span<</ActualText${stroke ? '<FEFF>' : U(str)}>>BDC BT ${stroke ? 1 : 0} Tr`);
        let cur: Face | null = null,
          line: { m: M; x: number; s: string; z: number } | null = null;
        const flush = () => {
          if (line) put(`${line.m.map(n).join(' ')} Tm [${line.s}] TJ`);
          line = null;
        };
        for (const { g, m, z } of at) {
          if (g.f !== cur) {
            flush();
            cur = g.f;
            put(`/${g.f.name} 1 Tf`);
          }
          const hex = `<${g.g.toString(16).padStart(4, '0')}>`;
          if (line && !tp && line.z === z && Math.abs(line.m[5] - m[5]) < 1e-6) {
            const k = ((m[4] - line.x) / z) * -1000;
            line.s += (Math.abs(k) > 0.5 ? n(k) : '') + hex;
          } else {
            flush();
            line = { m, x: 0, s: hex, z };
          }
          line.x = m[4] + (g.f.width(g.g) / 1000) * z;
        }
        flush();
        put('ET EMC');
      }
      put('Q');
    };
    if (st.stroke && st.stroke !== 'none') draw(true);
    if (st.fill !== 'none') draw(false);
  }

  // ---- gradients ----
  function gradient(id: string, s: Seg[], st: State) {
    const g = byId.get(id);
    if (!g || !/Gradient$/.test(g.tag)) {
      warnings.add('A fill could not be printed.');
      return;
    }
    const xs = s.flatMap((q) => q.slice(1).filter((_, i) => i % 2 === 0)) as number[],
      ys = s.flatMap((q) => q.slice(1).filter((_, i) => i % 2)) as number[],
      x = Math.min(...xs),
      y = Math.min(...ys),
      w = Math.max(...xs) - x,
      h = Math.max(...ys) - y;
    const v = (k: string, d: string) => {
        const q = g.a[k] ?? d;
        return q.endsWith('%') ? parseFloat(q) / 100 : parseFloat(q);
      },
      stops = (g.kids.filter((k) => typeof k !== 'string') as Node[]).map((k) => ({
        o: Math.min(
          1,
          Math.max(0, (k.a.offset || '0').endsWith('%') ? parseFloat(k.a.offset) / 100 : +(k.a.offset || 0)),
        ),
        c: ink(k.a['stop-color'] || 'black')
          .map((q) => n(q / 100))
          .join(' '),
        a: +(k.a['stop-opacity'] || 1),
      }));
    if (!stops.length) return;
    if (stops.some((q) => q.a < 1)) warnings.add('A see-through gradient was printed solid.');
    if (stops[0].o > 0) stops.unshift({ ...stops[0], o: 0 });
    if (stops.at(-1)!.o < 1) stops.push({ ...stops.at(-1)!, o: 1 });
    const fn = `<</FunctionType 3/Domain[0 1]/Functions[${stops
      .slice(1)
      .map((q, i) => `<</FunctionType 2/Domain[0 1]/N 1/C0[${stops[i].c}]/C1[${q.c}]>>`)
      .join('')}]/Bounds[${stops
      .slice(1, -1)
      .map((q) => n(q.o))
      .join(' ')}]/Encode[${stops
      .slice(1)
      .map(() => '0 1')
      .join(' ')}]>>`;
    const lin = g.tag === 'linearGradient',
      cx = v('cx', '50%'),
      cy = v('cy', '50%'),
      co = lin
        ? [v('x1', '0'), v('y1', '0'), v('x2', '100%'), v('y2', '0')]
        : [v('fx', String(cx)), v('fy', String(cy)), 0, cx, cy, v('r', '50%')];
    sh.push(
      add(
        `<</ShadingType ${lin ? 2 : 3}/ColorSpace/DeviceCMYK/Coords[${co.map(n).join(' ')}]/Extend[true true]/Function ${fn}>>`,
      ),
    );
    put(`q ${segText(s)} ${st['fill-rule'] === 'evenodd' ? 'W*' : 'W'} n`);
    if (g.a.gradientUnits !== 'userSpaceOnUse') put(`${[w, 0, 0, h, x, y].map(n).join(' ')} cm`);
    put(`${transform(g.a.gradientTransform).map(n).join(' ')} cm /S${sh.at(-1)} sh Q`);
  }

  // ---- walk the drawing ----
  const INH = [
    'fill',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-miterlimit',
    'stroke-dasharray',
    'fill-rule',
    'fill-opacity',
    'stroke-opacity',
    'font-family',
    'font-size',
    'font-weight',
    'text-anchor',
  ];
  function walk(e: Node, inh: State, parent: any[]) {
    if (['defs', 'clipPath', 'title', 'linearGradient', 'radialGradient'].includes(e.tag)) return;
    const st = { ...inh };
    for (const k of INH) if (e.a[k] != null) st[k] = e.a[k];
    let kids = parent;
    const label = e.a['inkscape:label'];
    let node: any;
    if (label != null) {
      node = { id: add(`<</Type/OCG/Name${U(label)}>>`), kids: [] };
      ocgs.push(node);
      parent.push(node);
      kids = node.kids;
      put(`/OC/L${node.id} BDC`);
    }
    put('q');
    if (e.a.transform) put(transform(e.a.transform).map(n).join(' ') + ' cm');
    const cp = e.a['clip-path']?.match(/#([^)]+)/);
    if (cp) {
      const c = byId.get(cp[1]);
      for (const k of c?.kids || [])
        if (typeof k !== 'string') {
          const s = shapeOf(k);
          if (s) put(segText(s));
        }
      put('W n');
    }
    const op = +(e.a.opacity ?? 1),
      outer = buf;
    if (op < 1) buf = [];
    if (e.tag === 'text') {
      alpha(+(st['fill-opacity'] || 1), +(st['stroke-opacity'] || 1));
      text(e, st);
    } else if (e.tag === 'image') {
      try {
        const q = png(Buffer.from(e.a.href.split(',')[1], 'base64')),
          c = Buffer.alloc(q.w * q.h * 4),
          m = Buffer.alloc(q.w * q.h);
        for (let i = 0; i < m.length; i++) {
          toInk(q.px[i * 4] / 255, q.px[i * 4 + 1] / 255, q.px[i * 4 + 2] / 255).forEach(
            (v, j) => (c[i * 4 + j] = Math.round(v * 2.55)),
          );
          m[i] = q.px[i * 4 + 3];
        }
        const d = `/Type/XObject/Subtype/Image/Width ${q.w}/Height ${q.h}/BitsPerComponent 8`,
          mk = add(stream(m, d + '/ColorSpace/DeviceGray'));
        xo.push(add(stream(c, d + `/ColorSpace/DeviceCMYK/SMask ${mk} 0 R`)));
        warnings.add('A PNG picture was converted to CMYK automatically.');
        put(`${n(+e.a.width)} 0 0 ${n(-e.a.height)} 0 ${n(+e.a.height)} cm /X${xo.at(-1)} Do`);
      } catch (x: any) {
        warnings.add('A picture was left out: ' + x.message);
      }
    } else {
      const s = shapeOf(e);
      if (s?.length) {
        alpha(+(st['fill-opacity'] || 1), +(st['stroke-opacity'] || 1));
        const f = st.fill ?? 'black',
          url = f.match(/^url\(#(.+)\)$/),
          F = f !== 'none' && !url && e.tag !== 'line',
          S = st.stroke && st.stroke !== 'none' && parseFloat(st['stroke-width'] ?? '1') > 0;
        if (url) gradient(url[1], s, st);
        if (F) setInk(f, 'k');
        if (S) {
          pen(st);
          setInk(/^url/.test(st.stroke) ? 'black' : st.stroke, 'K');
        }
        if (F || S)
          put(segText(s) + '\n' + (F && S ? 'B' : F ? 'f' : 'S') + (F && st['fill-rule'] === 'evenodd' ? '*' : ''));
      } else for (const k of e.kids) if (typeof k !== 'string') walk(k, st, kids);
    }
    if (op < 1) {
      const c = buf.join('\n');
      buf = outer;
      xo.push(
        add(
          stream(
            c,
            `/Type/XObject/Subtype/Form/BBox[-20000 -20000 20000 20000]/Group<</S/Transparency/CS/DeviceCMYK>>/Resources ${resId} 0 R`,
          ),
        ),
      );
      alpha(op, op);
      put(`/X${xo.at(-1)} Do`);
    }
    put('Q');
    if (node) put('EMC');
  }
  const tree: any[] = [],
    W = vw * K,
    H = vh * K;
  put(`${n(K)} 0 0 ${n(-K)} ${n(-vx * K)} ${n(H + vy * K)} cm`);
  walk(root, { fill: 'black' }, tree);

  const fontRefs: string[] = [];
  for (const f of faces.values()) {
    if (!f.used.size || o.outlines) continue;
    const g = [...f.used.keys()].sort((a, b) => a - b),
      tag = [...'ABCDEF']
        .map((_, i) => String.fromCharCode(65 + ((f.label.charCodeAt(i) * 7 + g.length * (i + 3)) % 26)))
        .join(''),
      nm = `${tag}+${f.label}`,
      data = await subset(f),
      ff = add(stream(data, `/Length1 ${data.length}`));
    const ds = add(
        `<</Type/FontDescriptor/FontName/${nm}/Flags 4/FontBBox[-1000 -500 2000 1200]/ItalicAngle 0/Ascent ${n(f.asc)}/Descent ${n(f.desc)}/CapHeight 714/StemV 80/FontFile2 ${ff} 0 R>>`,
      ),
      cid = add(
        `<</Type/Font/Subtype/CIDFontType2/BaseFont/${nm}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${ds} 0 R/CIDToGIDMap/Identity/DW 0/W[${g.map((q) => `${q}[${n(f.width(q))}]`).join('')}]>>`,
      );
    const map = g.filter((q) => f.used.get(q)),
      cm =
        `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n` +
        Array.from({ length: Math.ceil(map.length / 100) }, (_, i) => map.slice(i * 100, i * 100 + 100))
          .map(
            (p) =>
              `${p.length} beginbfchar\n${p.map((q) => `<${q.toString(16).padStart(4, '0')}> ${U(f.used.get(q)!).replace('FEFF', '')}`).join('\n')}\nendbfchar`,
          )
          .join('\n') +
        '\nendcmap end end';
    fontRefs.push(
      `/${f.name} ${add(`<</Type/Font/Subtype/Type0/BaseFont/${nm}/Encoding/Identity-H/DescendantFonts[${cid} 0 R]/ToUnicode ${add(stream(cm))} 0 R>>`)} 0 R`,
    );
  }
  const top = (l: any[]): string =>
      l
        .slice()
        .reverse()
        .map((q) => `${q.id} 0 R${q.kids.length ? `[${top(q.kids)}]` : ''}`)
        .join(' '),
    B = o.bleed * K,
    content = add(stream(buf.join('\n'))),
    info = add(`<</Title${U(o.title)}/Creator(Map maker print export)>>`);
  objs[resId - 1] =
    `<</Font<<${fontRefs.join('')}>>/ExtGState<<${[...gs.values()].map((i) => `/G${i} ${i} 0 R`).join('')}>>/XObject<<${xo.map((i) => `/X${i} ${i} 0 R`).join('')}>>/Shading<<${sh.map((i) => `/S${i} ${i} 0 R`).join('')}>>/Properties<<${ocgs.map((q) => `/L${q.id} ${q.id} 0 R`).join('')}>>>>`;
  objs[page - 1] =
    `<</Type/Page/Parent ${pages} 0 R/MediaBox[0 0 ${n(W)} ${n(H)}]/BleedBox[0 0 ${n(W)} ${n(H)}]/TrimBox[${[B, B, W - B, H - B].map(n).join(' ')}]/Group<</S/Transparency/CS/DeviceCMYK>>/Resources ${resId} 0 R/Contents ${content} 0 R>>`;
  objs[pages - 1] = `<</Type/Pages/Kids[${page} 0 R]/Count 1>>`;
  const all = ocgs.map((q) => `${q.id} 0 R`).join(' ');
  objs[catalog - 1] =
    `<</Type/Catalog/Pages ${pages} 0 R/PageMode/UseOC/OCProperties<</OCGs[${all}]/D<</Name(Layers)/ON[${all}]/Order[${top(tree)}]/BaseState/ON>>>>>>`;
  const parts: Buffer[] = [Buffer.from('%PDF-1.6\n%\xe2\xe3\xcf\xd3\n', 'latin1')],
    off: number[] = [];
  let len = parts[0].length;
  const w = (b: Buffer) => {
    parts.push(b);
    len += b.length;
  };
  objs.forEach((b, i) => {
    off.push(len);
    w(
      Buffer.concat([
        Buffer.from(`${i + 1} 0 obj\n`),
        typeof b === 'string' ? Buffer.from(b, 'latin1') : b,
        Buffer.from('\nendobj\n'),
      ]),
    );
  });
  const x = len;
  w(
    Buffer.from(
      `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((q) => String(q).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${objs.length + 1}/Root ${catalog} 0 R/Info ${info} 0 R>>\nstartxref\n${x}\n%%EOF\n`,
    ),
  );
  return { pdf: Buffer.concat(parts), warnings: [...warnings] };
}
