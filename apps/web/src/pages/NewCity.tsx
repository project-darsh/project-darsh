import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, type ApiError, type City } from '../api';
import { languageName, wordStyle } from '../languages';
import { LanguagePicker } from '../parts/LanguageList';
import { Field, Problem } from '../parts/ui';
import { T } from '../text';

const EDGES = ['west', 'south', 'east', 'north'] as const;
type Edges = Record<(typeof EDGES)[number], string>;
const LABELS = { west: 'West edge', south: 'South edge', east: 'East edge', north: 'North edge' };
const KM = 111.3; // in one degree of latitude

/** An admin adds a city. Its area decides which records an import may bring in. */
export function NewCity() {
  const go = useNavigate();
  const [languages, setLanguages] = useState(['mr', 'en']);
  const [names, setNames] = useState<Record<string, string>>({});
  const [edges, setEdges] = useState<Edges>({ west: '', south: '', east: '', north: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const e = error?.fields ?? {};
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api<City>('cities', 'POST', {
        code: String(new FormData(event.currentTarget).get('code')).trim().toUpperCase(),
        languages,
        names: Object.fromEntries(languages.map((l) => [l, names[l]?.trim()]).filter(([, text]) => text)),
        ...edges,
      });
      go('/data/new');
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
    }
  };
  return (
    <>
      <p>
        <Link to="/data">{T.back}</Link>
      </p>
      <div className="head">
        <h1>Add a city</h1>
      </div>
      <form className="card pad narrow" onSubmit={submit}>
        <Problem error={error} />
        <Field
          label="Code"
          error={e.code}
          hint="Three letters, such as PUN for Pune. It becomes part of every permanent ID and QR code in this city, so it can never be changed."
        >
          <input name="code" required maxLength={3} minLength={3} pattern="[A-Za-z]{3}" autoCapitalize="characters" />
        </Field>
        <fieldset>
          <legend>Names, in its usual languages</legend>
          <p className="quiet">New projects in this city start with these languages, the first one as the main one.</p>
          {languages.map((l) => (
            <div className="row" key={l}>
              <Field label={languageName(l)}>
                <input
                  lang={l}
                  dir="auto"
                  style={wordStyle(l)}
                  required={l === 'en'}
                  maxLength={200}
                  value={names[l] ?? ''}
                  onChange={(event) => setNames({ ...names, [l]: event.target.value })}
                />
              </Field>
              {l !== 'en' && (
                <button
                  type="button"
                  aria-label={`Remove ${languageName(l)}`}
                  onClick={() => setLanguages(languages.filter((x) => x !== l))}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          <LanguagePicker
            not={languages}
            pick={(l) => setLanguages([...languages.slice(0, -1), l, languages.at(-1)!])}
          />
          {(e.names || e.languages) && <small className="bad">{e.names || e.languages}</small>}
        </fieldset>
        <fieldset>
          <legend>Its area</legend>
          <p className="quiet">
            In degrees, such as 73.6 west, 18.3 south, 74.15 east and 18.8 north for Pune. Imports refuse records
            outside it, so include the outskirts.
          </p>
          <div className="grid">
            {EDGES.map((edge) => (
              <Field key={edge} label={LABELS[edge]} error={e[edge]}>
                <input
                  type="number"
                  step="any"
                  required
                  value={edges[edge]}
                  onChange={(event) => setEdges({ ...edges, [edge]: event.target.value })}
                />
              </Field>
            ))}
          </div>
          <AreaMap edges={edges} />
        </fieldset>
        <div className="row">
          <button className="main" disabled={busy}>
            {busy ? 'Adding…' : 'Add city'}
          </button>
          <Link className="button" to="/data">
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}

/** The area in its true proportions, with its size, so that a wrong number is easy to see. */
function AreaMap({ edges }: { edges: Edges }) {
  if (EDGES.some((edge) => edges[edge] === '')) return null;
  const [west, south, east, north] = EDGES.map((edge) => Number(edges[edge]));
  if (east <= west || north <= south)
    return (
      <div className="note amber" role="status">
        {east <= west ? 'The west edge lies east of the east edge.' : 'The south edge lies north of the north edge.'}{' '}
        Check whether the two numbers are swapped.
      </div>
    );
  const wide = (east - west) * KM * Math.cos((((north + south) / 2) * Math.PI) / 180);
  const high = (north - south) * KM;
  const scale = Math.min(200 / wide, 110 / high);
  const [w, h] = [wide * scale, high * scale];
  const km = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} km`;
  return (
    <>
      <svg
        className="areamap"
        viewBox="-160 -90 320 180"
        role="img"
        aria-label={`${km(wide)} wide and ${km(high)} high`}
      >
        <rect x={-w / 2} y={-h / 2} width={w} height={h} />
        <text y={-h / 2 - 8}>{north}° north</text>
        <text y={h / 2 + 17}>{south}° south edge</text>
        <text x={-w / 2 - 6} textAnchor="end">
          {west}°
        </text>
        <text x={w / 2 + 6} textAnchor="start">
          {east}°
        </text>
        <text y={4}>
          {km(wide)} × {km(high)}
        </text>
      </svg>
      <a
        href={`https://www.openstreetmap.org/?minlon=${west}&minlat=${south}&maxlon=${east}&maxlat=${north}&box=yes`}
        target="_blank"
        rel="noreferrer"
      >
        See this area on OpenStreetMap
      </a>
    </>
  );
}
