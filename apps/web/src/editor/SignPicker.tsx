import { useState } from 'react';
import { SIGN_ADDRESS, type Point } from '@darsh/engine';
import { api, useApi, type ApiError, type Page, type Sign } from '../api';
import { Dialog } from '../parts/Dialog';
import { Problem } from '../parts/ui';
import { T } from '../text';

/** Shows which sign a canvas is for, and changes it. */
export function SignPicker(p: {
  city: string;
  sign?: string;
  canEdit: boolean;
  /** Map position of "You are here", which a new sign gets. */
  at?: Point;
  set: (sign: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const now = useApi<Sign>(p.sign ? `signs/${p.sign}` : null);
  return (
    <div className="prop">
      <span>Sign</span>
      <span className="row tight">
        <span>{p.sign ? `${now.data?.uid === p.sign ? now.data.name : ''} ${p.sign}` : 'None yet'}</span>
        {p.canEdit && (
          <button className="link" aria-label="Choose sign" onClick={() => setOpen(true)}>
            {p.sign ? 'Change' : 'Choose'}
          </button>
        )}
      </span>
      {open && (
        <SignDialog
          {...p}
          close={() => setOpen(false)}
          set={(sign) => {
            p.set(sign);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

function SignDialog(p: {
  city: string;
  sign?: string;
  at?: Point;
  set: (sign: string | undefined) => void;
  close: () => void;
}) {
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const list = useApi<Page<Sign>>(`signs?city=${p.city}&search=${encodeURIComponent(search)}`);
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await api<Sign>('signs', 'POST', { city: p.city, name: name.trim(), metres: p.at });
      p.set(made.uid);
    } catch (e) {
      setError(e as ApiError);
      setBusy(false);
    }
  };
  return (
    <Dialog label="Choose a sign" close={p.close}>
      <div className="head">
        <h1 className="grow">Choose a sign</h1>
        <button onClick={p.close}>Close</button>
      </div>
      <p className="quiet">
        The QR code on the map opens {SIGN_ADDRESS.replace('https://', '')} with the ID of the sign behind it. A sign
        keeps its ID for good, also when its map changes.
      </p>
      <label className="field">
        <span>Search signs</span>
        <input value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <Problem error={list.error} retry={list.reload} />
      {!list.data && !list.error && <p>{T.loading}</p>}
      {list.data && !list.data.results.length && <p className="quiet">No signs found.</p>}
      <ul className="names">
        {list.data?.results.map((s) => (
          <li key={s.uid}>
            <button aria-pressed={s.uid === p.sign} onClick={() => p.set(s.uid)}>
              {s.name} <small>{s.uid}</small>
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="field">
          <span>Add a new sign</span>
          <input
            maxLength={120}
            required
            placeholder="Such as Exit 1, street level"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <Problem error={error} />
        <div className="row">
          <button disabled={busy || !name.trim()}>Add and use it</button>
          {p.sign && (
            <button type="button" onClick={() => p.set(undefined)}>
              Use no sign
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
