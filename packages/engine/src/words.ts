// The fixed words on a sign. The server holds them too, so that they can be translated and approved.
import type { Names } from './languages.ts';

/** {n} stands for a number. */
export const WORDS: Record<string, Names> = {
  here: { en: 'You are here', mr: 'तुम्ही येथे आहात' },
  key: { en: 'Key', mr: 'सूची' },
  metroline: { en: 'Metro line', mr: 'मेट्रो मार्ग' },
  walk: { en: '{n} minutes’ walk', mr: '{n} मिनिटे चालत' },
};
/** Used where the server sends no names of its own, such as in tests. */
export const TYPE_NAMES: Record<string, Names> = {
  metro: { en: 'Metro station', mr: 'मेट्रो स्थानक' },
  stop: { en: 'Bus stop', mr: 'बस थांबा' },
  toilet: { en: 'Toilet', mr: 'शौचालय' },
};
/** What a changed word is filed under. Places and streets use their permanent ID. */
export const wordKey = (code: string): string => `word-${code}`;
export const typeKey = (code: string): string => `type-${code}`;
