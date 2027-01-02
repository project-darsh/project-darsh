import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useApi, type City, type LocationType, type CanvasLink, type Nearby, type Page, type Place } from '../api';
import { languageName, namesOf } from '../languages';
import { MiniMap } from '../parts/MiniMap';
import { RegisterNames } from '../parts/RegisterNames';
import { Names, Pager, Pill, Problem } from '../parts/ui';
import { count, date, T } from '../text';

/** Says what the names still need, in the usual languages of the city and in any other that the place has. */
function Approval({ place, usual }: { place: Place; usual: string[] }) {
  const missing = usual.filter((code) => !place.names.some((n) => n.language === code));
  const waiting = place.names.filter((n) => !n.approved);
  if (missing.length) return <Pill tone="red">{languageName(missing[0])} name missing</Pill>;
  if (waiting.length > 1) return <Pill tone="amber">Names to approve</Pill>;
  if (waiting.length) return <Pill tone="amber">{languageName(waiting[0].language)} name to approve</Pill>;
  return <Pill tone="green">Approved</Pill>;
}

export function Places() {
  const { uid } = useParams();
  const [query, setQuery] = useSearchParams();
  const [typed, setTyped] = useState(query.get('search') ?? '');
  const page = Number(query.get('page') ?? 1);
  const types = useApi<LocationType[]>('location-types');
  const cities = useApi<City[]>('cities');
  const usual = (code: string) => cities.data?.find((c) => c.code === code)?.languages ?? [];
  const list = useApi<Page<Place>>(`places?${query}`);
  const set = (changes: Record<string, string>) =>
    setQuery(
      (q) => {
        const next = new URLSearchParams(q);
        for (const [k, v] of Object.entries(changes))
          if (v) next.set(k, v);
          else next.delete(k);
        return next;
      },
      { replace: true },
    );
  useEffect(() => {
    const now = query.get('search') ?? '';
    if (typed.trim() === now) return;
    const timer = setTimeout(() => set({ search: typed.trim(), page: '' }), 250);
    return () => clearTimeout(timer);
  });
  const searching = !!(query.get('search') || query.get('type'));
  return (
    <>
      <div className="head">
        <h1>{T.places}</h1>
        <input
          type="search"
          className="grow"
          placeholder={T.search}
          aria-label={T.search}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <select
          aria-label="Type"
          value={query.get('type') ?? ''}
          onChange={(e) => set({ type: e.target.value, page: '' })}
        >
          <option value="">{T.allTypes}</option>
          {types.data?.map((t) => (
            <option key={t.code} value={t.code}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <Problem error={list.error} retry={list.reload} />
      <div className="split">
        <section className="card">
          {list.data?.count === 0 && (
            <p className="pad">
              {searching
                ? 'No place matches this search. Try fewer words.'
                : 'The register is empty. Places and bus stops arrive through Data.'}
            </p>
          )}
          {!!list.data?.count && (
            <div className="scroll">
              <table>
                <caption className="pad">{count(list.data.count, 'place')}</caption>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.results.map((p) => (
                    <tr key={p.uid} className={p.uid === uid ? 'on' : ''}>
                      <td>
                        <Link to={{ pathname: `/places/${p.uid}`, search: query.toString() }}>
                          <Names names={namesOf(p.names)} order={usual(p.city)} />
                        </Link>
                        <small>{p.uid}</small>
                      </td>
                      <td>{p.type.name}</td>
                      <td>
                        <Approval place={p} usual={usual(p.city)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager page={page} total={list.data?.count ?? 0} go={(n) => set({ page: String(n) })} />
        </section>
        {uid ? (
          <PlacePanel key={uid} uid={uid} usualOf={usual} />
        ) : (
          <aside className="card pad quiet">Choose a place to see its details.</aside>
        )}
      </div>
    </>
  );
}

function PlacePanel({ uid, usualOf }: { uid: string; usualOf: (city: string) => string[] }) {
  const place = useApi<Place>(`places/${encodeURIComponent(uid)}`);
  const nearby = useApi<Nearby[]>(`places/${encodeURIComponent(uid)}/nearby`);
  const maps = useApi<Page<CanvasLink>>(`canvases?size=20&uses=${encodeURIComponent(uid)}`);
  const p = place.data;
  if (!p)
    return (
      <aside className="card pad">
        {place.error ? <Problem error={place.error} retry={place.reload} /> : T.loading}
      </aside>
    );
  const usual = usualOf(p.city);
  const rows: [string, string][] = [
    ['Type', p.type.name],
    ['Priority on maps', String(p.priority)],
    ['Source', `${p.source.name}, ${p.source.licence || 'no licence yet'}`],
    ['Date of the data', date(p.data_date)],
    ['Last checked on site', p.last_verified ? date(p.last_verified) : 'Not yet'],
    ['Owner', p.owner || 'Not known'],
    ['Sector', p.sector || 'Not set'],
  ];
  return (
    <aside className="card">
      <MiniMap label={`Map around ${p.uid}`} nearby={nearby.data ?? []} after={[[[0, 0]]]} />
      <div className="pad">
        <h2>
          <Names names={namesOf(p.names)} order={usual} />
        </h2>
        <p className="quiet">
          {p.uid} {p.retired && <Pill tone="grey">Retired</Pill>}
        </p>
        <dl>
          <RegisterNames word={uid} names={p.names} usual={usual} />
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {!!maps.data?.count && (
          <>
            <p>
              <b>On {count(maps.data.count, 'canvas', 'canvases')}</b>
            </p>
            <ul>
              {maps.data.results.map((c) => (
                <li key={c.uid}>
                  <Link to={`/canvas/${c.uid}`}>
                    {c.project}, {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}
