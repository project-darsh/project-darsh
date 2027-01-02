import { useEffect, useState, type FormEvent } from 'react';
import { api, useApi, type ApiError, type Font, type GoogleFont } from '../api';
import { Dialog } from '../parts/Dialog';
import { Field, Pill, Problem } from '../parts/ui';
import { T } from '../text';
import { SCRIPTS } from '../languages';
import { loadFonts, useFonts, type KnownFont } from './fonts';

const known = (scripts: string[]) => Object.keys(SCRIPTS).filter((s) => scripts.includes(s));
const languages = (scripts: string[]) => known(scripts).map((s) => SCRIPTS[s].name).join(', '); // prettier-ignore
/** Three scripts show what a font looks like. Some have twenty. */
const words = (scripts: string[]) => known(scripts).slice(0, 3).map((s) => SCRIPTS[s].sample).join(' '); // prettier-ignore

export function FontCard({ font, children }: { font: KnownFont; children?: React.ReactNode }) {
  return (
    <div className="font">
      <span className="grow">
        <b>{font.family}</b>
        <small>
          {languages(font.scripts)} · {font.from} · {font.licence}
        </small>
        {!font.hasBold && <small>It has no bold weight.</small>}
      </span>
      <span className="sample" style={{ fontFamily: `'${font.family}'` }}>
        {words(font.scripts)}
      </span>
      {font.retired && <Pill tone="grey">Retired</Pill>}
      {children}
    </div>
  );
}

/** Lists the fonts that have the letters of a script, or all of them. */
export function FontSelect(p: {
  label: string;
  script?: string;
  value: string;
  none?: string;
  disabled?: boolean;
  set: (family: string) => void;
}) {
  const { fonts } = useFonts();
  const list = fonts.filter((f) => f.family === p.value || (!f.retired && (!p.script || f.scripts.includes(p.script))));
  return (
    <select
      aria-label={p.label}
      disabled={p.disabled}
      value={p.value}
      onChange={(e) => p.set(e.target.value)}
      style={p.value ? { fontFamily: `'${p.value}'` } : undefined}
    >
      {p.none && <option value="">{p.none}</option>}
      {list.map((f) => (
        <option key={f.family} value={f.family} style={{ fontFamily: `'${f.family}'` }}>
          {f.family}
        </option>
      ))}
    </select>
  );
}

/** Shows a Google font in a few letters, fetched by the Darsh server. */
function GoogleSample({ font }: { font: GoogleFont }) {
  const family = `sample ${font.family}`;
  const text = words(font.scripts);
  const [there, setThere] = useState(false);
  useEffect(() => {
    let gone = false;
    const face = new FontFace(
      family,
      `url(/api/fonts/sample?family=${encodeURIComponent(font.family)}&text=${encodeURIComponent(text)})`,
    );
    face.load().then(
      () => {
        document.fonts.add(face);
        if (!gone) setThere(true);
      },
      () => {},
    );
    return () => {
      gone = true;
      document.fonts.delete(face);
    };
  }, [family, font.family, text]);
  return (
    <span className="sample" style={{ fontFamily: `'${family}'`, visibility: there ? 'visible' : 'hidden' }}>
      {text}
    </span>
  );
}

/** Adds a font from Google Fonts, or from files with proof of their licence. */
export function AddFont(p: { script?: string; close: () => void; done: (family: string) => void }) {
  const [from, setFrom] = useState<'google' | 'files'>('google');
  const [script, setScript] = useState<string>(p.script ?? 'deva');
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const wait = setTimeout(() => setAsked(search), 250);
    return () => clearTimeout(wait);
  }, [search]);
  const found = useApi<GoogleFont[]>(
    from === 'google' ? `fonts/google?script=${script}&search=${encodeURIComponent(asked)}` : null,
  );
  const add = async (name: string, path: string, body: object) => {
    setBusy(name);
    setError(null);
    try {
      const font = await api<Font>(path, 'POST', body);
      await loadFonts();
      p.done(font.family);
    } catch (e) {
      setError(e as ApiError);
      setBusy('');
    }
  };
  const first = error && (Object.values(error.fields)[0] ?? error.message);
  return (
    <Dialog label="Add a font" close={p.close}>
      <div className="head">
        <h1 className="grow">Add a font</h1>
        <button onClick={p.close}>Close</button>
      </div>
      <p className="quiet">
        Darsh keeps its own copy, so a later change to the font cannot move the names on a finished sign. Everyone can
        use it.
      </p>
      <div className="row tight choose" role="group" aria-label="Where from">
        <button aria-pressed={from === 'google'} onClick={() => setFrom('google')}>
          Google Fonts
        </button>
        <button aria-pressed={from === 'files'} onClick={() => setFrom('files')}>
          A font file
        </button>
      </div>
      {first && (
        <p className="note red" role="alert">
          {first}
        </p>
      )}
      {from === 'google' ? (
        <>
          <div className="row tight">
            <input
              type="search"
              className="grow"
              aria-label="Search Google Fonts"
              placeholder={`Search Google Fonts with ${SCRIPTS[script].name} letters`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select aria-label="Script" value={script} onChange={(e) => setScript(e.target.value)}>
              {Object.entries(SCRIPTS).map(([k, s]) => (
                <option key={k} value={k}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <Problem error={found.error} retry={found.reload} />
          {!found.data && !found.error && <p>{T.loading}</p>}
          {found.data?.length === 0 && <p className="quiet">No other font with this name has these letters.</p>}
          <div className="fonts">
            {found.data?.map((f) => (
              <div className="font" key={f.family}>
                <span className="grow">
                  <b>{f.family}</b>
                  <small>
                    {languages(f.scripts)} · {f.licence}
                  </small>
                </span>
                <GoogleSample font={f} />
                <button
                  disabled={!!busy}
                  aria-label={`Add ${f.family}`}
                  onClick={() => void add(f.family, 'fonts/google', { family: f.family })}
                >
                  {busy === f.family ? 'Adding…' : 'Add'}
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            if (!(data.get('bold') as File).size) data.delete('bold');
            void add('file', 'fonts', data);
          }}
        >
          <Field label="Regular weight, TTF" error={error?.fields.regular}>
            <input type="file" name="regular" required accept=".ttf" />
          </Field>
          <Field label="Bold weight, TTF" hint="Leave it out for a variable font." error={error?.fields.bold}>
            <input type="file" name="bold" accept=".ttf" />
          </Field>
          <Field label="Licence" error={error?.fields.licence}>
            <input name="licence" required maxLength={120} placeholder="Bought from the foundry, 2026" />
          </Field>
          <Field
            label="Proof of the licence"
            hint="The licence, the bill, or a letter that gives permission."
            error={error?.fields.proof}
          >
            <input type="file" name="proof" required accept=".pdf,.txt,.png,.jpg,.jpeg" />
          </Field>
          <button className="main" disabled={!!busy}>
            {busy ? 'Adding…' : 'Add font'}
          </button>
        </form>
      )}
    </Dialog>
  );
}
