// Makes the lists of languages and of Google Fonts that are kept with the code:
//   node languages.mjs <folder>
// The folder holds these npm packages, unpacked: cldr-core, cldr-localenames-full, cldr-misc-full,
// cldr-numbers-full (Unicode-3.0 licence) and google-font-metadata (MIT licence).
import fs from 'node:fs';
import path from 'node:path';

const from = path.resolve(process.argv[2]);
const top = path.resolve(import.meta.dirname, '../../..');
const read = (...parts) => JSON.parse(fs.readFileSync(path.join(from, ...parts), 'utf8'));
const maybe = (...parts) => (fs.existsSync(path.join(from, ...parts)) ? read(...parts) : undefined);

/** Darsh has always called these two by other names than ISO 15924. */
const scriptKey = (iso) => ({ Latn: 'latin', Deva: 'deva' })[iso] ?? iso.toLowerCase();
const names = read('cldr-localenames-full/main/en/languages.json').main.en.localeDisplayNames.languages;
const scripts = read('cldr-localenames-full/main/en/scripts.json').main.en.localeDisplayNames.scripts;
const likely = read('cldr-core/supplemental/likelySubtags.json').supplemental.likelySubtags;
const systems = read('cldr-core/supplemental/numberingSystems.json').supplemental.numberingSystems;
const rtl = new Set(
  Object.entries(read('cldr-core/scriptMetadata.json').scriptMetadata)
    .filter(([, s]) => s.rtl === 'YES')
    .map(([k]) => k),
);

const own = (code) => {
  const found = maybe('cldr-localenames-full/main', code, 'languages.json');
  return found?.main[code].localeDisplayNames.languages[code.split('-')[0]] ?? '';
};
/** The zero of the language's own numerals. The other nine follow it. */
const zero = (code) => {
  const numbers = maybe('cldr-numbers-full/main', code, 'numbers.json')?.main[code].numbers;
  const digits = [...(systems[numbers?.otherNumberingSystems.native]?._digits ?? '')].map((d) => d.codePointAt(0));
  return digits.length && digits[0] !== 48 && digits.every((d, i) => d === digits[0] + i)
    ? String.fromCodePoint(digits[0])
    : '';
};
// Written in a second script by many people. CLDR has no data for these yet.
const ALSO = ['mni-Mtei', 'sat-Deva', 'sat-Beng', 'kok-Knda'];
/** More people in India look for these names. */
const KNOWN_AS = { bn: 'Bengali (Bangla)' };
const LEFT_OUT = new Set(['mul', 'und', 'zxx', 'root', 'mis']);
const variants = fs.readdirSync(path.join(from, 'cldr-localenames-full/main')).filter((c) => /^[a-z]{2,3}-[A-Z][a-z]{3}$/.test(c)); // prettier-ignore
const rows = new Map();
for (const code of [...Object.keys(names), ...variants, ...ALSO]) {
  const [base, second] = code.split('-');
  if (LEFT_OUT.has(base) || !/^[a-z]{2,3}(-[A-Z][a-z]{3})?$/.test(code) || !names[base]) continue;
  const usual = likely[base]?.split('-')[1];
  const script = second ?? usual;
  // The usual script needs no mention: “pa” is Punjabi in Gurmukhi, and “pa-Arab” is the other one.
  if (!script || script === 'Zxxx' || (second && second === usual)) continue;
  const name = second ? `${names[base]} (${scripts[script]})` : (KNOWN_AS[code] ?? names[base]);
  rows.set(code, [code, name, own(code) || (second ? '' : own(`${base}-${script}`)), scriptKey(script), zero(code)]);
}
const list = [...rows.values()].sort((a, b) => (a[1] < b[1] ? -1 : 1));
const used = new Set(list.map((r) => r[3]));
const rtlUsed = [...rtl].map(scriptKey).filter((s) => used.has(s)).sort(); // prettier-ignore
const scriptNames = Object.fromEntries(Object.entries(scripts).filter(([k]) => used.has(scriptKey(k))).map(([k, v]) => [scriptKey(k), v])); // prettier-ignore
const lines = (rows) => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]`;
fs.writeFileSync(
  path.join(top, 'packages/engine/src/languages.json'),
  `{"scripts":${JSON.stringify(scriptNames)},\n"rtl":${JSON.stringify(rtlUsed)},\n"languages":${lines(list)}}\n`,
);

// The letters that a font needs before Darsh offers it for a script: those of its most used language.
const MAIN = {
  beng: 'bn', guru: 'pa', gujr: 'gu', orya: 'or', taml: 'ta', telu: 'te', knda: 'kn', mlym: 'ml', arab: 'ar', olck: 'sat', mtei: 'mni-Mtei',
  sinh: 'si', thai: 'th', laoo: 'lo', mymr: 'my', khmr: 'km', tibt: 'dz', hebr: 'he', cyrl: 'ru', grek: 'el', geor: 'ka', armn: 'hy',
  ethi: 'am', jpan: 'ja', kore: 'ko', hans: 'zh', hant: 'zh-Hant', tfng: 'shi', adlm: 'ff-Adlm', cher: 'chr', syrc: 'syr', thaa: 'dv',
}; // prettier-ignore
const letters = {};
for (const [script, code] of Object.entries(MAIN)) {
  const data = maybe('cldr-misc-full/main', code, 'characters.json');
  if (!data) continue;
  const text = Object.values(data.main)[0].characters.exemplarCharacters;
  const found = [...text.replace(/[[\]{}\\\s]/g, '').normalize('NFC')].filter((c) => /[\p{L}\p{M}]/u.test(c));
  letters[script] = [...new Set(found)].slice(0, 400).join('');
}
// Too few languages use these two for CLDR to list their letters.
letters.mtei ??= 'ꯀꯁꯂꯃꯄꯅꯆꯇꯈꯉꯊꯋꯌꯍꯎꯏꯐꯑꯒꯓꯔꯕꯖꯗꯘꯙꯚꯛꯜꯝꯞꯟꯠꯡꯢꯣꯤꯥꯦꯧꯨꯩꯪ';
letters.olck ??= 'ᱚᱛᱜᱝᱞᱟᱠᱡᱢᱣᱤᱥᱦᱧᱨᱩᱪᱫᱬᱭᱮᱯᱰᱱᱲᱳᱴᱵᱶᱷᱸᱹᱺᱻᱼᱽ';
fs.writeFileSync(path.join(top, 'server/library/letters.json'), JSON.stringify(letters, null, 1) + '\n');

const SUBSETS = {
  latin: 'latin', devanagari: 'deva', bengali: 'beng', gurmukhi: 'guru', gujarati: 'gujr', oriya: 'orya', tamil: 'taml', telugu: 'telu',
  kannada: 'knda', malayalam: 'mlym', arabic: 'arab', 'ol-chiki': 'olck', 'meetei-mayek': 'mtei', sinhala: 'sinh', thai: 'thai',
  lao: 'laoo', myanmar: 'mymr', khmer: 'khmr', tibetan: 'tibt', hebrew: 'hebr', cyrillic: 'cyrl', greek: 'grek', georgian: 'geor',
  armenian: 'armn', ethiopic: 'ethi', japanese: 'jpan', korean: 'kore', 'chinese-simplified': 'hans', 'chinese-traditional': 'hant',
  tifinagh: 'tfng', adlam: 'adlm', cherokee: 'cher', syriac: 'syrc', thaana: 'thaa',
}; // prettier-ignore
const google = read('google-font-metadata/data/google-fonts-v2.json');
const licences = read('google-font-metadata/data/licenses.json');
const known = JSON.parse(fs.readFileSync(path.join(top, 'server/library/google_fonts.json'), 'utf8'));
const before = new Map(known.map(([family, , licence]) => [family, licence]));
const fonts = Object.entries(google).flatMap(([id, f]) => {
  const has = Object.keys(SUBSETS).filter((s) => f.subsets.includes(s)).map((s) => SUBSETS[s]); // prettier-ignore
  const licence = before.get(f.family) ?? licences[id]?.license.type.replace('License, ', 'License ');
  return has.length && licence ? [[f.family, has, licence]] : [];
});
fonts.sort((a, b) => (a[0] < b[0] ? -1 : 1));
fs.writeFileSync(path.join(top, 'server/library/google_fonts.json'), lines(fonts) + '\n');
console.log(`${list.length} languages, ${Object.keys(letters).length} scripts with letters, ${fonts.length} fonts`);
