// The fonts of the library. The browser only fetches the file of a font when something is drawn with it.
import { useEffect, useSyncExternalStore } from 'react';
import { FONTS } from '@darsh/engine';
import { api, ApiError, type Font } from '../api';

export type Script = 'latin' | 'deva';
export const SCRIPTS: Record<Script, { name: string; sample: string }> = {
  deva: { name: 'Marathi', sample: 'क्षेत्र ग्रंथालय' },
  latin: { name: 'English', sample: 'Library' },
};
export interface KnownFont {
  uid?: string;
  family: string;
  scripts: Script[];
  licence: string;
  from: string;
  retired: boolean;
  hasBold: boolean;
}
const builtIn = (family: string, scripts: Script[]): KnownFont => ({
  family, scripts, licence: 'SIL Open Font License 1.1', from: 'Comes with Darsh', retired: false, hasBold: true,
}); // prettier-ignore
const OWN = [builtIn(FONTS.latin, ['latin']), builtIn(FONTS.deva, ['deva'])];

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
      scripts: f.scripts as Script[],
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
