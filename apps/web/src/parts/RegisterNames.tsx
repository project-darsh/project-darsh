import { useState } from 'react';
import { languageOf } from '@darsh/engine';
import { api, useApi, type ApiError, type NameChange, type Page, type Place } from '../api';
import { languageName, wordStyle } from '../languages';
import { useUser } from '../session';
import { Pill, Problem, Word } from './ui';

/** What the register calls a place in each language, and the way to change it for everyone. */
export function RegisterNames(p: { word: string; names: Place['names']; usual: string[] }) {
  const user = useUser();
  const waiting = useApi<Page<NameChange>>(`name-changes?status=waiting&key=${encodeURIComponent(p.word)}`);
  const [editing, setEditing] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const codes = [...new Set([...p.usual, ...p.names.map((n) => n.language)])];
  const send = async (language: string, value: string) => {
    setError(null);
    try {
      await api('name-changes', 'POST', { key: p.word, language, text: value });
      setEditing('');
      await waiting.reload();
    } catch (e) {
      setError(e as ApiError);
    }
  };
  return (
    <>
      {codes.map((code) => {
        const n = p.names.find((x) => x.language === code);
        const open = waiting.data?.results.find((c) => c.language === code);
        return (
          <div key={code}>
            <dt>{languageName(code)} name</dt>
            <dd>
              {n ? <Word code={code}>{n.text}</Word> : 'Missing'}{' '}
              {n && <Pill tone={n.approved ? 'green' : 'amber'}>{n.approved ? 'Approved' : 'Not approved yet'}</Pill>}
              {open && (
                <small>
                  “<Word code={code}>{open.text}</Word>” waits for approval
                </small>
              )}
              {user.can_edit && !open && editing !== code && (
                <span className="row tight">
                  <button
                    className="link"
                    aria-label={`${n ? 'Correct' : 'Add'} the ${languageName(code)} name`}
                    onClick={() => {
                      setEditing(code);
                      setText(n?.text ?? '');
                    }}
                  >
                    {n ? 'Correct' : 'Add'}
                  </button>
                  {n && !n.approved && (
                    <button
                      className="link"
                      aria-label={`Ask for approval of the ${languageName(code)} name`}
                      onClick={() => void send(code, n.text)}
                    >
                      Ask for approval
                    </button>
                  )}
                </span>
              )}
              {editing === code && (
                <form
                  className="row tight"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(code, text);
                  }}
                >
                  <input
                    autoFocus
                    required
                    maxLength={200}
                    lang={code}
                    style={wordStyle(code)}
                    dir={languageOf(code).rtl ? 'rtl' : 'ltr'}
                    aria-label={`${languageName(code)} name`}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                  <button className="main">Send for approval</button>
                  <button type="button" onClick={() => setEditing('')}>
                    Cancel
                  </button>
                </form>
              )}
            </dd>
          </div>
        );
      })}
      <Problem error={error} />
    </>
  );
}
