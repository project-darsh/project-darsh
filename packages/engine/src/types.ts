// The scene file: everything a user decides about a project's canvases. Lengths are millimetres on the sheet,
// map positions are metres (x east, y north), text sizes are points.

/** Raise this, and add an upgrade step, whenever the shape of a saved scene changes. */
export const SCENE_FORMAT = 1;

export type Point = [number, number];
export type Colour = string;
export type Cmyk = [number, number, number, number];

/** A code from the server's list of location types, such as "toilet". Admins can add more. */
export type LocationType = string;
export type BaseSource = 'streets' | 'buildings' | 'parks' | 'water' | 'walk' | 'metroline';
export type SheetSource = 'here' | 'north' | 'scale' | 'credit' | 'version' | 'qr';

interface LayerCommon {
  id: string;
  name: string;
  locked: boolean;
  hidden: boolean;
  color?: Colour;
  opacity?: number;
}
export interface BaseLayer extends LayerCommon {
  kind: 'base';
  src: BaseSource;
  radius?: number;
}
export interface NamesLayer extends LayerCommon {
  kind: 'names';
  size?: number;
}
export interface LocationLayer extends LayerCommon {
  kind: 'loc';
  src: LocationType;
  labels?: boolean;
  size?: number;
  scale?: number;
  /** Id of a pack item used in place of the style's symbol, or PLAIN for the built-in shape. */
  symbol?: string;
  /** Keep the pack item's own colours. */
  keep?: boolean;
  ink?: Colour;
}
export interface ElementLayer extends LayerCommon {
  kind: 'element';
  items: { item: string; x: number; y: number; size: number }[];
}
export interface TextLayer extends LayerCommon {
  kind: 'text';
  text: string;
  x: number;
  y: number;
  size: number;
  bold?: boolean;
  /** A font family of its own, in place of the one for the language. */
  font?: string;
}
export interface SheetLayer extends LayerCommon {
  kind: 'sheet';
  src: SheetSource;
  x?: number;
  y?: number;
}
export interface GroupLayer extends LayerCommon {
  kind: 'group';
  layers: Layer[];
}
export interface FrameLayer extends LayerCommon {
  kind: 'frame';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Map position at the middle of the frame. */
  cx: number;
  cy: number;
  /** 2500 means 1:2,500. */
  scale: number;
  /** Direction the viewer faces, in degrees clockwise from north. It points up on the sheet. */
  bearing: number;
  layers: Layer[];
}
export type Layer =
  BaseLayer | NamesLayer | LocationLayer | ElementLayer | TextLayer | SheetLayer | GroupLayer | FrameLayer;

/** Hand changes, by layer id and then by permanent place id. */
export type Adjustments = Record<string, Record<string, { dx?: number; dy?: number; hidden?: boolean }>>;
export type Colours = Record<string, Colour>;

export interface Canvas {
  id: string;
  name: string;
  w: number;
  h: number;
  bleed: number;
  /** Space to keep free along the edges. Shown while editing, never drawn. */
  margin?: number;
  style: { id: string; ver: number };
  adjust: Adjustments;
  colors: Colours;
  layers: Layer[];
}
export interface StyleSizes {
  street: number;
  place: number;
  station: number;
  lines: number;
}
/** One font family per language. */
export interface Fonts {
  latin: string;
  deva: string;
}
/** The rules of a style. The optional ones have a built-in default, which the starter styles use. */
export interface StyleRules {
  colors: Colours;
  sizes: StyleSizes;
  print: Record<string, Cmyk>;
  fonts?: Partial<Fonts>;
  /** Kinds of names drawn in bold. */
  bold?: ('street' | 'place')[];
  /** Width of the edge around letters, where 1 is the usual one. */
  halo?: number;
  /** Symbol for a location type: a pack item, and its size where 1 is the usual one. */
  symbols?: Record<LocationType, { item?: string; size?: number }>;
  /** Width of each street level, where 1 is the usual one, and of the edge in millimetres. */
  streets?: { widths?: [number, number, number, number]; edge?: number };
  /** Width of the metro line, where 1 is the usual one. */
  metroline?: number;
  /** The walk range as a coloured area, a dashed circle, or both. */
  walk?: 'area' | 'circle' | 'both';
  /** The smallest map scale that still shows a part: 5000 hides it on 1:10,000. */
  visible?: Record<string, number>;
}
export interface Style extends StyleRules {
  id: string;
  name: string;
  ver: number;
  shared: boolean;
}
export interface PackItem {
  id: string;
  name: string;
  vb: [number, number, number, number];
  /** SVG markup that has already been cleaned. */
  svg: string;
  /** A logo or a picture, which always keeps its own colours. */
  own?: boolean;
}
export interface Pack {
  id: string;
  name: string;
  licence: string;
  items: PackItem[];
}
export interface Scene {
  format: number;
  project: { name: string; colors: Colours; fonts?: Partial<Fonts> };
  /** Used where neither the project nor the style names a font. */
  fonts: Fonts;
  styles: Style[];
  packs: Pack[];
  canvases: Canvas[];
}

// Map data: what the database supplies for a canvas.
export interface Street {
  /** Several pieces of one street share its id. */
  id: string;
  lvl: 1 | 2 | 3 | 4;
  en: string;
  mr: string;
  pts: Point[];
}
export interface Place {
  id: string;
  type: LocationType;
  en: string;
  mr: string;
  x: number;
  y: number;
}
export interface MapData {
  /** The line that credits every source on the map. */
  credit: string;
  /** Says how old the data is, and that the map is a draft. */
  versionLine: string;
  /** Middle of the walk range. Without it, that is the middle of the map frame. */
  station?: Point;
  metroLines: Point[][];
  streets: Street[];
  /** Outlines. A hole runs the other way round. */
  buildings: Point[][];
  parks: { id: string; rings: Point[][] }[];
  waterLines: Point[][];
  waterAreas: Point[][];
  places: Place[];
}
