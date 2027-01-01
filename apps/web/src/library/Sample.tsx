import { useMemo } from 'react';
import { areaMap, LOCATION_TYPES, type NewCanvas, type StyleRules } from '@darsh/engine';
import { makeData } from '@darsh/engine/sample';
import { Drawing } from '../editor/Picture';
import { useFonts } from './fonts';
import { useParts, type KnownStyle } from './parts';

const data = makeData();
const NO_CHANGES = { colors: {}, fonts: {} };
/** A made-up neighbourhood that shows every part of a style on a small sheet. */
function sample(style: NewCanvas['style']): NewCanvas {
  const canvas = areaMap({
    w: 190, h: 200, bleed: 0, margin: 0, style, cx: -40, cy: -60, scale: 4000, bearing: 20, title: '',
    types: Object.entries(LOCATION_TYPES).map(([code, name]) => ({ code, name })),
  }); // prettier-ignore
  const frame = canvas.layers.find((l) => l.kind === 'frame')!;
  const text = (id: string, text: string, y: number, size: number, bold: boolean) =>
    ({ id, name: id, kind: 'text', text, x: 8, y, size, bold, locked: false, hidden: false }) as const;
  canvas.layers = [
    canvas.layers.find((l) => l.id === 'here')!,
    text('marathi', 'नमुना स्थानक', 9.5, 20, true),
    text('english', 'Sample Station · Exit 1', 17, 13, false),
    { ...frame, x: 0, y: 22, w: 190, h: 178 },
  ];
  return canvas;
}

/** What a map looks like in a style. */
export function SampleMap({ rules, id = 'sample' }: { rules: StyleRules; id?: string }) {
  useFonts();
  const { parts, ready } = useParts([], [rules]);
  const scene = useMemo(() => sample({ id, ver: 1 }), [id]);
  const all = useMemo(
    () => ({ ...parts, styles: [{ ...rules, id, name: '', ver: 1, shared: true, note: '', newest: 1 } as KnownStyle] }),
    [parts, rules, id],
  );
  return ready ? <Drawing name="Sample" scene={scene} look={NO_CHANGES} parts={all} data={data} /> : null;
}
