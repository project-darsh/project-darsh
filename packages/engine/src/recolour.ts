import { contrast } from './scene.ts';
import type { Colours } from './types.ts';

export function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const l = max - d / 2;
  if (!d) return [0, 0, l];
  const h = max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60) % 360, d / (1 - Math.abs(2 * l - 1)), l];
}

export function toHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0'); // prettier-ignore
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

/** Works out the whole base map from one ground colour: light grounds get darker parts, dark ones lighter streets. */
export function recolourBase(ground: string): Colours {
  const [h, s, l] = toHsl(ground);
  const dark = contrast(ground, '#ffffff') > contrast(ground, '#000000');
  const shade = (by: number, strength = 1) =>
    toHex(h, Math.min(1, s * strength), Math.max(0.02, Math.min(0.99, l + by)));
  const ink = dark ? '#ffffff' : '#1d1b2a';
  return {
    ground,
    walk: shade(dark ? 0.05 : 0.03),
    buildings: shade(dark ? 0.09 : -0.07),
    mainroad: dark ? shade(0.38, 0.7) : shade(-0.16, 1.3),
    midroad: dark ? shade(0.28, 0.7) : shade(-0.09, 1.2),
    streets: dark ? shade(0.18, 0.8) : '#ffffff',
    paths: shade(dark ? 0.13 : -0.13),
    parks: toHex(130, 0.32, dark ? Math.min(0.3, l + 0.08) : Math.max(0.6, l - 0.16)),
    water: toHex(204, 0.5, dark ? Math.max(0.06, l - 0.07) : Math.max(0.6, l - 0.14)),
    streetnames: ink,
    ink,
    paper: dark ? shade(-0.04) : '#ffffff',
    halo: dark ? shade(-0.04) : '#ffffff',
  };
}
