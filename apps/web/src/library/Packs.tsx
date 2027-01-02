import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { api, useApi, type ApiError, type CheckedPack, type Item, type Pack } from '../api';
import { Dialog } from '../parts/Dialog';
import { Field, Pill, Problem } from '../parts/ui';
import { count, T } from '../text';
import { asItem, type KnownItem } from './parts';

/** The kind of thing that is dragged from the library onto a canvas. */
export const DRAG = 'application/x-darsh-item';

/** The server has cleaned every drawing, so it can be part of the page. */
export const ItemPicture = ({ item }: { item: Pick<Item, 'vb' | 'svg'> }) => (
  <svg className="item" viewBox={item.vb.join(' ')} aria-hidden="true" dangerouslySetInnerHTML={{ __html: item.svg }} />
);

/** The items of every pack, to search and pick from. */
export function PackGrid(p: { pick: (item: KnownItem) => void; drag?: boolean; upload?: () => void; reload?: number }) {
  const packs = useApi<Pack[]>('packs');
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (p.reload) void packs.reload();
  }, [p.reload]);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (packs.data ?? [])
    .map((pack) => ({
      pack,
      items: pack.items.filter((i) => words.every((w) => `${i.name} ${pack.name}`.toLowerCase().includes(w))),
    }))
    .filter((f) => f.items.length);
  return (
    <>
      <div className="row tight">
        <input
          type="search"
          className="grow"
          aria-label="Search all packs"
          placeholder="Search all packs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {p.upload && <button onClick={p.upload}>Upload</button>}
      </div>
      <Problem error={packs.error} retry={packs.reload} />
      {!packs.data && !packs.error && <p>{T.loading}</p>}
      {packs.data?.length === 0 && <p className="quiet">No packs yet. Upload icons, drawings or logos to start.</p>}
      {!!packs.data?.length && !found.length && <p className="quiet">Nothing has this name.</p>}
      <div className="packs">
        {found.map(({ pack, items }) => (
          <section key={pack.uid}>
            <h3>
              {pack.name} <small>{count(items.length, 'item')}</small>
              {!pack.licence && <Pill tone="red">Licence needed</Pill>}
            </h3>
            <div className="items">
              {items.map((i) => (
                <button
                  key={i.id}
                  title={i.name}
                  aria-label={i.name}
                  draggable={p.drag}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG, JSON.stringify(asItem(i, pack.name, pack.licence)));
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => p.pick(asItem(i, pack.name, pack.licence))}
                >
                  <ItemPicture item={i} />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export const LICENCES = ['Own work', 'CC0', 'CC BY 4.0', 'CC BY-SA 4.0', 'Apache License 2.0', 'MIT License', 'Permission on file']; // prettier-ignore

/** The fields that say whose work a pack is. */
export function PackDetails({ pack, error }: { pack?: Partial<Pack>; error?: ApiError | null }) {
  return (
    <>
      <Field label="Pack name" error={error?.fields.name}>
        <input name="name" required maxLength={80} defaultValue={pack?.name} />
      </Field>
      <div className="grid">
        <Field label="Owner" hint="Who made or owns the drawings." error={error?.fields.owner}>
          <input name="owner" required maxLength={120} defaultValue={pack?.owner} />
        </Field>
        <Field label="Licence" hint="Without one, the pack is for drafts only." error={error?.fields.licence}>
          <input name="licence" list="licences" maxLength={120} defaultValue={pack?.licence} />
        </Field>
      </div>
      <datalist id="licences">
        {LICENCES.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <Field label="Source" hint="A web address or a file name, to find it again." error={error?.fields.source}>
        <input name="source" maxLength={200} defaultValue={pack?.source} />
      </Field>
    </>
  );
}

/** Adds a pack, or new files to one that is there. The files are checked first, and the person sees what is kept. */
export function UploadPack(p: { pack?: Pack; files?: File[]; close: () => void; done: (pack: Pack) => void }) {
  const [files, setFiles] = useState<File[]>(p.files ?? []);
  const [checked, setChecked] = useState<CheckedPack | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const turn = useRef(0);
  const form = (extra: Record<string, FormDataEntryValue> = {}) => {
    const data = new FormData();
    files.forEach((f) => data.append('files', f));
    Object.entries(extra).forEach(([k, v]) => data.set(k, v));
    return data;
  };
  useEffect(() => {
    const mine = ++turn.current;
    setChecked(null);
    setError(null);
    if (!files.length) return;
    api<CheckedPack>('packs/check', 'POST', form()).then(
      (c) => mine === turn.current && setChecked(c),
      (e) => mine === turn.current && setError(e as ApiError),
    );
  }, [files]);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const details = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    try {
      p.done(
        p.pack
          ? await api<Pack>(`packs/${p.pack.uid}/versions`, 'POST', form())
          : await api<Pack>('packs', 'POST', form(details)),
      );
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
    }
  };
  const notes = checked?.items.filter((i) => i.notes.length) ?? [];
  return (
    <Dialog label={p.pack ? 'New version' : 'Upload to the library'} close={p.close}>
      <form onSubmit={submit}>
        <h1>{p.pack ? `New version of ${p.pack.name}` : 'Upload to the library'}</h1>
        {p.pack && (
          <p>
            A file with the name of an item takes its place, and other files are added. Canvases keep the old item until
            someone updates it there.
          </p>
        )}
        <Drop files={setFiles}>
          {files.length ? (
            <>
              <b>{files.length === 1 ? files[0].name : count(files.length, 'file')}</b>{' '}
              {checked
                ? `${count(checked.items.length, 'drawing')} to add`
                : !error && <span role="status">Checking…</span>}{' '}
              {checked && checked.items.length > 0 && !checked.refused.length && <Pill tone="green">Files safe</Pill>}
            </>
          ) : (
            <>
              <b>Drop SVG, PNG or a ZIP here</b>, or choose files
            </>
          )}
        </Drop>
        {checked && checked.refused.length > 0 && (
          <div className="note red">
            These files cannot be used:
            <ul>
              {checked.refused.map((r, i) => (
                <li key={i}>
                  <b>{r.file}</b>: {r.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {notes.length > 0 && (
          <div className="note amber">
            Good to know:
            <ul>
              {notes.map((i) => (
                <li key={i.name}>
                  <b>{i.name}</b>: {i.notes.join(' ')}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Problem error={error} />
        {error?.fields.files && <p className="bad">{error.fields.files}</p>}
        {!p.pack && <PackDetails error={error} />}
        <div className="row">
          <button className="main" disabled={busy || !checked?.items.length}>
            {p.pack ? 'Add new version' : 'Upload and use'}
          </button>
          <button type="button" onClick={p.close}>
            Cancel
          </button>
          {!p.pack && <span className="quiet">Everyone can see and use this pack.</span>}
        </div>
      </form>
    </Dialog>
  );
}

function Drop({ files, children }: { files: (files: File[]) => void; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={`drop ${over ? 'over' : ''}`}
      onDragOver={(e: DragEvent) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) files([...e.dataTransfer.files]);
      }}
    >
      <span>{children}</span>
      <input
        type="file"
        className="unseen"
        aria-label="Files"
        multiple
        accept=".svg,.png,.zip"
        onChange={(e) => e.target.files?.length && files([...e.target.files])}
      />
    </label>
  );
}

/** Picks one item in a window of its own, and adds packs on the way. */
export function ItemDialog(p: { title: string; close: () => void; pick: (item: KnownItem) => void }) {
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  return (
    <Dialog label={p.title} close={p.close}>
      <div className="head">
        <h1 className="grow">{p.title}</h1>
        <button onClick={p.close}>Close</button>
      </div>
      <PackGrid pick={p.pick} upload={() => setAdding(true)} reload={reload} />
      {adding && (
        <UploadPack
          close={() => setAdding(false)}
          done={() => {
            setAdding(false);
            setReload(reload + 1);
          }}
        />
      )}
    </Dialog>
  );
}
