import { useState } from 'react';
import { api, useApi, type ApiError, type NameChange, type Page } from '../api';
import { languageName } from '../languages';
import { count, date } from '../text';
import { Pager, Problem, Word } from './ui';

/** Names that someone wants to change for everyone. Another person decides about each language. */
export function NameChanges() {
  const [page, setPage] = useState(1);
  const list = useApi<Page<NameChange>>(`name-changes?status=waiting&page=${page}`);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(0);
  const [refusing, setRefusing] = useState(0);
  const decide = async (id: number, path: string, body?: object) => {
    setError(null);
    setBusy(id);
    try {
      await api(`name-changes/${id}/${path}`, 'POST', body);
      setRefusing(0);
    } catch (e) {
      setError(e as ApiError);
    }
    await list.reload();
    setBusy(0);
  };
  const rows = list.data?.results;
  return (
    <section className="card" aria-label="Names waiting for approval">
      <h2>Names waiting for approval</h2>
      <Problem error={error ?? list.error} />
      {rows?.length === 0 && (
        <p className="pad">
          Nothing waits. Editors send a name here from Places, from a canvas or from the translations of a project.
        </p>
      )}
      {!!rows?.length && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Language</th>
                <th>Now</th>
                <th>New</th>
                <th>Sent</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    {c.label}
                    <small>
                      {c.keys.length > 1
                        ? count(c.keys.length, 'piece of this street', 'pieces of this street')
                        : c.keys[0]}
                    </small>
                  </td>
                  <td>{languageName(c.language)}</td>
                  <td>{c.before ? <Word code={c.language}>{c.before}</Word> : <span className="quiet">None</span>}</td>
                  <td>
                    <b>
                      <Word code={c.language}>{c.text}</Word>
                    </b>
                    {c.before === c.text && <small>No change, only approval</small>}
                  </td>
                  <td>
                    {date(c.made_at)}
                    <small>{c.made_by}</small>
                  </td>
                  <td>
                    {refusing === c.id ? (
                      <form
                        className="row tight"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void decide(c.id, 'reject', { comment: new FormData(e.currentTarget).get('comment') });
                        }}
                      >
                        <input
                          name="comment"
                          required
                          maxLength={500}
                          autoFocus
                          aria-label="Why not?"
                          placeholder="Why not?"
                        />
                        <button>Reject</button>
                      </form>
                    ) : (
                      <span className="row tight">
                        {c.may_decide && (
                          <>
                            <button
                              className="main"
                              disabled={busy === c.id}
                              aria-label={`Accept ${c.text}`}
                              onClick={() => void decide(c.id, 'accept')}
                            >
                              Accept
                            </button>
                            <button aria-label={`Reject ${c.text}`} onClick={() => setRefusing(c.id)}>
                              Reject…
                            </button>
                          </>
                        )}
                        {c.may_withdraw && (
                          <button
                            className="link"
                            aria-label={`Withdraw ${c.text}`}
                            onClick={() => void decide(c.id, 'withdraw')}
                          >
                            Withdraw
                          </button>
                        )}
                        {!c.may_decide && !c.may_withdraw && <span className="quiet">An approver decides</span>}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} total={list.data?.count ?? 0} go={setPage} />
    </section>
  );
}
