// The scene file: everything a user decides about a project's canvases. Lengths are millimetres on the sheet,
// map positions are metres (x east, y north), text sizes are points.

import type { LanguageSettings, Names } from './languages.ts';

/** Raise this, and add an upgrade step, whenever the shape of a saved scene changes. */
export const SCENE_FORMAT = 1;

export type Point = [number, number];
export type Colour = string;
export type Cmyk = [number, number, number, number];

/** A code from the server's list of location types, such as "toilet". Admins can add more. */
export type LocationType = string;
export type BaseSource = 'streets' | 'buildings' | 'parks' | 'water' | 'walk' | 'metroline';
export type SheetSource = 'here' | 'north' | 'scale' | 'credit' | 'version' | 'qr' | 'key';

export type WalkLook = 'area' | 'circle' | 'both';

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
  /** How the walk range looks on this layer, in place of the style's way. */
  look?: WalkLook;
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
  /** What it says when it is not written per language. */
  text: string;
  /** The same words in several languages. They show in the order of the canvas, one below the other. */
  names?: Names;
  x: number;
  y: number;
  /** Which side of the text lies at x. Without it, the left. */
  align?: 'middle' | 'right';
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
  /** Width of the QR code in millimetres, or text size of the key in points. */
  size?: number;
  /** Columns of the key. */
  cols?: number;
  /** Map position of "You are here". Without it, that is the middle of the first map frame. */
  spot?: Point;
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

/** What a person changed by hand on one place or street of a layer. */
export interface Adjustment {
  /** Where the name is, in millimetres from its usual spot to the right of the symbol. */
  dx?: number;
  dy?: number;
  /** Where a street name starts, from 0 to 1 along the part of the street inside the frame. */
  along?: number;
  /** A line from the symbol to a name that lies further away. */
  leader?: boolean;
  /** false leaves out the name and keeps the symbol. */
  label?: false;
  /** Leaves out the place with its symbol. */
  hidden?: boolean;
  /** Map position of the place when its name was moved, to notice that the place itself has moved since. */
  at?: Point;
}
/** Words changed by hand, by permanent id or word key, and then by language. */
export type Words = Record<string, Names>;
/** Hand changes, by layer id and then by permanent id. A further piece of the same street has its number behind the id. */
export type Adjustments = Record<string, Record<string, Adjustment>>;
export type Colours = Record<string, Colour>;

export interface Canvas {
  id: string;
  name: string;
  w: number;
  h: number;
  bleed: number;
  /** Space to keep free along the edges. Shown while editing, never drawn. */
  margin?: number;
  /** Permanent ID of the sign that shows this canvas. The QR code is made from it. */
  sign?: string;
  style: { id: string; ver: number };
  adjust: Adjustments;
  /** In place of the languages of the project. */
  languages?: LanguageSettings;
  /** In place of the words of the project and the register. */
  words?: Words;
  colors: Colours;
  layers: Layer[];
}
export interface StyleSizes {
  street: number;
  place: number;
  station: number;
  lines: number;
}
/** One font family for each script, such as "latin", "deva" or "taml". */
export type Fonts = Record<string, string>;
/** The rules of a style. The optional ones have a built-in default, which the starter styles use. */
export interface StyleRules {
  colors: Colours;
  sizes: StyleSizes;
  print: Record<string, Cmyk>;
  fonts?: Fonts;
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
  walk?: WalkLook;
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
  /** Empty when nobody has given one yet. */
  licence?: string;
  /** A picture made of dots, which is only sharp up to a certain size. */
  png?: boolean;
}
export interface Pack {
  id: string;
  name: string;
  licence: string;
  items: PackItem[];
}
export interface Scene {
  format: number;
  project: { name: string; colors: Colours; languages?: LanguageSettings; words?: Words };
  /** Used where neither the language nor the style names a font. */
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
  names: Names;
  pts: Point[];
}
export interface Place {
  id: string;
  type: LocationType;
  names: Names;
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
  /** What each location type is called in the key. */
  types?: Record<LocationType, Names>;
  /** The fixed words, such as “You are here”, by their code. */
  words?: Record<string, Names>;
  /** Names of the sources that have no licence yet. */
  unlicensed?: string[];
  /** For each language: what has a name that nobody has approved yet, by permanent id or word key. */
  unapproved?: Record<string, string[]>;
}
