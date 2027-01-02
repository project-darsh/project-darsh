// Outlines of the drawn shapes, in millimetres. Every one fills its box.
import type { Arrow, Outline, Point, ShapeForm } from './types.ts';

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const line = (pts: Point[]) => `M${pts.map((p) => p.map(n).join(' ')).join('L')}Z`;

function rounded(x: number, y: number, w: number, h: number, r: number): string {
  const a = (dx: number, dy: number) => `A${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`;
  return `M${n(x + r)} ${n(y)}H${n(x + w - r)}${a(x + w, y + r)}V${n(y + h - r)}${a(x + w - r, y + h)}H${n(x + r)}${a(x, y + h - r)}V${n(y + r)}${a(x + r, y)}Z`;
}

export function shapePath(form: ShapeForm, x: number, y: number, w: number, h: number): string {
  const at = (pts: Point[]) => line(pts.map(([a, b]) => [x + a * w, y + b * h]));
  switch (form) {
    case 'rect':
      return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
    case 'round':
      return rounded(x, y, w, h, Math.min(w, h) * 0.2);
    case 'circle': {
      const a = (side: number) => `A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(x + side * w)} ${n(y + h / 2)}`;
      return `M${n(x)} ${n(y + h / 2)}${a(1)}${a(0)}Z`;
    }
    case 'triangle':
      return at([[0.5, 0], [1, 1], [0, 1]]); // prettier-ignore
    case 'octagon': {
      const c = 0.2929;
      return at([[c, 0], [1 - c, 0], [1, c], [1, 1 - c], [1 - c, 1], [c, 1], [0, 1 - c], [0, c]]); // prettier-ignore
    }
    case 'line':
      return `M${n(x)} ${n(y + h / 2)}h${n(w)}`;
    case 'arrow': {
      const head = Math.min(h * 0.9, w) / w;
      return at([[0, 0.32], [1 - head, 0.32], [1 - head, 0], [1, 0.5], [1 - head, 1], [1 - head, 0.68], [0, 0.68]]); // prettier-ignore
    }
  }
}

const TURN: Record<Arrow, number> = {
  ahead: 0, 'ahead-right': 45, right: 90, 'back-right': 135, back: 180, 'back-left': 225, left: 270, 'ahead-left': 315,
}; // prettier-ignore
/** An arrow around its middle, as it points on a sign. */
export function arrowPath(arrow: Arrow, x: number, y: number, size: number): string {
  const turn = (TURN[arrow] * Math.PI) / 180;
  const [c, s] = [Math.cos(turn) * size, Math.sin(turn) * size];
  const up: Point[] = [
    [0, -0.48], [0.38, -0.08], [0.25, 0.06], [0.095, -0.1], [0.095, 0.48],
    [-0.095, 0.48], [-0.095, -0.1], [-0.25, 0.06], [-0.38, -0.08],
  ]; // prettier-ignore
  return line(up.map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]));
}

/** What the sheet is cut to. */
export function outlinePath(outline: Outline, w: number, h: number): string {
  const tip = Math.min(h / 2, w / 3);
  switch (outline) {
    case 'round':
      return rounded(0, 0, w, h, Math.min(w, h) * 0.06);
    case 'blade-right':
      return line([[0, 0], [w - tip, 0], [w, h / 2], [w - tip, h], [0, h]]); // prettier-ignore
    case 'blade-left':
      return line([[w, 0], [tip, 0], [0, h / 2], [tip, h], [w, h]]); // prettier-ignore
    default:
      return shapePath(outline, 0, 0, w, h);
  }
}
