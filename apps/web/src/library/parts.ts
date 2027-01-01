// The styles and pack items that canvases name. Each version never changes, so it is asked for once and then kept.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { PLAIN, STARTER_STYLES, walk, type NewCanvas, type PackItem, type Style, type StyleRules } from '@darsh/engine';
import { api, type ApiError, type Item, type Parts as Answer, type StyleVersion } from '../api';

export interface KnownStyle extends Style {
  note: string;
  /** The number of the newest shared version. */
  newest: number;
}
export interface KnownItem extends PackItem {
  pack: string;
  licence: string;
  /** A picture made of dots, which is only sharp up to a certain size. */
  png: boolean;
  /** The item that took its place in a newer version of its pack. */
  newer: string | null;
}
/** Everything known so far. A new object each time something is added, so that drawings know to start again. */
export interface Parts {
  styles: KnownStyle[];
  items: KnownItem[];
}

const same = (s: { id: string; ver: number }) => `${s.id}.${s.ver}`;
let parts: Parts = { styles: STARTER_STYLES.map((s) => ({ ...s, note: '', newest: 1 })), items: [] };
const listeners = new Set<() => void>();
const subscribe = (run: () => void) => {
  listeners.add(run);
  return () => listeners.delete(run);
};
function add(styles: KnownStyle[], items: KnownItem[]) {
  const newStyles = new Set(styles.map(same));
  const newItems = new Set(items.map((i) => i.id));
  parts = {
    styles: [...parts.styles.filter((s) => !newStyles.has(same(s))), ...styles],
    items: [...parts.items.filter((i) => !newItems.has(i.id)), ...items],
  };
  listeners.forEach((run) => run());
}

export const asStyle = (v: StyleVersion, newest = v.number): KnownStyle => ({
  ...(v.rules as unknown as StyleRules),
  id: v.id,
  ver: v.number,
  name: v.name,
  note: v.note ?? '',
  shared: v.shared,
  newest,
});
export const asItem = (i: Item, pack: string, licence: string, newer: string | null = null): KnownItem => ({
  id: i.id,
  name: i.name,
  vb: i.vb as KnownItem['vb'],
  svg: i.svg,
  own: !i.one_colour,
  png: i.png,
  pack,
  licence,
  newer,
});
export const keepStyle = (style: KnownStyle) => add([style], []);
export const keepItem = (item: KnownItem) => add([], [item]);

/** Ids that were asked for and are not in the library, so that they are not asked for again and again. */
const absent = new Set<string>();
const coming = new Map<string, Promise<void>>();

function load(styles: string[], items: string[]): Promise<void> {
  const path = `library-parts?styles=${styles.join()}&items=${items.join()}`;
  const running =
    coming.get(path) ??
    api<Answer>(path)
      .then((a) => {
        [...styles, ...items].forEach((id) => absent.add(id));
        add(
          a.styles.map((s) => asStyle(s, s.newest)),
          a.items.map((i) => asItem(i, i.pack, i.licence, i.newer)),
        );
      })
      .finally(() => coming.delete(path));
  coming.set(path, running);
  return running;
}

function wanted(scenes: NewCanvas[], rules: StyleRules[]): { styles: Set<string>; items: Set<string> } {
  const styles = new Set<string>();
  const items = new Set<string>();
  const symbols = (r: StyleRules) => Object.values(r.symbols ?? {}).forEach((s) => s.item && items.add(s.item));
  rules.forEach(symbols);
  for (const scene of scenes) {
    styles.add(same(scene.style));
    walk(scene.layers, (l) => {
      if (l.kind === 'element') l.items.forEach((i) => items.add(i.item));
      if (l.kind === 'loc' && l.symbol) items.add(l.symbol);
    });
  }
  items.delete(PLAIN);
  return { styles, items };
}

export const useKnownParts = () => useSyncExternalStore(subscribe, () => parts);

/**
 * Loads what these canvases and rules name. With `fresh`, it also asks again for what is known, once, to find out
 * whether there are newer versions.
 */
export function useParts(scenes: (NewCanvas | null | undefined)[], rules: StyleRules[] = [], fresh = false) {
  const known = useKnownParts();
  const [error, setError] = useState<ApiError>();
  const [attempt, setAttempt] = useState(0);
  const want = useMemo(
    () =>
      wanted(
        scenes.filter((s) => !!s),
        rules,
      ),
    [...scenes, ...rules],
  );
  const there = useMemo(() => new Set([...known.styles.map(same), ...known.items.map((i) => i.id)]), [known]);
  const missing = (ids: Set<string>) => [...ids].filter((id) => !there.has(id) && !absent.has(id)).sort();
  const [styles, items] = [missing(want.styles), missing(want.items)];
  const key = `${styles.join()} ${items.join()}`;
  useEffect(() => {
    if (key === ' ') return;
    let gone = false;
    load(styles, items).then(
      () => !gone && setError(undefined),
      (e) => !gone && setError(e as ApiError),
    );
    return () => {
      gone = true;
    };
  }, [key, attempt]);
  useEffect(() => {
    if (fresh) load([...want.styles], [...want.items]).catch(() => {});
  }, []);
  return { parts: known, ready: key === ' ', error, retry: () => setAttempt((n) => n + 1) };
}
