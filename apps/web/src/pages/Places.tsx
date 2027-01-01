import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useApi, type LocationType, type CanvasLink, type Nearby, type Page, type Place } from '../api';
import { MiniMap } from '../parts/MiniMap';
import { Names, Pager, Pill, Problem } from '../parts/ui';
import { count, date, T } from '../text';

const name = (p: Place, language: 'en' | 'mr') => p.names.find((n) => n.language === language);

function Approval({ place }: { place: Place }) {
  const waiting = [
    name(place, 'mr') && !name(place, 'mr')!.approved && 'Marathi',
    name(place, 'en') && !name(place, 'en')!.approved && 'English',
  ].filter(Boolean);
  if (!name(place, 'mr')) return <Pill tone="red">Marathi name missing</Pill>;
  if (waiting.length === 2) return <Pill tone="amber">Names to approve</Pill>;
  if (waiting.length) return <Pill tone="amber">{waiting[0]} name to approve</Pill>;
  return <Pill tone="green">Approved</Pill>;
}

export function Places() {
  const { uid } = useParams();
  const [query, setQuery] = useSearchParams();
  const [typed, setTyped] = useState(query.get('search') ?? '');
  const page = Number(query.get('page') ?? 1);
  const types = useApi<LocationType[]>('location-types');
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
              {t.name_en}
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
                          <Names mr={name(p, 'mr')?.text ?? ''} en={name(p, 'en')?.text ?? ''} />
                        </Link>
                        <small>{p.uid}</small>
                      </td>
                      <td>{p.type.name_en}</td>
                      <td>
                        <Approval place={p} />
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
          <PlacePanel key={uid} uid={uid} />
        ) : (
          <aside className="card pad quiet">Choose a place to see its details.</aside>
        )}
      </div>
    </>
  );
}

function PlacePanel({ uid }: { uid: string }) {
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
  const rows: [string, string][] = [
    ['Type', p.type.name_en],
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
          <Names mr={name(p, 'mr')?.text ?? ''} en={name(p, 'en')?.text ?? ''} />
        </h2>
        <p className="quiet">
          {p.uid} {p.retired && <Pill tone="grey">Retired</Pill>}
        </p>
        <dl>
          {(['mr', 'en'] as const).map((language) => {
            const n = name(p, language);
            return (
              <div key={language}>
                <dt>{language === 'mr' ? 'Marathi name' : 'English name'}</dt>
                <dd>
                  <span lang={language}>{n?.text ?? 'Missing'}</span>{' '}
                  {n && (
                    <Pill tone={n.approved ? 'green' : 'amber'}>{n.approved ? 'Approved' : 'Not approved yet'}</Pill>
                  )}
                </dd>
              </div>
            );
          })}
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
