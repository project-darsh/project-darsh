import { useEffect, useMemo, useRef, useState } from 'react';
import { joinMapData, mapNeeds, type AreaData, type MapData, type NewCanvas } from '@darsh/engine';
import { api, ApiError, type MapAnswer, type MapWaiting } from '../api';

const MOST_KEPT = 40;
const LONGEST = 90_000;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A background job collects the map data. Asks until it is ready, first often and then less so. */
export async function fetchMapData(path: string, sleep = pause): Promise<MapAnswer> {
  for (let waited = 0, next = 150; waited < LONGEST; waited += next, next = Math.min(next * 1.4, 2000)) {
    const answer = await api<MapAnswer | MapWaiting>(path);
    if (!('status' in answer)) return answer;
    await sleep(next);
  }
  throw new ApiError('Filling this map takes much longer than usual. The last map stays as it was. Try again.');
}

const kept = new Map<string, Promise<MapAnswer>>();
function load(path: string): Promise<MapAnswer> {
  const found = kept.get(path) ?? fetchMapData(path);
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
  const key = useMemo(
    () =>
      (scene ? mapNeeds(scene, buildings) : [])
        .map((n) =>
          'ids' in n
            ? `map-data?city=${city}&ids=${n.ids.join()}`
            : `map-data?city=${city}&box=${n.box.join()}&layers=${n.layers.join()}`,
        )
        .join('\n'),
    [city, scene, buildings],
  );
  const [state, setState] = useState<{ key?: string; data?: MapData; error?: ApiError }>({});
  const [attempt, setAttempt] = useState(0);
  const latest = useRef('');
  useEffect(() => {
    if (!scene) return;
    latest.current = key;
    const wait = setTimeout(async () => {
      try {
        const answers = await Promise.all(key ? key.split('\n').map(load) : []);
        const data = joinMapData(answers as AreaData[]);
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
