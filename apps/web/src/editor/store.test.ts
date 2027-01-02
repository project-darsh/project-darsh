import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { blankCanvas } from '@darsh/engine';
import type { CanvasDetail } from '../api';
import { CanvasStore } from './store';

const scene = blankCanvas({
  w: 297, h: 420, bleed: 3, margin: 15, style: { id: 'light', ver: 1 }, cx: 0, cy: 0, scale: 2500, bearing: 0, title: '', types: [],
}); // prettier-ignore
const canvas = () =>
  ({ uid: 'TST-M-00001', name: 'Exit 1', version: 1, scene, project: { uid: 'TST-J-00001', name: 'P', city: 'TST', colors: {}, languages: null, words: {}, style: null, canvases: [] } }) as unknown as CanvasDetail; // prettier-ignore

/** A server that answers as the real one does. `answer` can be replaced to make it fail. */
let server: { version: number; scene: unknown; saves: number; answer: (path: string) => Response | 'down' | null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.useFakeTimers();
  server = { version: 1, scene, saves: 0, answer: () => null };
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
  vi.stubGlobal('document', { cookie: '' });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const special = server.answer(url);
    if (special === 'down') throw new TypeError('network');
    if (special) return special;
    if (url.endsWith('/unlock')) return new Response(null, { status: 204 });
    if (url.endsWith('/lock')) return json({ token: 'T', version: server.version, held_by: null, mine: true });
    if (init.method === 'GET') return json({ ...canvas(), version: server.version, scene: server.scene });
    const body = JSON.parse(String(init.body));
    if (body.version !== server.version) return json({ message: 'A newer version was saved.' }, 409);
    server.scene = body.scene;
    server.saves++;
    return json({ version: ++server.version, saved_at: '' });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const opened = async () => {
  const store = new CanvasStore(canvas(), { id: 1, can_edit: true });
  await store.open();
  return store;
};
const widen = (store: CanvasStore, w: number, key = '') => store.change('Canvas size', (d) => (d.scene.w = w), key);
const width = () => (server.scene as { w: number }).w;

it('saves shortly after an edit, and undo is saved too', async () => {
  const store = await opened();
  widen(store, 300);
  widen(store, 310);
  await vi.advanceTimersByTimeAsync(1000);
  expect([server.saves, width(), store.state.status]).toEqual([1, 310, 'saved']);
  store.undo();
  await vi.advanceTimersByTimeAsync(1000);
  expect([width(), store.state.future.length]).toEqual([300, 1]);
  store.redo();
  await vi.advanceTimersByTimeAsync(1000);
  expect(width()).toBe(310);
});

it('undoes a quick row of the same edit in one go', async () => {
  const store = await opened();
  for (const w of [301, 302, 303]) widen(store, w, 'width');
  expect(store.state.past).toHaveLength(1);
  store.undo();
  expect(store.state.doc.scene.w).toBe(297);
});

it('keeps working without a network and saves when it returns', async () => {
  const store = await opened();
  server.answer = () => 'down';
  widen(store, 333);
  await vi.advanceTimersByTimeAsync(1000);
  expect(store.state.status).toBe('offline');
  widen(store, 334);
  server.answer = () => null;
  await vi.advanceTimersByTimeAsync(6000);
  expect([width(), store.state.status]).toEqual([334, 'saved']);
});

it('brings unsaved work back after the window was closed', async () => {
  const first = await opened();
  server.answer = (path) => (path.endsWith('lock') ? null : 'down');
  widen(first, 345);
  await vi.advanceTimersByTimeAsync(1000);
  first.close();
  await vi.advanceTimersByTimeAsync(10_000);
  server.answer = () => null;
  const second = await opened();
  expect(second.state.doc.scene.w).toBe(345);
  await vi.advanceTimersByTimeAsync(1000);
  expect(width()).toBe(345);
});

it('never overwrites a newer version', async () => {
  const store = await opened();
  server.version = 5;
  widen(store, 350);
  await vi.advanceTimersByTimeAsync(1000);
  expect(store.state.mode.kind).toBe('conflict');
  expect([server.saves, store.state.doc.scene.w]).toEqual([0, 350]);
  await store.openNewer();
  expect([store.state.mode.kind, store.state.doc.scene.w]).toEqual(['edit', 297]);
});

it('only looks when someone else is editing', async () => {
  server.answer = (path) =>
    path.endsWith('/lock') ? json({ token: '', version: 1, held_by: 'Asha', mine: false }) : null;
  const store = await opened();
  widen(store, 400);
  expect(store.state.mode).toEqual({ kind: 'held', by: 'Asha', mine: false });
  expect(store.state.doc.scene.w).toBe(297);
});
