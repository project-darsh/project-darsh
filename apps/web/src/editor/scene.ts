import './fonts';
import {
  FONTS,
  render,
  STARTER_STYLES,
  type Colours,
  type Fonts,
  type MapData,
  type NewCanvas,
  type Scene,
} from '@darsh/engine';
import type { Parts } from '../library/parts';

export const FORMAT = 1;
/** What the canvases of a project share. */
export interface ProjectLook {
  colors: Colours;
  fonts: Partial<Fonts>;
}
/** The engine wants a whole project. The app only ever draws one canvas of it at a time. */
export const sceneOf = (
  name: string,
  canvas: NewCanvas,
  look: ProjectLook,
  parts: Pick<Parts, 'styles' | 'items'>,
  id = 'canvas',
): Scene => ({
  format: FORMAT,
  project: { name: '', ...look },
  fonts: FONTS,
  styles: parts.styles.length ? parts.styles : STARTER_STYLES,
  packs: [{ id: 'library', name: 'Library', licence: '', items: parts.items }],
  canvases: [{ id, name, ...canvas }],
});

/** Names must not be drawn before their font is there, or the browser shows them in another one. */
export const fontsReady = () =>
  Promise.all(
    ['400', '700'].flatMap((weight) => [
      document.fonts.load(`${weight} 12px "Noto Sans"`, 'A'),
      document.fonts.load(`${weight} 12px "Noto Sans Devanagari"`, 'अ'),
    ]),
  ).catch(() => []);

export const drawCanvas = (scene: Scene, data: MapData, edit = false) =>
  render(scene, scene.canvases[0].id, data, { edit });
