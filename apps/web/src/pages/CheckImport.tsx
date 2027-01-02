import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { firstName } from '@darsh/engine';
import {
  api,
  useApi,
  type ApiError,
  type DataImport,
  type Difference,
  type DifferenceMap,
  type Layer,
  type Page,
} from '../api';
import { languageName } from '../languages';
import { MiniMap } from '../parts/MiniMap';
import { Sorting } from '../parts/Sorting';
import { Names, Pager, Pill, Problem } from '../parts/ui';
import { changeDetails, changeLabel, count, date, HOLDS, LAYERS, STATUS, T } from '../text';

const KINDS = { changed: 'Changed', returned: 'Back in the file', new: 'New', missing: 'Missing in file' } as const;
type KindName = keyof typeof KINDS;

export function CheckImport() {
  const { id } = useParams();
  const found = useApi<DataImport>(`imports/${id}`);
  const working = found.data?.status === 'reading' || found.data?.status === 'applying';
  const { reload } = found;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void reload(), 1000);
    return () => clearInterval(timer);
  }, [working, reload]);
  if (!found.data || String(found.data.id) !== id)
    return found.error ? <Problem error={found.error} retry={reload} /> : <p>{T.loading}</p>;
  // A fresh start whenever the status changes, because the list may be a new one.
  return <Check key={`${id}-${found.data.status}`} item={found.data} reload={reload} />;
}

function Check({ item, reload }: { item: DataImport; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [unsorted, setUnsorted] = useState(false);
  const { counts } = item;
  const status = item.status!;
  const differ = counts.new + counts.changed + counts.missing + counts.returned;
  const choosing = !unsorted && ((status === 'ready' && item.may_edit) || (status === 'sent' && item.may_decide));
  const act = async (path: string, body?: object) => {
    setBusy(true);
    setError(null);
    try {
      await api(`imports/${item.id}/${path}`, 'POST', body);
      await reload();
    } catch (e) {
      setError(e as ApiError);
    }
    setBusy(false);
  };
  const reject = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void act('reject', { comment: new FormData(e.currentTarget).get('comment') });
  };
  const steps: [string, string][] = [
    [
      'File read',
      status === 'reading' ? 'Reading now' : status === 'failed' ? 'Stopped' : count(item.records!, 'record'),
    ],
    ['Source and licence', `${item.source.name}, ${item.source.licence || 'no licence yet'}`],
    [
      'Check changes',
      status === 'reading' || status === 'failed' ? 'Not yet' : `${item.unchanged} match, ${differ} differ`,
    ],
    ['Approval', item.decided_by ? `${STATUS[status].text} by ${item.decided_by}` : 'Nothing has changed yet'],
  ];
  const now = { reading: 0, failed: 0, ready: 2, cancelled: -1 }[status as string] ?? 3;

  return (
    <>
      <p>
        <Link to="/data">{T.back}</Link>
      </p>
      <div className="head">
        <h1>Check import</h1>
        <span className="quiet grow">
          {item.file_name} · {HOLDS[item.layer]} · {item.city} · data of {date(item.data_date)}
        </span>
        <Pill tone={STATUS[status].tone}>{STATUS[status].text}</Pill>
        {item.may_edit && ['reading', 'ready', 'sent', 'failed'].includes(status) && (
          <button disabled={busy} onClick={() => void act('cancel')}>
            Cancel import
          </button>
        )}
        {status === 'ready' && item.may_edit && counts.included > 0 && (
          <button className="main" disabled={busy || unsorted} onClick={() => void act('send')}>
            Send {count(counts.included, 'change')} for approval
          </button>
        )}
        {status === 'sent' && item.may_decide && (
          <>
            <button disabled={busy} onClick={() => setRejecting(!rejecting)}>
              Reject…
            </button>
            <button className="main" disabled={busy || !counts.included} onClick={() => void act('accept')}>
              Accept {count(counts.included, 'change')}
            </button>
          </>
        )}
      </div>
      <Problem error={error} />
      {item.message && (
        <div className={`note ${status === 'failed' ? 'red' : 'amber'}`} role="status">
          {status === 'rejected' && <b>Why it was rejected: </b>}
          {item.message}
        </div>
      )}
      {rejecting && (
        <form className="card pad narrow" onSubmit={reject}>
          <label className="field">
            <span>What is wrong with this import?</span>
            <textarea name="comment" rows={3} required maxLength={1000} autoFocus />
          </label>
          <button disabled={busy}>Reject import</button>
        </form>
      )}
      <ol className="steps">
        {steps.map(([title, text], i) => (
          <li key={title} aria-current={i === now ? 'step' : undefined}>
            <b>
              {i + 1} {title}
            </b>
            <span>{text}</span>
          </li>
        ))}
      </ol>
      {Object.keys(item.name_columns).length > 0 && (
        <p>
          <b>Names in this file: </b>
          {Object.entries(item.name_columns)
            .map(([column, codes]) => `${column} is ${codes.map(languageName).join(' or ')}`)
            .join(', ')}
          . <span className="quiet">A column called name_hi or name:hi holds Hindi names, and so on.</span>
        </p>
      )}
      {status === 'sent' && !item.may_decide && (
        <div className="note blue">Someone who did not work on this import has to approve it.</div>
      )}
      {item.groups.length > 0 && (
        <Sorting
          groups={item.groups}
          disabled={busy || status !== 'ready' || !item.may_edit}
          changed={setUnsorted}
          sort={(choices) => act('sort', { choices })}
        />
      )}
      {!!item.problem_count && <Problems item={item} />}
      {differ > 0 && <Differences item={item} choosing={choosing} changed={reload} />}
      {status === 'ready' && differ === 0 && (
        <div className="note green">
          Nothing differs. {count(item.unchanged!, 'record')} in the file match the register, and every ID is kept.
        </div>
      )}
    </>
  );
}

const Problems = ({ item }: { item: DataImport }) => (
  <details className="note amber">
    <summary>{count(item.problem_count!, 'row was', 'rows were')} left out of this import</summary>
    <ul>
      {(item.problems as { row: number; part?: string; name: string; text: string }[]).map((p, i) => (
        <li key={i}>
          Row {p.row}
          {p.part && ` of ${p.part}`}
          {p.name && `, ${p.name}`}: {p.text}
        </li>
      ))}
    </ul>
    {item.problem_count! > (item.problems as unknown[]).length && <p>Only the first rows are listed.</p>}
  </details>
);

function Differences(p: { item: DataImport; choosing: boolean; changed: () => Promise<void> }) {
  const { item, choosing } = p;
  const [kind, setKind] = useState<KindName | ''>('');
  const [layer, setLayer] = useState<Layer | ''>('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<number>();
  const [error, setError] = useState<ApiError | null>(null);
  const list = useApi<Page<Difference>>(
    `imports/${item.id}/differences?page=${page}${kind && `&kind=${kind}`}${layer && `&layer=${layer}`}`,
  );
  const rows = list.data?.results ?? [];
  const shown = rows.find((d) => d.id === picked) ?? rows[0];
  const done = item.status === 'accepted';
  const only = { ...(kind && { kind }), ...(layer && { layer }) };
  const run = async (path: string, method: string, body: object) => {
    setError(null);
    try {
      await api(`imports/${item.id}/differences/${path}`, method, body);
    } catch (e) {
      setError(e as ApiError);
    }
    await Promise.all([list.reload(), p.changed()]);
  };
  const include = (d: Difference, yes: boolean) => run(String(d.id), 'PATCH', { include: yes });
  const total = layer
    ? (list.data?.count ?? 0)
    : kind
      ? item.counts[kind]
      : item.counts.new + item.counts.changed + item.counts.missing + item.counts.returned;
  return (
    <div className="split">
      <section className="card">
        <div className="row pad">
          <label>
            Show{' '}
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as KindName | '');
                setPage(1);
              }}
            >
              <option value="">all differences</option>
              {(Object.keys(KINDS) as KindName[])
                .filter((k) => item.counts[k])
                .map((k) => (
                  <option key={k} value={k}>
                    {KINDS[k]} ({item.counts[k]})
                  </option>
                ))}
            </select>
          </label>
          {item.layers.length > 1 && (
            <label>
              of{' '}
              <select
                value={layer}
                aria-label="Kind of data"
                onChange={(e) => {
                  setLayer(e.target.value as Layer | '');
                  setPage(1);
                }}
              >
                <option value="">all kinds of data</option>
                {item.layers.map((l) => (
                  <option key={l} value={l}>
                    {LAYERS[l]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {choosing && (kind || layer) && (
            <>
              <button onClick={() => void run('choose', 'POST', { include: true, ...only })}>
                Include all {total}
                {item.counts.doubtful > 0 && ' except doubtful ones'}
              </button>
              <button onClick={() => void run('choose', 'POST', { include: false, ...only })}>
                Leave out all {total}
              </button>
            </>
          )}
        </div>
        <Problem error={error ?? list.error} retry={list.error && list.reload} />
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>{done ? 'Applied' : 'Include'}</th>
                <th>Record</th>
                <th>Change</th>
                <th>Detail</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const label = changeLabel(d);
                const name = firstName(d.names) || d.uid || d.source_ref || T.noName;
                return (
                  <tr key={d.id} className={d.id === shown?.id ? 'on' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Include ${name}`}
                        checked={done ? d.applied : d.include}
                        disabled={!choosing}
                        onChange={(e) => void include(d, e.target.checked)}
                      />
                    </td>
                    <td>
                      <Names names={d.names} />
                      <small>
                        {item.layers.length > 1 && `${LAYERS[d.layer]} · `}
                        {d.uid || 'New ID on acceptance'}
                      </small>
                    </td>
                    <td>
                      <Pill tone={label.tone}>{label.text}</Pill>
                    </td>
                    <td>
                      {changeDetails(d, done).map((t) => (
                        <div key={t}>{t}</div>
                      ))}
                      {d.doubtful && (
                        <div className="bad">
                          {d.kind === 'new'
                            ? 'The file seems to have this place twice. Include it only if it is another place.'
                            : 'Another name, far away. Is this really the same place?'}
                        </div>
                      )}
                    </td>
                    <td>
                      <button className="link" onClick={() => setPicked(d.id)} aria-label={`Show ${name} on the map`}>
                        Show
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={total} go={setPage} />
      </section>
      {shown && <Detail key={shown.id} importId={item.id} d={shown} choosing={choosing} include={include} />}
    </div>
  );
}

function Detail(p: {
  importId: number;
  d: Difference;
  choosing: boolean;
  include: (d: Difference, yes: boolean) => Promise<void>;
}) {
  const { d } = p;
  const map = useApi<DifferenceMap>(`imports/${p.importId}/differences/${d.id}/map`);
  const both = d.changes.some((c) => c.field === 'position' || c.field === 'shape');
  return (
    <aside className="card">
      {map.data ? (
        <MiniMap
          label={`Map around ${firstName(d.names) || d.uid || 'the new record'}`}
          nearby={map.data.nearby}
          before={both || d.kind === 'missing' ? map.data.before : undefined}
          after={map.data.after}
        />
      ) : (
        <div className="minimap" />
      )}
      <div className="pad">
        <Problem error={map.error} retry={map.reload} />
        <h2>
          <Names names={d.names} />
        </h2>
        <p className="key">
          {(both || d.kind === 'missing') && (
            <span>
              <i className="old" /> Now
            </span>
          )}
          {d.kind !== 'missing' && (
            <span>
              <i className="new" /> In the file
            </span>
          )}
        </p>
        {p.choosing && (
          <div className="row" role="group" aria-label="Choice for this change">
            <button aria-pressed={d.include} onClick={() => void p.include(d, true)}>
              {d.kind === 'missing' ? 'Retire it' : 'Include'}
            </button>
            <button aria-pressed={!d.include} onClick={() => void p.include(d, false)}>
              {d.kind === 'missing' ? 'Keep it' : 'Leave out'}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
