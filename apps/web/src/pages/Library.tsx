import { useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { api, useApi, type ApiError, type LibraryStyle, type Pack } from '../api';
import { AddFont, FontCard } from '../library/Fonts';
import { loadFonts, useFonts } from '../library/fonts';
import { ItemPicture, PackDetails, UploadPack } from '../library/Packs';
import { asStyle } from '../library/parts';
import { STARTERS, StyleCard } from '../library/Styles';
import { Dialog } from '../parts/Dialog';
import { Pill, Problem } from '../parts/ui';
import { useUser } from '../session';
import { count, T } from '../text';

const TABS = { packs: 'Element packs', fonts: 'Fonts', styles: 'Styles' };

export function LibraryPage() {
  const { tab = 'styles' } = useParams();
  const user = useUser();
  const go = useNavigate();
  const [adding, setAdding] = useState(false);
  const label = { packs: 'Upload pack', fonts: 'Add font', styles: 'New style' }[tab];
  return (
    <>
      <div className="head">
        <h1>{T.library}</h1>
        <nav className="subtabs grow" aria-label="Library">
          {Object.entries(TABS).map(([key, name]) => (
            <NavLink key={key} to={`/library/${key}`}>
              {name}
            </NavLink>
          ))}
        </nav>
        {user.can_edit && label && (
          <button
            className="main"
            onClick={() => (tab === 'styles' ? void go('/library/styles/new') : setAdding(true))}
          >
            {label}
          </button>
        )}
      </div>
      {tab === 'packs' && <Packs adding={adding} close={() => setAdding(false)} />}
      {tab === 'fonts' && <Fonts adding={adding} close={() => setAdding(false)} />}
      {tab === 'styles' && <Styles />}
      {!(tab in TABS) && <p>{T.noPage}</p>}
    </>
  );
}

/** Admins can look at what was retired, and bring it back. */
function ShowRetired({ on, set }: { on: boolean; set: (on: boolean) => void }) {
  return useUser().role === 'admin' ? (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      Show what was retired
    </label>
  ) : null;
}

function Retire(p: { path: string; name: string; retired: boolean; done: () => void; failed: (e: ApiError) => void }) {
  if (useUser().role !== 'admin') return null;
  return (
    <button
      className="link"
      title="Retired things are no longer offered, and stay on the canvases that use them."
      onClick={() => void api(`${p.path}/retire`, 'POST', { retired: !p.retired }).then(p.done, p.failed)}
    >
      {p.retired ? 'Bring back' : 'Retire'}
      <span className="unseen"> {p.name}</span>
    </button>
  );
}

function Styles() {
  const user = useUser();
  const [retired, setRetired] = useState(false);
  const styles = useApi<LibraryStyle[]>(`styles${retired ? '?retired=1' : ''}`);
  const [error, setError] = useState<ApiError | null>(null);
  return (
    <>
      <Problem error={error ?? styles.error} retry={styles.reload} />
      <ul className="cards">
        {STARTERS.map((style) => (
          <li key={style.id} className="card">
            <StyleCard style={style} note="Starter style">
              {user.can_edit && <Link to={`/library/styles/new?from=${style.id}`}>Make a copy</Link>}
            </StyleCard>
          </li>
        ))}
        {styles.data?.map((s) => {
          const version = s.draft ?? s.shared!;
          return (
            <li key={s.uid} className="card">
              <StyleCard
                style={asStyle(version)}
                note={`By ${s.made_by}${s.shared ? `, version ${s.shared.number}` : ''} · ${count(s.uses, 'canvas', 'canvases')}`}
              >
                <div className="row tight">
                  {s.draft && <Pill tone="amber">{s.shared ? 'Changes not shared' : 'Draft, only for you'}</Pill>}
                  {s.retired && <Pill tone="grey">Retired</Pill>}
                </div>
                <div className="row tight">
                  {s.may_change && !s.retired && <Link to={`/library/styles/${s.uid}`}>Change</Link>}
                  {user.can_edit && <Link to={`/library/styles/new?from=${s.uid}`}>Make a copy</Link>}
                  {s.shared && (
                    <Retire
                      path={`styles/${s.uid}`}
                      name={version.name}
                      retired={s.retired}
                      done={styles.reload}
                      failed={setError}
                    />
                  )}
                </div>
              </StyleCard>
            </li>
          );
        })}
      </ul>
      <ShowRetired on={retired} set={setRetired} />
    </>
  );
}

function Packs(p: { adding: boolean; close: () => void }) {
  const [retired, setRetired] = useState(false);
  const packs = useApi<Pack[]>(`packs${retired ? '?retired=1' : ''}`);
  const [chosen, setChosen] = useState('');
  const [item, setItem] = useState('');
  const [open, setOpen] = useState<'version' | 'details' | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const pack = packs.data?.find((x) => x.uid === chosen) ?? packs.data?.[0];
  const shown = pack?.items.find((i) => i.id === item) ?? pack?.items[0];
  const done = (made?: Pack) => {
    setOpen(null);
    setError(null);
    p.close();
    if (made) setChosen(made.uid);
    void packs.reload();
  };
  return (
    <>
      <Problem error={error ?? packs.error} retry={packs.reload} />
      {!packs.data && !packs.error && <p>{T.loading}</p>}
      {packs.data?.length === 0 && (
        <p className="card pad">
          No packs yet. A pack holds icons, drawings or logos as SVG or PNG, and everyone can use it.
        </p>
      )}
      {pack && shown && (
        <div className="shelf">
          <ul className="plain">
            {packs.data!.map((x) => (
              <li key={x.uid}>
                <button className="card pad" aria-pressed={x === pack} onClick={() => setChosen(x.uid)}>
                  <span className="grow">
                    <b>{x.name}</b>
                    <small>
                      {count(x.items.length, 'item')} · {x.licence || 'Licence not stated'}
                    </small>
                  </span>
                  {x.retired ? (
                    <Pill tone="grey">Retired</Pill>
                  ) : !x.licence ? (
                    <Pill tone="red">Licence needed</Pill>
                  ) : (
                    x.uses > 0 && <Pill tone="green">In use</Pill>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <section className="card pad" aria-label={pack.name}>
            <div className="head">
              <h2>{pack.name}</h2>
              <span className="quiet grow">
                Version {pack.version}, on {count(pack.uses, 'canvas', 'canvases')}
              </span>
              {pack.may_change && (
                <>
                  <button onClick={() => setOpen('details')}>Name and licence</button>
                  <button onClick={() => setOpen('version')}>Upload new version</button>
                </>
              )}
            </div>
            <p className="quiet">
              {pack.owner}
              {pack.source && `, from ${pack.source}`}. Added by {pack.added_by}.{' '}
              <Retire
                path={`packs/${pack.uid}`}
                name={pack.name}
                retired={pack.retired}
                done={done}
                failed={setError}
              />
            </p>
            <div className="items named">
              {pack.items.map((i) => (
                <button key={i.id} aria-pressed={i === shown} onClick={() => setItem(i.id)}>
                  <ItemPicture item={i} />
                  {i.name}
                </button>
              ))}
            </div>
          </section>
          <aside className="card pad">
            <h2>{shown.name}</h2>
            <div className="item-large">
              <ItemPicture item={shown} />
            </div>
            <dl>
              <div>
                <dt>Type</dt>
                <dd>{shown.png ? `PNG, ${shown.vb[2]} × ${shown.vb[3]} dots` : 'SVG'}</dd>
              </div>
              <div>
                <dt>Colour</dt>
                <dd>{shown.one_colour ? 'Follows the layer' : 'Keeps its own'}</dd>
              </div>
              {shown.png && (
                <div>
                  <dt>Sharp up to</dt>
                  <dd>{sharp(shown.vb)} mm</dd>
                </div>
              )}
            </dl>
            {pack.may_change && pack.items.length > 1 && (
              <button
                className="link"
                title="Canvases that use it keep it."
                onClick={() =>
                  void api<Pack>(`packs/${pack.uid}/remove-items`, 'POST', { remove: [shown.id] }).then(done, setError)
                }
              >
                Take out of the pack
              </button>
            )}
          </aside>
        </div>
      )}
      <ShowRetired on={retired} set={setRetired} />
      {p.adding && <UploadPack close={p.close} done={done} />}
      {open === 'version' && pack && <UploadPack pack={pack} close={() => setOpen(null)} done={done} />}
      {open === 'details' && pack && <Details pack={pack} close={() => setOpen(null)} done={done} />}
    </>
  );
}
/** A print needs 300 dots to the inch. */
export const sharp = (vb: number[]) => Math.floor((Math.max(vb[2], vb[3]) / 300) * 25.4);

function Details({ pack, close, done }: { pack: Pack; close: () => void; done: (pack: Pack) => void }) {
  const [error, setError] = useState<ApiError | null>(null);
  return (
    <Dialog label="Name and licence" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(e.currentTarget));
          void api<Pack>(`packs/${pack.uid}`, 'PATCH', body).then(done, setError);
        }}
      >
        <h1>Name and licence</h1>
        <Problem error={error} />
        <PackDetails pack={pack} error={error} />
        <div className="row">
          <button className="main">Save</button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Fonts(p: { adding: boolean; close: () => void }) {
  const [retired, setRetired] = useState(false);
  const { fonts, error } = useFonts();
  const [problem, setProblem] = useState<ApiError | null>(null);
  return (
    <>
      <Problem error={problem ?? error} retry={loadFonts} />
      <section className="card fonts">
        {fonts
          .filter((f) => retired || !f.retired)
          .map((f) => (
            <FontCard key={f.family} font={f}>
              {f.uid && (
                <Retire
                  path={`fonts/${f.uid}`}
                  name={f.family}
                  retired={f.retired}
                  done={loadFonts}
                  failed={setProblem}
                />
              )}
            </FontCard>
          ))}
      </section>
      <ShowRetired on={retired} set={setRetired} />
      {p.adding && <AddFont close={p.close} done={p.close} />}
    </>
  );
}
