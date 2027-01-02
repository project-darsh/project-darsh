import { useEffect, useMemo, useRef, useState } from 'react';
import { joinMapData, mapNeeds, type AreaData, type MapData, type NewCanvas } from '@darsh/engine';
import { api, type ApiError, type MapAnswer } from '../api';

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
  const key = useMemo(
    () =>
      (scene ? mapNeeds(scene, buildings) : [])
        .map((n) => `map-data?city=${city}&box=${n.box.join()}&layers=${n.layers.join()}`)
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
        const data = joinMapData(answers as unknown as AreaData[]);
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
