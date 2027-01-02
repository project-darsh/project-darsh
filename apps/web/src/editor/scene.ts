import './fonts';
import { draw, FONT_FOR, FONTS, type Drawing, type MapData, type Scene } from '@darsh/engine';

export { sceneOf, type ProjectLook } from '@darsh/engine';

/** Names must not be drawn before their font is there, or the browser shows them in another one. */
export const fontsReady = (families: string[] = [FONTS.latin, FONTS.deva]) =>
  Promise.all(
    [...new Set(families)].flatMap((f) => ['400', '700'].map((weight) => document.fonts.load(`${weight} 12px "${f}"`))),
  ).catch(() => []);
/** The fonts of these languages, as far as they come with Darsh. */
export const builtInFonts = (languages: { code: string; script: string }[]) =>
  languages.flatMap((l) => FONT_FOR[l.code] ?? FONTS[l.script] ?? []);

export const drawCanvas = (scene: Scene, data: MapData, edit = false): Drawing =>
  draw(scene, scene.canvases[0].id, data, { edit });
