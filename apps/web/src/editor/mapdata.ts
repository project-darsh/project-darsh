import { useEffect, useMemo, useRef, useState } from 'react';
import { walk, type FrameLayer, type MapData, type NewCanvas } from '@darsh/engine';
import { api, type ApiError, type MapAnswer } from '../api';
import { date } from '../text';

const MARGIN = 60; // metres, for names and wide roads that reach into the frame

/** The ground a frame needs, widened to a grid so that small moves do not ask the server again. */
function request(frame: FrameLayer, buildings: boolean): string {
  const turn = (frame.bearing * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const k = frame.scale / 2000;
  const x = (frame.w * c + frame.h * s) * k + MARGIN;
  const y = (frame.w * s + frame.h * c) * k + MARGIN;
  const grid = 100 * 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(x, y) / 400)));
  const down = (v: number) => Math.floor(v / grid) * grid;
  const up = (v: number) => Math.ceil(v / grid) * grid;
  const layers = new Set(['places']);
  walk(frame.layers, (l) => {
    if (l.hidden) return;
    if (l.kind === 'names') layers.add('streets');
    if (l.kind === 'base' && l.src !== 'walk' && (buildings || l.src !== 'buildings')) layers.add(l.src);
  });
  return [
    `box=${[down(frame.cx - x), down(frame.cy - y), up(frame.cx + x), up(frame.cy + y)].join()}`,
    `layers=${[...layers].sort().join()}`,
  ].join('&');
}

const start = (line: number[][]) => line[0]?.join() + '/' + line.length;

/** Frames can overlap, so each record is taken once. */
function join(answers: MapAnswer[]): MapData {
  const seen = new Set<string>();
  const once = <T>(pick: (a: MapAnswer) => T[], key: (item: T) => string) =>
    answers.flatMap((a) =>
      pick(a).filter((item) => {
        const k = key(item);
        return !seen.has(k) && !!seen.add(k);
      }),
    );
  const credits = [...new Set(answers.flatMap((a) => a.credits))];
  const newest = answers.map((a) => a.data_date ?? '').sort().at(-1); // prettier-ignore
  return {
    credit: credits.join('. '),
    versionLine: newest ? `Draft. Data of ${date(newest)}. Not for public use.` : 'Draft. Not for public use.',
    streets: once((a) => a.streets, (s) => `s${s.id}/${start(s.pts)}`),
    buildings: once((a) => a.buildings, (b) => `b${start(b)}`),
    parks: once((a) => a.parks, (p) => `p${p.id}`),
    waterLines: once((a) => a.waterLines, (w) => `w${start(w)}`),
    waterAreas: once((a) => a.waterAreas, (w) => `a${start(w)}`),
    metroLines: once((a) => a.metroLines, (m) => `m${start(m)}`),
    places: once((a) => a.places, (p) => p.id),
  } as MapData; // prettier-ignore
}

const MOST_KEPT = 40;
const kept = new Map<string, Promise<MapAnswer>>();
function load(path: string): Promise<MapAnswer> {
  const found = kept.get(path) ?? api<MapAnswer>(path);
  kept.delete(path);
  kept.set(path, found);
  found.catch(() => kept.delete(path));
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
  return found;
}
/** Asks the server again the next time. An unchanged register answers in a few bytes. */
export const forgetMapData = () => kept.clear();

/** The map data for a canvas. The last answer stays while the next one loads. */
export function useMapData(city: string, scene: NewCanvas | null, buildings = true) {
  const paths = useMemo(() => {
    const list = new Set<string>();
    if (scene)
      walk(scene.layers, (l) => {
        if (l.kind === 'frame' && !l.hidden) list.add(`map-data?city=${city}&${request(l, buildings)}`);
      });
    return [...list].sort();
  }, [city, scene, buildings]);
  const key = paths.join('\n');
  const [state, setState] = useState<{ key?: string; data?: MapData; error?: ApiError }>({});
  const [attempt, setAttempt] = useState(0);
  const latest = useRef('');
  useEffect(() => {
    if (!scene) return;
    latest.current = key;
    const wait = setTimeout(async () => {
      try {
        const data = join(await Promise.all(key ? key.split('\n').map(load) : []));
        if (latest.current === key) setState({ key, data });
      } catch (error) {
        if (latest.current === key) setState((s) => ({ key, data: s.data, error: error as ApiError }));
      }
    }, 120);
    return () => clearTimeout(wait);
  }, [key, attempt, !scene]);
  return {
    data: state.data,
    error: state.error,
    loading: state.key !== key,
    retry: () => setAttempt((n) => n + 1),
  };
}
