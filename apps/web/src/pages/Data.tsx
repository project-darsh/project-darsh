import { useState } from 'react';
import { Link } from 'react-router';
import { api, useApi, type ApiError, type DataImport, type Page, type Source } from '../api';
import { NameChanges } from '../parts/NameChanges';
import { Field, Pager, Pill, Problem } from '../parts/ui';
import { useUser } from '../session';
import { count, date, HOLDS, STATUS, T } from '../text';

const differ = ({ counts: c }: DataImport) => c.new + c.changed + c.missing + c.returned;

export function Data() {
  const user = useUser();
  const [page, setPage] = useState(1);
  const imports = useApi<Page<DataImport>>(`imports?page=${page}`);
  const list = imports.data?.results;
  return (
    <>
      <div className="head">
        <h1>{T.data}</h1>
        {user.role === 'admin' && (
          <Link className="button" to="/data/cities/new">
            Add a city
          </Link>
        )}
        {user.can_edit && (
          <Link className="button main" to="/data/new">
            Import a GIS file
          </Link>
        )}
      </div>
      <Problem error={imports.error} retry={imports.reload} />
      <section className="card">
        <h2>Imports</h2>
        {!list && !imports.error && <p className="pad">{T.loading}</p>}
        {list?.length === 0 && (
          <p className="pad">
            Nothing has been imported yet. Streets, places and bus stops arrive here as GIS files
            {user.can_edit ? ', so start with “Import a GIS file”.' : ' from an editor.'}
          </p>
        )}
        {!!list?.length && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Data</th>
                  <th>Status</th>
                  <th>Differences</th>
                  <th>Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link to={`/data/imports/${i.id}`}>{i.file_name}</Link>
                      <small>{i.source.name}</small>
                    </td>
                    <td>
                      {HOLDS[i.layer]}
                      <small>{i.city}</small>
                    </td>
                    <td>
                      {i.status === 'ready' && !differ(i) ? (
                        <Pill tone="green">Nothing differs</Pill>
                      ) : (
                        <Pill tone={STATUS[i.status!].tone}>{STATUS[i.status!].text}</Pill>
                      )}
                    </td>
                    <td>{count(differ(i), 'difference')}</td>
                    <td>
                      {date(i.created_at)}
                      <small>{i.uploaded_by}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={imports.data?.count ?? 0} go={setPage} />
      </section>
      <NameChanges />
      <Sources />
    </>
  );
}

function Sources() {
  const user = useUser();
  const sources = useApi<Source[]>('sources');
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="card">
      <h2>Sources and licences</h2>
      <Problem error={sources.error} retry={sources.reload} />
      {sources.data?.length === 0 && <p className="pad">Sources are added with the first file from each of them.</p>}
      {!!sources.data?.length && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Licence</th>
                <th>Credit on maps</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sources.data.map((s) =>
                open === s.id ? (
                  <tr key={s.id}>
                    <td colSpan={4}>
                      <EditSource
                        source={s}
                        close={(saved) => {
                          setOpen(null);
                          if (saved) void sources.reload();
                        }}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={s.id}>
                    <td>
                      {s.name}
                      <small>
                        {s.open_map_data
                          ? 'OpenStreetMap, kept in separate tables'
                          : s.from_cdsa
                            ? 'CDSA’s own data'
                            : s.publisher}
                      </small>
                    </td>
                    <td>{s.licence || <Pill tone="amber">Missing, drafts only</Pill>}</td>
                    <td>{s.credit || <span className="quiet">None</span>}</td>
                    <td>
                      {user.can_edit && (
                        <button className="link" onClick={() => setOpen(s.id)} aria-label={`Edit ${s.name}`}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EditSource({ source, close }: { source: Source; close: (saved: boolean) => void }) {
  const [error, setError] = useState<ApiError | null>(null);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api(`sources/${source.id}`, 'PATCH', Object.fromEntries(new FormData(e.currentTarget)));
          close(true);
        } catch (problem) {
          setError(problem as ApiError);
        }
      }}
    >
      <Problem error={error} />
      <SourceFields source={source} error={error} />
      <div className="row">
        <button className="main">Save source</button>
        <button type="button" onClick={() => close(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function SourceFields({ source, error }: { source?: Source; error?: ApiError | null }) {
  const e = error?.fields ?? {};
  return (
    <div className="grid">
      <Field label="Source name" error={e.name}>
        <input name="name" defaultValue={source?.name} required maxLength={120} />
      </Field>
      <Field label="Publisher" error={e.publisher}>
        <input name="publisher" defaultValue={source?.publisher} maxLength={120} />
      </Field>
      <Field label="Licence" error={e.licence} hint="Without one, the data works in drafts only.">
        <input name="licence" defaultValue={source?.licence} maxLength={120} />
      </Field>
      <Field label="Credit to print on maps" error={e.credit}>
        <input name="credit" defaultValue={source?.credit} maxLength={200} />
      </Field>
    </div>
  );
}
