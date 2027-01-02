import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { CLASSIC, languageOf, type LanguageSettings, type NewCanvas } from '@darsh/engine';
import { api, useApi, type ApiError, type ProjectDetail, type WordRow } from '../api';
import { KINDS, nowOf, readCsv, toCsv, type WordChange } from '../csv';
import { Picture } from '../editor/Picture';
import { languageName, wordStyle } from '../languages';
import { Dialog } from '../parts/Dialog';
import { LanguageList } from '../parts/LanguageList';
import { Problem, Word } from '../parts/ui';
import { useUser } from '../session';
import { count, T } from '../text';

type Scope = 'project' | 'everyone';
const STEP = 100;

/** Which languages the signs of a project show, and every word on them in each language. */
export function Languages() {
  const { uid } = useParams();
  const user = useUser();
  const project = useApi<ProjectDetail>(`projects/${encodeURIComponent(uid!)}`);
  const words = useApi<WordRow[]>(`projects/${encodeURIComponent(uid!)}/words`);
  const [draft, setDraft] = useState<LanguageSettings | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [shown, setShown] = useState('');
  const p = project.data;
  const value = draft ?? p?.languages ?? CLASSIC;
  const look = useMemo(() => p && { colors: p.colors, languages: value, words: p.words }, [p, value]);
  if (!p || !look) return project.error ? <Problem error={project.error} retry={project.reload} /> : <p>{T.loading}</p>;

  const save = async (languages: LanguageSettings) => {
    setDraft(languages);
    setError(null);
    await api(`projects/${p.uid}`, 'PATCH', { languages }).catch(setError);
  };
  const canvas = p.canvases.find((c) => c.uid === shown) ?? p.canvases[0];
  const scene = canvas?.scene as unknown as NewCanvas | undefined;
  return (
    <>
      <p>
        <Link to={`/projects/${p.uid}`}>Back to {p.name}</Link>
      </p>
      <div className="head">
        <h1>Languages</h1>
        <span className="quiet grow">{p.name}</span>
      </div>
      <Problem error={error ?? project.error} />
      <div className="split">
        <section className="card pad">
          <h2>On the signs of this project</h2>
          <p className="quiet">
            The main language comes first and is the largest. A canvas can have other languages than its project.
          </p>
          <LanguageList value={value} set={(v) => void save(v)} disabled={!user.can_edit} />
        </section>
        <aside className="card pad">
          {scene && canvas ? (
            <>
              <label className="field">
                <span>How it looks</span>
                <select value={canvas.uid} onChange={(e) => setShown(e.target.value)}>
                  {p.canvases.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <Picture key={canvas.uid} city={p.city} name={canvas.name} scene={scene} look={look} />
              {scene.languages && <p className="note blue">This canvas has languages of its own.</p>}
            </>
          ) : (
            <p className="quiet">A picture of a sign appears here once the project has a canvas.</p>
          )}
        </aside>
      </div>
      <Translations
        project={p}
        codes={value.list.map((c) => c.code)}
        rows={words.data}
        error={words.error}
        canEdit={user.can_edit}
        reload={async () => void (await Promise.all([words.reload(), project.reload()]))}
      />
    </>
  );
}

function Translations(p: {
  project: ProjectDetail;
  codes: string[];
  rows?: WordRow[];
  error?: ApiError;
  canEdit: boolean;
  reload: () => Promise<void>;
}) {
  const { codes, rows, canEdit } = p;
  const [scope, setScope] = useState<Scope>('project');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [missing, setMissing] = useState(false);
  const [most, setMost] = useState(STEP);
  const [error, setError] = useState<ApiError | null>(null);
  const [file, setFile] = useState<{ changes: WordChange[]; unknown: number } | null>(null);
  const upload = useRef<HTMLInputElement>(null);

  /** Sends changes to the project at once, or proposes each of them for everyone. */
  const send = async (changes: { row: WordRow; code: string; text: string }[], to: Scope) => {
    setError(null);
    try {
      if (to === 'everyone')
        for (const c of changes)
          await api('name-changes', 'POST', { key: c.row.keys[0], language: c.code, text: c.text });
      else {
        const words: Record<string, Record<string, string | null>> = {};
        for (const { row, code, text } of changes)
          // The same as in the register means that nothing is changed for this project.
          for (const key of row.keys) (words[key] ??= {})[code] = text && text !== row.names[code] ? text : null;
        await api(`projects/${p.project.uid}`, 'PATCH', { words });
      }
    } catch (e) {
      setError(e as ApiError);
    }
    await p.reload();
  };
  const found = (rows ?? []).filter(
    (r) =>
      (!kind || r.kind === kind) &&
      (!missing || codes.some((c) => !nowOf(r, c))) &&
      (!search.trim() ||
        [r.label, ...r.keys, ...Object.values(r.names), ...Object.values(r.changed)].some((t) =>
          t.toLowerCase().includes(search.trim().toLowerCase()),
        )),
  );
  const lacking = codes.map((c) => [c, (rows ?? []).filter((r) => !nowOf(r, c)).length] as const).filter(([, n]) => n);
  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([toCsv(rows ?? [], codes)], { type: 'text/csv' }));
    link.download = `${p.project.uid}-translations.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return (
    <section className="card" aria-label="Translations">
      <h2>Translations</h2>
      <div className="row pad">
        <input
          type="search"
          className="grow"
          aria-label="Search the translations"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="Kind of word" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All words</option>
          {Object.entries(KINDS).map(([k, name]) => (
            <option key={k} value={k}>
              {name}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} /> Only missing
        </label>
        {canEdit && (
          <>
            <button disabled={!rows} onClick={download}>
              Download spreadsheet
            </button>
            <button disabled={!rows} onClick={() => upload.current!.click()}>
              Upload spreadsheet
            </button>
            <input
              ref={upload}
              type="file"
              accept=".csv,.tsv,.txt"
              hidden
              aria-label="Spreadsheet with translations"
              onChange={async (e) => {
                const chosen = e.target.files?.[0];
                e.target.value = '';
                if (!chosen) return;
                setError(null);
                try {
                  setFile(readCsv(await chosen.text(), rows ?? [], codes));
                } catch (problem) {
                  setError(problem as ApiError);
                }
              }}
            />
          </>
        )}
      </div>
      <div className="pad">
        {canEdit && (
          <label>
            Changes apply to{' '}
            <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
              <option value="project">this project</option>
              <option value="everyone">everyone, after approval</option>
            </select>
          </label>
        )}
        {lacking.length > 0 && (
          <p className="quiet">
            Missing: {lacking.map(([c, n]) => `${count(n, 'word')} in ${languageName(c)}`).join(', ')}. A missing word
            is left out of the sign. Darsh never makes up a translation.
          </p>
        )}
        <Problem error={error ?? p.error} />
        {!rows && !p.error && <p>{T.loading}</p>}
      </div>
      {!!rows && (
        <div className="scroll">
          <table className="translations">
            <thead>
              <tr>
                <th>Word</th>
                {codes.map((c) => (
                  <th key={c}>{languageName(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {found.slice(0, most).map((r) => (
                <tr key={r.keys[0]}>
                  <td>
                    {r.label}
                    <small>
                      {KINDS[r.kind]}
                      {r.note && `. ${r.note}`}
                    </small>
                    {r.canvases
                      .filter((c) => r.kind === 'text' || Object.keys(c.words).length)
                      .map((c) => (
                        <small key={c.uid}>
                          <Link to={`/canvas/${c.uid}`}>{c.name}</Link>
                          {r.kind !== 'text' && ` says ${Object.values(c.words).join(', ')}`}
                        </small>
                      ))}
                  </td>
                  {codes.map((code) => (
                    <td key={code}>
                      <Cell
                        key={`${scope} ${nowOf(r, code)}`}
                        row={r}
                        code={code}
                        scope={scope}
                        canEdit={canEdit && r.kind !== 'text'}
                        save={(text) => send([{ row: r, code, text }], scope)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {found.length > most && (
            <button className="link pad" onClick={() => setMost(most + STEP)}>
              Show more, {found.length - most} left
            </button>
          )}
          {!found.length && <p className="pad quiet">No word matches.</p>}
        </div>
      )}
      {file && (
        <CheckFile
          {...file}
          close={() => setFile(null)}
          use={async (to) => {
            setFile(null);
            await send(file.changes, to);
          }}
        />
      )}
    </section>
  );
}

/** One word in one language. It is saved on Enter, or when the field is left. */
function Cell(p: {
  row: WordRow;
  code: string;
  scope: Scope;
  canEdit: boolean;
  save: (text: string) => Promise<void>;
}) {
  const { row, code, scope } = p;
  const register = row.names[code] ?? '';
  const now = scope === 'everyone' ? register : nowOf(row, code);
  const [text, setText] = useState(now);
  const waiting = row.waiting[code];
  const changed = row.changed[code] !== undefined;
  const use = () => {
    const wanted = text.trim().replace(/\s+/g, ' ');
    if (wanted === now || (scope === 'everyone' && !wanted)) return setText(now);
    void p.save(wanted);
  };
  const note = waiting
    ? `“${waiting}” waits for approval`
    : changed && scope === 'project'
      ? `Changed in this project${register ? `, was ${register}` : ''}`
      : row.unapproved.includes(code)
        ? 'Not approved yet'
        : '';
  return (
    <>
      {p.canEdit ? (
        <input
          lang={code}
          style={wordStyle(code)}
          dir={languageOf(code).rtl ? 'rtl' : 'ltr'}
          aria-label={`${row.label} in ${languageName(code)}`}
          placeholder="Missing"
          maxLength={200}
          disabled={scope === 'everyone' && !!waiting}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={use}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setText(now);
          }}
        />
      ) : now ? (
        <Word code={code}>{now}</Word>
      ) : (
        <span className="quiet">Missing</span>
      )}
      {note && <small>{note}</small>}
    </>
  );
}

/** Shows what a filled-in spreadsheet would change, before anything changes. */
function CheckFile(p: { changes: WordChange[]; unknown: number; close: () => void; use: (to: Scope) => void }) {
  const [to, setTo] = useState<Scope>('project');
  useEffect(() => setTo('project'), [p.changes]);
  return (
    <Dialog label="Check the spreadsheet" close={p.close}>
      <h1>{p.changes.length ? count(p.changes.length, 'difference') : 'Nothing differs'}</h1>
      {p.unknown > 0 && (
        <p className="note amber">
          {count(p.unknown, 'row')} {p.unknown === 1 ? 'has an ID that is' : 'have IDs that are'} not on the signs of
          this project, and {p.unknown === 1 ? 'is' : 'are'} left out.
        </p>
      )}
      {p.changes.length > 0 && (
        <div className="scroll differences">
          <table>
            <thead>
              <tr>
                <th>Word</th>
                <th>Language</th>
                <th>Now</th>
                <th>In the file</th>
              </tr>
            </thead>
            <tbody>
              {p.changes.map((c) => (
                <tr key={`${c.row.keys[0]} ${c.code}`}>
                  <td>{c.row.label}</td>
                  <td>{languageName(c.code)}</td>
                  <td>{c.before ? <Word code={c.code}>{c.before}</Word> : <span className="quiet">Missing</span>}</td>
                  <td>
                    <Word code={c.code}>{c.text}</Word>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row">
        {p.changes.length > 0 && (
          <>
            <select aria-label="Apply to" value={to} onChange={(e) => setTo(e.target.value as Scope)}>
              <option value="project">For this project</option>
              <option value="everyone">For everyone, after approval</option>
            </select>
            <button className="main" onClick={() => p.use(to)}>
              {to === 'project' ? 'Use these words' : 'Send for approval'}
            </button>
          </>
        )}
        <button onClick={p.close}>{p.changes.length ? 'Cancel' : 'Close'}</button>
      </div>
    </Dialog>
  );
}
