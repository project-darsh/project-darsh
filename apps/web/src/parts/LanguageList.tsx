import { useId, useState } from 'react';
import { languageOf, TESTED, type LanguageSettings } from '@darsh/engine';
import { NumberField } from '../editor/fields';
import { findLanguages, languageName, moveLanguage, placeName, SCRIPTS, tidy } from '../languages';
import { AddFont, FontSelect } from '../library/Fonts';
import { Word } from './ui';

/** Finds a language among all of them. */
export function LanguagePicker(p: { not: string[]; pick: (code: string) => void }) {
  const [search, setSearch] = useState('');
  const found = search.trim() ? findLanguages(search, p.not) : [];
  return (
    <div className="picker">
      <input
        type="search"
        aria-label="Add a language"
        placeholder="Add a language: type its name"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!found[0]) return;
          p.pick(found[0].code);
          setSearch('');
        }}
      />
      {search.trim() && (
        <ul>
          {found.slice(0, 8).map((l) => (
            <li key={l.code}>
              <button
                type="button"
                onClick={() => {
                  p.pick(l.code);
                  setSearch('');
                }}
              >
                {l.name} {l.own && l.own !== l.name && <Word code={l.code}>{l.own}</Word>}
              </button>
            </li>
          ))}
          {!found.length && <li className="quiet pad">No language has this name, or it is in the list already.</li>}
        </ul>
      )}
    </div>
  );
}

/** Which languages there are, in which order, and how each is written. */
export function LanguageList(p: {
  value: LanguageSettings;
  set: (value: LanguageSettings) => void;
  disabled?: boolean;
}) {
  const { value, disabled } = p;
  const id = useId();
  const [adding, setAdding] = useState<{ script: string; at: number } | null>(null);
  const set = (next: LanguageSettings) => p.set(tidy(next));
  const change = (i: number, changes: { size?: number; font?: string }) =>
    set({ ...value, list: value.list.map((c, k) => (k === i ? { ...c, ...changes } : c)) });
  const own = value.list.some((c) => languageOf(c.code).zero);
  const streets = Math.min(value.streets ?? value.list.length, value.list.length);
  const draft = value.list.map((c) => c.code).filter((code) => !TESTED.includes(code));
  return (
    <div className="languages">
      <ol aria-label="Languages">
        {value.list.map((c, i) => {
          const l = languageOf(c.code);
          return (
            <li key={c.code} aria-label={l.name}>
              <div className="row tight">
                <span className="grow">
                  <small>{placeName(i)}</small>
                  <b>{l.name}</b> {l.own && l.own !== l.name && <Word code={l.code}>{l.own}</Word>}
                </span>
                {!disabled && (
                  <>
                    <button
                      type="button"
                      disabled={!i}
                      aria-label={`Move ${l.name} up`}
                      onClick={() => p.set(moveLanguage(value, i, -1))}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      disabled={i === value.list.length - 1}
                      aria-label={`Move ${l.name} down`}
                      onClick={() => p.set(moveLanguage(value, i, 1))}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="link"
                      disabled={value.list.length === 1}
                      aria-label={`Take out ${l.name}`}
                      onClick={() => set({ ...value, list: value.list.filter((_, k) => k !== i) })}
                    >
                      Take out
                    </button>
                  </>
                )}
              </div>
              <div className="row tight">
                <FontSelect
                  label={`Font for ${l.name}`}
                  script={l.script}
                  none="Font of the style"
                  value={c.font ?? ''}
                  disabled={disabled}
                  set={(font) => change(i, { font: font || undefined })}
                />
                {!disabled && (
                  <button type="button" className="link" onClick={() => setAdding({ script: l.script, at: i })}>
                    Add a font<span className="unseen"> for {l.name}</span>
                  </button>
                )}
                {i > 0 && (
                  <NumberField
                    label={`Size of ${l.name}`}
                    unit="%"
                    step={5}
                    min={30}
                    max={200}
                    value={(c.size ?? 1) * 100}
                    disabled={disabled}
                    set={(v) => change(i, { size: Math.round(v) / 100 })}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!disabled && (
        <LanguagePicker
          not={value.list.map((c) => c.code)}
          pick={(code) => set({ ...value, list: [...value.list, { code, size: 0.85 }] })}
        />
      )}
      <label className="prop" htmlFor={`${id}s`}>
        <span>Street names show</span>
        <select
          id={`${id}s`}
          disabled={disabled}
          value={streets}
          onChange={(e) => {
            const { streets: _, ...rest } = value;
            const wanted = +e.target.value;
            set(wanted >= value.list.length ? rest : { ...rest, streets: wanted });
          }}
        >
          {value.list.map((_, i) => (
            <option key={i} value={i + 1}>
              {i + 1 === value.list.length && i
                ? 'All languages'
                : i
                  ? `The first ${i + 1} languages`
                  : 'Only the main language'}
            </option>
          ))}
        </select>
      </label>
      {own && (
        <label className="prop" htmlFor={`${id}d`}>
          <span>Numbers</span>
          <select
            id={`${id}d`}
            disabled={disabled}
            value={value.digits ?? ''}
            onChange={(e) => {
              const { digits: _, ...rest } = value;
              set(e.target.value ? { ...rest, digits: 'own' } : rest);
            }}
          >
            <option value="">0 to 9 in every language</option>
            <option value="own">The numerals of each language</option>
          </select>
        </label>
      )}
      {draft.length > 0 && (
        <p className="note amber">
          No reader has checked {draft.map(languageName).join(', ')} on a Darsh sign yet. Use{' '}
          {draft.length === 1 ? 'it' : 'them'} for drafts until someone who reads {draft.length === 1 ? 'it' : 'them'}{' '}
          has looked at a proof.
        </p>
      )}
      {adding && (
        <AddFont
          script={SCRIPTS[adding.script] ? adding.script : undefined}
          close={() => setAdding(null)}
          done={(font) => {
            change(adding.at, { font });
            setAdding(null);
          }}
        />
      )}
    </div>
  );
}
