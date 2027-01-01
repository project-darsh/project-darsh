import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, useApi, type ApiError, type City, type Page, type Project } from '../api';
import { Dialog } from '../parts/Dialog';
import { Field, Pager, Problem } from '../parts/ui';
import { useUser } from '../session';
import { count, date, T } from '../text';

export function Projects() {
  const [page, setPage] = useState(1);
  const list = useApi<Page<Project>>(`projects?page=${page}`);
  const cities = useApi<City[]>('cities');
  const [adding, setAdding] = useState(false);
  const user = useUser();
  const city = (code: string) => cities.data?.find((c) => c.code === code)?.name_en ?? code;
  return (
    <>
      <div className="head">
        <h1 className="grow">{T.projects}</h1>
        {user.can_edit && (
          <button className="main" onClick={() => setAdding(true)}>
            New project
          </button>
        )}
      </div>
      <Problem error={list.error} retry={list.reload} />
      {!list.data && !list.error && <p>{T.loading}</p>}
      {list.data?.count === 0 && (
        <p className="card pad">
          A project holds the canvases that belong together, such as all the signs of one station.
        </p>
      )}
      {!!list.data?.count && (
        <section className="card scroll">
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>City</th>
                <th>Canvases</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {list.data.results.map((p) => (
                <tr key={p.uid}>
                  <td>
                    <Link to={`/projects/${p.uid}`}>{p.name}</Link>
                    <small>{p.uid}</small>
                  </td>
                  <td>{city(p.city)}</td>
                  <td>{p.canvas_count}</td>
                  <td>
                    {date(p.created_at)}
                    <small>{p.created_by}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={page} total={list.data.count} go={setPage} />
        </section>
      )}
      {list.data && <p className="quiet">{count(list.data.count, 'project')}</p>}
      {adding && <NewProject cities={cities.data ?? []} close={() => setAdding(false)} />}
    </>
  );
}

function NewProject({ cities, close }: { cities: City[]; close: () => void }) {
  const go = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      const made = await api<Project>('projects', 'POST', Object.fromEntries(new FormData(e.currentTarget)));
      go(`/projects/${made.uid}`);
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
    }
  };
  return (
    <Dialog label="New project" close={close}>
      <form onSubmit={submit}>
        <h1>New project</h1>
        <Problem error={error} />
        <Field label="Project name" error={error?.fields.name}>
          <input name="name" required maxLength={120} autoFocus />
        </Field>
        <Field
          label="City"
          error={error?.fields.city}
          hint="Its streets and places fill the maps. This cannot be changed later."
        >
          <select name="city">
            {cities.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name_en}
              </option>
            ))}
          </select>
        </Field>
        <div className="row">
          <button className="main" disabled={busy}>
            Create project
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
