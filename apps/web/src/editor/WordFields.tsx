import { useState } from 'react';
import { type DrawnLanguage, type MapData } from '@darsh/engine';
import { api, useApi, type ApiError, type NameChange, type Page } from '../api';
import { wordStyle } from '../languages';
import { Problem } from '../parts/ui';
import { registerNames, resetWord, setWord, wordKeys, wordSource, type WordScope } from './words';
import type { CanvasStore, Doc } from './store';

/** One name or word in every language of the canvas. Each can be changed here, in the project, or for everyone. */
export function WordFields(p: {
  store: CanvasStore;
  doc: Doc;
  data: MapData;
  /** A permanent ID, or the key of a fixed word or location type. */
  word: string;
  title?: string;
  languages: DrawnLanguage[];
  canEdit: boolean;
  canvasCount: number;
}) {
  const { doc, data, word, canEdit } = p;
  const [scope, setScope] = useState<WordScope>('canvas');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const waiting = useApi<Page<NameChange>>(
    scope === 'everyone' ? `name-changes?status=waiting&key=${encodeURIComponent(word)}` : null,
  );
  const register = registerNames(data, word);
  const now = (code: string) =>
    (scope !== 'everyone' && (doc.scene.words?.[word]?.[code] ?? doc.projectWords[word]?.[code])) ||
    register[code] ||
    '';
  const clear = (code: string) => setTyped(({ [code]: _, ...rest }) => rest);
  const use = (code: string) => {
    const text = typed[code]?.trim().replace(/\s+/g, ' ');
    if (text === undefined || scope === 'everyone') return;
    clear(code);
    if (text === now(code)) return;
    p.store.change('Change name', (d) => setWord(d, wordKeys(data, word), code, text, scope));
  };
  const propose = async (code: string) => {
    setError(null);
    try {
      await api('name-changes', 'POST', { key: word, language: code, text: typed[code] ?? register[code] });
      clear(code);
      await waiting.reload();
    } catch (e) {
      setError(e as ApiError);
    }
  };
  return (
    <div className="words">
      {p.title && <b>{p.title}</b>}
      {p.languages.map(({ code, name, rtl }) => {
        const from = wordSource(doc, word, code);
        const open = waiting.data?.results.find((c) => c.language === code);
        const unapproved = from === 'register' && !!register[code] && !!data.unapproved?.[code]?.includes(word);
        const differs = typed[code] !== undefined && typed[code].trim() !== '' && typed[code].trim() !== register[code];
        return (
          <div key={code}>
            <label>
              <span>{name}</span>
              <input
                lang={code}
                style={wordStyle(code)}
                dir={rtl ? 'rtl' : 'ltr'}
                aria-label={`${p.title ? `${p.title}, ` : ''}${name}`}
                maxLength={200}
                placeholder={`No ${name} name yet`}
                disabled={!canEdit || (scope === 'everyone' && !!open)}
                value={typed[code] ?? now(code)}
                onChange={(e) => setTyped({ ...typed, [code]: e.target.value })}
                onBlur={() => use(code)}
                onKeyDown={(e) => e.key === 'Enter' && scope !== 'everyone' && e.currentTarget.blur()}
              />
            </label>
            <small className="row tight">
              {scope === 'everyone' && open ? (
                `“${open.text}” waits for approval`
              ) : scope === 'everyone' ? (
                (differs || unapproved) && (
                  <button className="link" onClick={() => void propose(code)}>
                    {differs ? 'Send for approval' : 'Ask for approval of this name'}
                  </button>
                )
              ) : from !== 'register' ? (
                <>
                  Changed {from === 'canvas' ? 'on this canvas' : 'in the project'}
                  {canEdit && (
                    <button
                      className="link"
                      aria-label={`Reset the ${name} name`}
                      onClick={() => p.store.change('Reset name', (d) => resetWord(d, wordKeys(data, word), code))}
                    >
                      Reset
                    </button>
                  )}
                </>
              ) : (
                unapproved && 'Not approved yet'
              )}
            </small>
          </div>
        );
      })}
      {Object.values(register).some((t) => t.includes('{n}')) && (
        <p className="quiet">Keep {'{n}'} in it: the number goes there.</p>
      )}
      {canEdit && (
        <label className="prop">
          <span>Applies to</span>
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as WordScope);
              setTyped({});
            }}
          >
            <option value="canvas">This canvas</option>
            <option value="project">
              Whole project, {p.canvasCount} {p.canvasCount === 1 ? 'canvas' : 'canvases'}
            </option>
            <option value="everyone">Everyone, after approval</option>
          </select>
        </label>
      )}
      {scope === 'everyone' && (
        <p className="quiet">
          The register changes once another person has approved it. This canvas stays as it is until then.
        </p>
      )}
      <Problem error={error ?? waiting.error} />
    </div>
  );
}

/** What a list calls a name: the first language that has it. */
export const shownName = (names: Record<string, string>, order: { code: string }[], id: string): string =>
  order.map((l) => names[l.code]).find(Boolean) ?? names.en ?? Object.values(names)[0] ?? id;
