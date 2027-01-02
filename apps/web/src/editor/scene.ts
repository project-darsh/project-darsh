import './fonts';
import { draw, type Drawing, type MapData, type Scene } from '@darsh/engine';

export { sceneOf, type ProjectLook } from '@darsh/engine';

/** Names must not be drawn before their font is there, or the browser shows them in another one. */
export const fontsReady = () =>
  Promise.all(
    ['400', '700'].flatMap((weight) => [
      document.fonts.load(`${weight} 12px "Noto Sans"`, 'A'),
      document.fonts.load(`${weight} 12px "Noto Sans Devanagari"`, 'अ'),
    ]),
  ).catch(() => []);

export const drawCanvas = (scene: Scene, data: MapData, edit = false): Drawing =>
  draw(scene, scene.canvases[0].id, data, { edit });
