import { afterEach, expect, it, vi } from 'vitest';
import { fetchMapData } from './mapdata';

const answers = (...list: [number, object][]) => {
  const fetch = vi.fn(async () => {
    const [status, body] = list.length > 1 ? list.shift()! : list[0];
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());
const sleep = async () => {};

it('asks again until the map data is ready', async () => {
  const fetch = answers([202, { status: 'waiting' }], [202, { status: 'waiting' }], [200, { places: [] }]);
  expect(await fetchMapData('map-data', sleep)).toEqual({ places: [] });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('says so when the map data never comes, or cannot be read', async () => {
  answers([202, { status: 'waiting' }]);
  await expect(fetchMapData('map-data', sleep)).rejects.toThrow('The last map stays as it was');
  answers([503, { message: 'Reading the map data for this frame failed.' }]);
  await expect(fetchMapData('map-data', sleep)).rejects.toThrow('Reading the map data');
});
