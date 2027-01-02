// The fonts of the library. The browser only fetches the file of a font when something is drawn with it.
import { useEffect, useSyncExternalStore } from 'react';
import { FONT_FOR, FONTS } from '@darsh/engine';
import { api, ApiError, type Font } from '../api';

export interface KnownFont {
  uid?: string;
  family: string;
  scripts: string[];
  licence: string;
  from: string;
  retired: boolean;
  hasBold: boolean;
}
const builtIn = (family: string, scripts: string[]): KnownFont => ({
  family, scripts, licence: 'SIL Open Font License 1.1', from: 'Comes with Darsh', retired: false, hasBold: true,
}); // prettier-ignore
const OWN = [
  ...[...new Set(Object.values(FONTS))].map((f) => builtIn(f, Object.keys(FONTS).filter((s) => FONTS[s] === f))),
  ...[...new Set(Object.values(FONT_FOR))].map((f) => builtIn(f, ['arab'])),
]; // prettier-ignore

let state: { fonts: KnownFont[]; error?: ApiError } = { fonts: OWN };
let asked = false;
const listeners = new Set<() => void>();
const registered = new Set<string>();

function register(font: Font) {
  if (registered.has(font.uid)) return;
  registered.add(font.uid);
  for (const [weight, file] of [['400', 'regular'], ...(font.has_bold ? [['700', 'bold']] : [])]) // prettier-ignore
    document.fonts.add(
      new FontFace(font.family, `url(/api/fonts/${font.uid}/${file})`, { weight, display: 'swap' } as FontFaceDescriptors),
    ); // prettier-ignore
}

export async function loadFonts(): Promise<void> {
  asked = true;
  try {
    const list = await api<Font[]>('fonts');
    list.forEach(register);
    const fonts = list.map((f) => ({
      uid: f.uid,
      family: f.family,
      scripts: f.scripts,
      licence: f.licence,
      from: f.from_google ? 'Google Fonts' : `Added by ${f.added_by}`,
      retired: f.retired,
      hasBold: f.has_bold,
    }));
    state = { fonts: [...OWN, ...fonts].sort((a, b) => a.family.localeCompare(b.family)) };
  } catch (error) {
    asked = false;
    state = { ...state, error: error as ApiError };
  }
  listeners.forEach((run) => run());
}

export function useFonts() {
  const now = useSyncExternalStore(
    (run) => {
      listeners.add(run);
      return () => listeners.delete(run);
    },
    () => state,
  );
  useEffect(() => {
    if (!asked) void loadFonts();
  }, []);
  return now;
}
