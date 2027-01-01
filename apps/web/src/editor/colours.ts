import { colorKey, type Canvas, type Colour, type Layer, type Scene } from '@darsh/engine';
import { find } from './layers';
import type { Doc } from './store';

export type Scope = 'layer' | 'canvas' | 'project';
export interface Part {
  key: string;
  label: string;
}

/** The colours that belong to a layer, or to the sheet when no layer is chosen. */
export function parts(layer?: Layer): Part[] {
  if (!layer)
    return [
      { key: 'paper', label: 'Paper' },
      { key: 'ink', label: 'Text' },
      { key: 'halo', label: 'Edge around names' },
    ];
  switch (layer.kind) {
    case 'group':
      return [];
    case 'frame':
      return [{ key: 'ground', label: 'Ground' }];
    case 'base':
      if (layer.src !== 'streets') return [{ key: layer.src, label: 'Colour' }];
      return [
        { key: 'mainroad', label: 'Main roads' },
        { key: 'midroad', label: 'Middle roads' },
        { key: 'streets', label: 'Small streets' },
        { key: 'paths', label: 'Footpaths' },
      ];
    case 'names':
      return [
        { key: 'streetnames', label: 'Letters' },
        { key: 'halo', label: 'Edge around names' },
      ];
    case 'element':
      return []; // Its items have colours of their own.
    default:
      return [{ key: colorKey(layer), label: 'Colour' }];
  }
}

/** Whether a colour can be set for this layer alone. Streets have four colours, which belong to the canvas. */
export const ownColour = (layer: Layer | undefined, key: string): boolean =>
  !!layer && layer.kind !== 'frame' && colorKey(layer) === key && !(layer.kind === 'base' && layer.src === 'streets');

/** A wider colour only shows when nothing closer hides it, so the closer ones are cleared. */
export function setColour(doc: Doc, layerId: string | undefined, key: string, value: Colour, scope: Scope): void {
  const layer = layerId ? find(doc.scene.layers, layerId)?.layer : undefined;
  if (layer && ownColour(layer, key)) delete layer.color;
  if (scope === 'layer' && layer) layer.color = value;
  else if (scope === 'canvas') doc.scene.colors[key] = value;
  else {
    delete doc.scene.colors[key];
    doc.projectColors[key] = value;
  }
}

/** Goes back one level: from the layer or canvas to the project, and from there to the style. */
export function resetColour(doc: Doc, layerId: string | undefined, key: string): void {
  const layer = layerId ? find(doc.scene.layers, layerId)?.layer : undefined;
  const own = layer && ownColour(layer, key) && layer.color;
  if (own || doc.scene.colors[key]) {
    if (own) delete layer.color;
    delete doc.scene.colors[key];
  } else delete doc.projectColors[key];
}

/** Where the colour in use comes from. */
export function source(scene: Scene, canvas: Canvas, layer: Layer | undefined, key: string): Scope | 'style' {
  if (layer?.color && ownColour(layer, key)) return 'layer';
  if (canvas.colors[key]) return 'canvas';
  return scene.project.colors[key] ? 'project' : 'style';
}
