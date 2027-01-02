import { inflateSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';

/** Where a piece of text begins and where the last glyph that has a place of its own begins, in mm on the sheet. */
export interface Placed {
  text: string;
  points: [number, number][];
}
type Matrix = number[];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** The text in one of our own print files. */
export function textInPdf(pdf: Buffer): Placed[] {
  const raw = pdf.toString('latin1');
  const trim = /\/TrimBox ?\[([^\]]+)\]/.exec(raw)![1].trim().split(/\s+/).map(Number);
  const found: Placed[] = [];
  for (const at of raw.matchAll(/\/Length (\d+)>>\nstream\n/g)) {
    const start = at.index + at[0].length;
    let content: string;
    try {
      content = inflateSync(pdf.subarray(start, start + Number(at[1]))).toString('latin1');
    } catch {
      continue;
    }
    if (!content.includes('/ActualText')) continue;
    let now: Matrix = [1, 0, 0, 1, 0, 0];
    const kept: Matrix[] = [];
    let text: Placed | undefined;
    const tokens = /\/ActualText<FEFF([0-9A-F]*)>|((?:-?[\d.]+\s+){6})(cm|Tm)\b|(?<![\w/])(q|Q|EMC)(?!\w)/g;
    for (const [, hex, numbers, what, mark] of content.matchAll(tokens)) {
      if (hex !== undefined) {
        const letters = (hex.match(/.{4}/g) ?? []).map((h) => String.fromCharCode(parseInt(h, 16)));
        text = { text: letters.join(''), points: [] };
      } else if (mark === 'q') kept.push(now);
      else if (mark === 'Q') now = kept.pop()!;
      else if (mark === 'EMC') {
        if (text?.text.trim() && text.points.length) found.push(text);
        text = undefined;
      } else {
        const m = times(numbers.trim().split(/\s+/).map(Number), now);
        if (what === 'cm') now = m;
        else text?.points.push([((m[4] - trim[0]) / 72) * 25.4, ((trim[3] - m[5]) / 72) * 25.4]);
      }
    }
  }
  return found;
}

/** The text on the screen, as the browser has placed it. */
export const textOnScreen = (page: Page): Promise<Placed[]> =>
  page.locator('.drawing').evaluate((drawing) => {
    const svg = drawing.querySelector('svg')!;
    const back = svg.getScreenCTM()!.inverse();
    return [...svg.querySelectorAll('text')].flatMap((e) => {
      if (!e.textContent?.trim() || getComputedStyle(e).fill === 'none') return [];
      const m = back.multiply(e.getScreenCTM()!);
      const starts = Array.from({ length: e.getNumberOfChars() }, (_, i) => {
        // The left end of a letter, also where the text runs from right to left.
        const [a, b] = [e.getStartPositionOfChar(i), e.getEndPositionOfChar(i)];
        return (getComputedStyle(e).direction === 'rtl' && b.x < a.x ? b : a).matrixTransform(m);
      });
      return [{ text: e.textContent, points: starts.map((p): [number, number] => [p.x, p.y]) }];
    });
  });

/** Every text on the screen begins at the same spot in the print file, within half a millimetre. */
export async function sameText(page: Page, pdf: Buffer, least = 6) {
  const [shown, printed] = [await textOnScreen(page), textInPdf(pdf)];
  expect(shown.length).toBeGreaterThanOrEqual(least);
  const left = (points: [number, number][]) => points.reduce((a, b) => (b[0] < a[0] ? b : a));
  const apart = shown.map(({ text, points }) => {
    const here = left(points);
    const gaps = printed
      .filter((p) => p.text === text)
      .map((p) => left(p.points))
      .map((p) => Math.hypot(p[0] - here[0], p[1] - here[1]));
    return { text, gap: Math.min(...gaps) };
  });
  if (process.env.SHOW_GAPS) console.log(apart.sort((a, b) => b.gap - a.gap).slice(0, 12), shown.length);
  expect(apart.filter((a) => !(a.gap < 0.5))).toEqual([]);
}
