import { describe, expect, it } from 'vitest';
import { areaMap, project, type FrameLayer, type Layer, type NewCanvas } from '@darsh/engine';
import { resetColour, setColour, source } from './colours';
import { adjust, duplicate, find, group, mayPlace, place, remove, resizeSheet, shift, step, ungroup } from './layers';
import { sceneOf } from './scene';
import { along } from './Stage';

const canvas = (): NewCanvas =>
  areaMap({
    w: 594, h: 841, bleed: 3, margin: 15, style: { id: 'light', ver: 1 }, cx: 1000, cy: 2000, scale: 2500, bearing: 30,
    title: 'Exit 1', types: [{ code: 'metro', name: 'Metro' }, { code: 'stop', name: 'Bus stops' }, { code: 'toilet', name: 'Toilets' }],
  }); // prettier-ignore
const ids = (layers: Layer[]) => layers.map((l) => l.id);
const area = (c: NewCanvas) => find(c.layers, 'area')!.layer as FrameLayer;

describe('the layer list', () => {
  it('moves a layer above and below another one', () => {
    const c = canvas();
    place(c, ['area-toilet'], 'area-metro', 'before');
    expect(ids(area(c).layers).slice(0, 3)).toEqual(['area-toilet', 'area-metro', 'area-stop']);
    place(c, ['area-toilet', 'area-metro'], 'area-stop', 'after');
    expect(ids(area(c).layers).slice(0, 3)).toEqual(['area-stop', 'area-toilet', 'area-metro']);
    step(c, ['area-toilet', 'area-metro'], -1);
    expect(ids(area(c).layers).slice(0, 3)).toEqual(['area-toilet', 'area-metro', 'area-stop']);
    step(c, ['area-toilet', 'area-metro'], -1);
    expect(ids(area(c).layers)[0]).toBe('area-toilet');
  });

  it('keeps map data inside map frames, and sheet items outside', () => {
    const c = canvas();
    expect(mayPlace(c, ['area-streets'], 'title', 'before')).toBe(false);
    expect(mayPlace(c, ['north'], 'area', 'inside')).toBe(false);
    expect(mayPlace(c, ['area'], 'area-metro', 'after')).toBe(false);
    expect(mayPlace(c, ['area-streets'], 'inset', 'inside')).toBe(true);
    const g = group(c, ['area-metro', 'area-stop'])!;
    expect(mayPlace(c, [g], 'title', 'after')).toBe(false);
    expect(mayPlace(c, [g], 'area-metro', 'after')).toBe(false);
  });

  it('attaches a text to the ground where it is seen, and back', () => {
    const c = canvas();
    const title = find(c.layers, 'title')!.layer as { x: number; y: number };
    Object.assign(title, { x: 200, y: 300 });
    place(c, ['title'], 'area', 'inside');
    const [x, y] = project(area(c))(title.x, title.y);
    expect([Math.round(x), Math.round(y)]).toEqual([200, 300]);
    shift(c, ['title'], 10, 5);
    place(c, ['title'], 'north', 'before');
    expect([title.x, title.y].map(Math.round)).toEqual([210, 305]);
  });

  it('does not move or delete a locked layer', () => {
    const c = canvas();
    const title = find(c.layers, 'title')!.layer as Layer & { x: number };
    title.locked = true;
    const { x } = title;
    shift(c, ['title'], 10, 10);
    remove(c, ['title', 'area-toilet']);
    expect(title.x).toBe(x);
    expect(find(c.layers, 'title')).toBeTruthy();
    expect(find(c.layers, 'area-toilet')).toBeUndefined();
  });

  it('copies a frame with new ids and its hand changes', () => {
    const c = canvas();
    c.adjust['area-stop'] = { b1: { dx: 4 } };
    const [id] = duplicate(c, ['area', 'area-stop']);
    const copy = find(c.layers, id)!.layer as FrameLayer;
    const all = JSON.stringify(c.layers).match(/"id":"[^"]+"/g)!;
    expect(new Set(all).size).toBe(all.length);
    expect(c.adjust[copy.layers[1].id]).toEqual({ b1: { dx: 4 } });
  });

  it('groups and ungroups without changing the order', () => {
    const c = canvas();
    const before = ids(area(c).layers);
    const g = group(c, ['area-stop', 'area-metro'])!;
    expect(find(c.layers, 'area-stop')!.parent!.id).toBe(g);
    ungroup(c, g);
    expect(ids(area(c).layers)).toEqual(before);
    expect(group(c, ['title', 'area-stop'])).toBeUndefined();
  });

  it('keeps distances to the nearest edge when the sheet changes size', () => {
    const c = canvas();
    const before = structuredClone(c);
    expect(resizeSheet(c, 694, 941)).toEqual([]);
    expect([area(c).w - area(before).w, area(c).h - area(before).h]).toEqual([100, 100]);
    expect(area(c).scale).toBe(2500);
    const qr = (x: NewCanvas) => find(x.layers, 'qr')!.layer as { x: number };
    expect(694 - qr(c).x).toBeCloseTo(594 - qr(before).x);
    expect(resizeSheet(c, 100, 941).length).toBeGreaterThan(0);
  });
});

describe('colours', () => {
  const doc = () => ({
    name: 'C',
    scene: canvas(),
    projectColors: {} as Record<string, string>,
    projectLanguages: null,
    projectWords: {},
  });
  const from = (d: ReturnType<typeof doc>) => {
    const scene = sceneOf(d.name, d.scene, { colors: d.projectColors, words: {} }, { styles: [], items: [] });
    return source(scene, scene.canvases[0], find(d.scene.layers, 'area-toilet')!.layer, 'toilet');
  };
  it('a wider colour replaces the closer ones, and reset goes back one level at a time', () => {
    const d = doc();
    expect(from(d)).toBe('style');
    setColour(d, 'area-toilet', 'toilet', '#111111', 'layer');
    expect(from(d)).toBe('layer');
    setColour(d, 'area-toilet', 'toilet', '#222222', 'canvas');
    expect(from(d)).toBe('canvas');
    setColour(d, 'area-toilet', 'toilet', '#333333', 'project');
    expect(from(d)).toBe('project');
    setColour(d, 'area-toilet', 'toilet', '#444444', 'canvas');
    resetColour(d, 'area-toilet', 'toilet');
    expect(from(d)).toBe('project');
    resetColour(d, 'area-toilet', 'toilet');
    expect(from(d)).toBe('style');
  });
});

describe('names and “You are here”', () => {
  it('keeps hand changes, and nothing of what was taken back', () => {
    const c = canvas();
    adjust(c, 'area-toilet', 'P1', { dx: 4, dy: -2, at: [1, 2] });
    adjust(c, 'area-toilet', 'P1', { leader: true });
    expect(c.adjust).toEqual({ 'area-toilet': { P1: { dx: 4, dy: -2, at: [1, 2], leader: true } } });
    adjust(c, 'area-toilet', 'P1', { dx: undefined, dy: undefined, at: undefined, leader: undefined });
    expect(c.adjust).toEqual({});
  });

  it('moves “You are here” over the ground, also inside a group', () => {
    const c = canvas();
    const here = () => find(c.layers, 'here')!.layer as { spot?: [number, number] };
    shift(c, ['here'], 40, 0);
    // The map is turned by 30 degrees, and 40 mm are 100 m at 1:2,500.
    expect(here().spot!.map(Math.round)).toEqual([1087, 1950]);
    const g = group(c, ['here', 'north'])!;
    shift(c, [g], -40, 0);
    expect(here().spot!.map(Math.round)).toEqual([1000, 2000]);
  });

  it('finds how far along a street the pointer is', () => {
    expect(along([[0, 0], [10, 0], [10, 10]], [12, 4])).toBe(14); // prettier-ignore
  });
});
