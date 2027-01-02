import { useState } from 'react';
import { useApi, type Group, type Layer, type LocationType, type Target } from '../api';
import { count, LAYERS, STREET_LEVELS } from '../text';
import { Pill } from './ui';

const FORMS = { points: 'Points', lines: 'Lines', areas: 'Areas', other: 'Another shape' } as const;
/** Which kinds of data each shape can be. */
const FITS: Record<Group['form'], Layer[]> = {
  points: ['stops'],
  lines: ['water', 'metro'],
  areas: ['buildings', 'parks', 'water'],
  other: [],
};
type Choice = { key: string } & Required<Target>;

const code = (t: Target) => [t.layer, t.layer === 'places' ? t.type : '', t.level ?? ''].join('/');
const target = (value: string): Required<Target> => {
  const [layer, type, level] = value.split('/');
  return { layer: layer as Layer, type, level: level ? Number(level) : null };
};

/** What a mixed file holds, and what each group of its records becomes. An editor can correct it. */
export function Sorting(p: {
  groups: Group[];
  disabled: boolean;
  changed: (yes: boolean) => void;
  sort: (choices: Choice[]) => Promise<void>;
}) {
  const types = useApi<LocationType[]>('location-types').data ?? [];
  const [edits, setEdits] = useState<Record<string, string>>({});
  const edited = Object.keys(edits).length;
  const set = (next: Record<string, string>) => {
    setEdits(next);
    p.changed(Object.keys(next).length > 0);
  };
  const change = (g: Group, value: string) => {
    const { [g.key]: _, ...rest } = edits;
    const now = g.complete || g.chosen ? (g.complete ? code(g) : '//') : undefined;
    set(value === now ? rest : { ...rest, [g.key]: value });
  };
  const used = p.groups.filter((g) => g.complete);
  const left = p.groups.filter((g) => !g.complete);
  const totals = Object.entries(LAYERS)
    .map(([layer, name]) => [name, used.filter((g) => g.layer === layer).reduce((n, g) => n + g.count, 0)] as const)
    .filter(([, n]) => n);
  const remembered = p.groups.filter((g) => g.chosen).length;
  const table = (groups: Group[]) => (
    <div className="scroll sorting">
      <table>
        <thead>
          <tr>
            <th>In the file</th>
            <th>Records</th>
            <th>Becomes</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const said = g.word || 'No description';
            return (
              <tr key={g.key} className={g.key in edits ? 'on' : ''}>
                <td>
                  {said}
                  <small>{[g.part, FORMS[g.form]].filter(Boolean).join(' · ')}</small>
                </td>
                <td>
                  {g.count.toLocaleString('en-IN')}
                  {g.samples.length > 0 && <small dir="auto">{g.samples.join(', ')}</small>}
                </td>
                <td>
                  <select
                    aria-label={`What “${said}” becomes`}
                    value={edits[g.key] ?? (g.complete ? code(g) : g.chosen ? '//' : '')}
                    disabled={p.disabled || g.form === 'other'}
                    onChange={(e) => change(g, e.target.value)}
                  >
                    {!g.complete && !g.chosen && <option value="">{unknown(g)}</option>}
                    <option value="//">Leave out</option>
                    {g.form === 'lines' &&
                      Object.entries(STREET_LEVELS).map(([level, name]) => (
                        <option key={level} value={`streets//${level}`}>
                          Street, {name}
                        </option>
                      ))}
                    {FITS[g.form].map((l) => (
                      <option key={l} value={`${l}//`}>
                        {LAYERS[l]}
                      </option>
                    ))}
                    {(g.form === 'points' || g.form === 'areas') && (
                      <optgroup label="A place">
                        {types
                          .filter((t) => t.code !== 'stop')
                          .map((t) => (
                            <option key={t.code} value={`places/${t.code}/`}>
                              {t.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </select>{' '}
                  {g.chosen && !(g.key in edits) && <Pill tone="blue">Chosen by an editor</Pill>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <section className="card" aria-labelledby="sorting">
      <h2 id="sorting">What Darsh found in the file</h2>
      <p className="pad">
        {totals.length
          ? totals.map(([name, n]) => `${name} ${n.toLocaleString('en-IN')}`).join(' · ')
          : 'Darsh recognised none of these records. Choose what they are below.'}
        {remembered > 0 && (
          <small>
            {count(remembered, 'group was', 'groups were')} sorted by an editor. Darsh remembers this for the next file
            from this source.
          </small>
        )}
      </p>
      {edited > 0 && (
        <div className="note amber row" role="status">
          <span className="grow">
            {count(edited, 'group has', 'groups have')} a new choice. The differences below are out of date until Darsh
            sorts again.
          </span>
          <button onClick={() => set({})} disabled={p.disabled}>
            Undo
          </button>
          <button
            className="main"
            disabled={p.disabled}
            onClick={() => void p.sort(Object.entries(edits).map(([key, value]) => ({ key, ...target(value) })))}
          >
            Sort again
          </button>
        </div>
      )}
      {used.length > 0 && table(used)}
      {left.length > 0 && (
        <details open={!used.length || undefined}>
          <summary className="pad">
            {count(
              left.reduce((n, g) => n + g.count, 0),
              'record',
            )}{' '}
            in {count(left.length, 'group')} left out. Give a group a kind to import it.
          </summary>
          {table(left)}
        </details>
      )}
    </section>
  );
}

const unknown = (g: Group) =>
  g.layer === 'streets'
    ? 'Streets. Choose how large'
    : g.layer === 'places'
      ? 'Places. Choose which kind'
      : 'Not recognised, left out';
