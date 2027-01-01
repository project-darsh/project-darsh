import './fonts';
import { FONTS, render, STARTER_STYLES, type Colours, type MapData, type NewCanvas, type Scene } from '@darsh/engine';

export const FORMAT = 1;
/** The engine wants a whole project. The editor only ever has one canvas of it open. */
export const sceneOf = (name: string, canvas: NewCanvas, projectColors: Colours): Scene => ({
  format: FORMAT,
  project: { name: '', colors: projectColors },
  fonts: FONTS,
  styles: STARTER_STYLES,
  packs: [],
  canvases: [{ id: 'canvas', name, ...canvas }],
});
export const draw = (name: string, canvas: NewCanvas, projectColors: Colours, data: MapData, edit = false) =>
  render(sceneOf(name, canvas, projectColors), 'canvas', data, { edit });

/** Names must not be drawn before their font is there, or the browser shows them in another one. */
export const fontsReady = () =>
  Promise.all(
    ['400', '700'].flatMap((weight) => [
      document.fonts.load(`${weight} 12px "Noto Sans"`, 'A'),
      document.fonts.load(`${weight} 12px "Noto Sans Devanagari"`, 'अ'),
    ]),
  ).catch(() => []);
