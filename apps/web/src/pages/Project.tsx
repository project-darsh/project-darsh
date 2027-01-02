import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { NewCanvas } from '@darsh/engine';
import { api, useApi, type ApiError, type CanvasCard, type ProjectDetail } from '../api';
import { NewCanvasDialog } from '../editor/NewCanvasDialog';
import { Picture } from '../editor/Picture';
import { FontSelect } from '../library/Fonts';
import { SCRIPTS, type Script } from '../library/fonts';
import { keepStyle, useKnownParts } from '../library/parts';
import { StyleDialog } from '../library/Styles';
import { Dialog } from '../parts/Dialog';
import { Field, Problem } from '../parts/ui';
import { useUser } from '../session';
import { COLOURS, count, moment, T } from '../text';

export function ProjectPage() {
  const { uid } = useParams();
  const go = useNavigate();
  const user = useUser();
  const project = useApi<ProjectDetail>(`projects/${encodeURIComponent(uid!)}`);
  const [open, setOpen] = useState<'canvas' | 'settings' | CanvasCard | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const p = project.data;
  if (!p) return project.error ? <Problem error={project.error} retry={project.reload} /> : <p>{T.loading}</p>;

  const attempt = async (run: () => Promise<unknown>) => {
    setError(null);
    await run().catch(setError);
    await project.reload();
  };
  const copy = (c: CanvasCard) =>
    attempt(() => api(`projects/${p.uid}/canvases`, 'POST', { name: `${c.name}, copy`.slice(0, 120), scene: c.scene }));
  return (
    <>
      <div className="head">
        <h1>{p.name}</h1>
        <span className="quiet grow">
          {p.uid} · {count(p.canvases.length, 'canvas', 'canvases')}
        </span>
        {user.can_edit && (
          <>
            <button onClick={() => setOpen('settings')}>Name, style and fonts</button>
            <button className="main" onClick={() => setOpen('canvas')}>
              New canvas
            </button>
          </>
        )}
      </div>
      <Problem error={error ?? project.error} />
      {!p.canvases.length && (
        <p className="card pad">No canvases yet. A canvas is one finished sheet, usually one face of a sign.</p>
      )}
      <ul className="cards">
        {p.canvases.map((c) => {
          const scene = c.scene as unknown as NewCanvas;
          return (
            <li key={c.uid} className="card">
              <Link to={`/canvas/${c.uid}`} aria-label={`Open ${c.name}`}>
                <Picture city={p.city} name={c.name} scene={scene} look={p} />
              </Link>
              <div className="pad">
                <Link to={`/canvas/${c.uid}`}>{c.name}</Link>
                <small>
                  {scene.w} × {scene.h} mm · {c.uid}
                </small>
                <small>
                  {c.saved_by}, {moment(c.saved_at!)}
                </small>
                {user.can_edit && (
                  <div className="row tight">
                    <button className="link" onClick={() => void copy(c)}>
                      Copy<span className="unseen"> {c.name}</span>
                    </button>
                    <button className="link" onClick={() => setOpen(c)}>
                      Remove<span className="unseen"> {c.name}</span>
                    </button>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {open === 'canvas' && (
        <NewCanvasDialog project={p} close={() => setOpen(null)} made={(made) => go(`/canvas/${made}`)} />
      )}
      {open === 'settings' && (
        <Settings
          project={p}
          close={() => setOpen(null)}
          save={(body) => attempt(() => api(`projects/${p.uid}`, 'PATCH', body))}
        />
      )}
      {open && typeof open === 'object' && (
        <Dialog label="Remove canvas" close={() => setOpen(null)}>
          <h1>Remove “{open.name}”?</h1>
          <p>It leaves this project. An admin can bring it back.</p>
          <div className="row">
            <button
              className="main"
              onClick={() => {
                setOpen(null);
                void attempt(() => api(`canvases/${open.uid}`, 'DELETE'));
              }}
            >
              Remove canvas
            </button>
            <button onClick={() => setOpen(null)}>Keep it</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Settings(p: { project: ProjectDetail; close: () => void; save: (body: object) => Promise<void> }) {
  const [name, setName] = useState(p.project.name);
  const colors = Object.entries(p.project.colors);
  const [choosing, setChoosing] = useState(false);
  const { styles } = useKnownParts();
  const style = p.project.style;
  const fonts = p.project.fonts as Partial<Record<Script, string>>;
  return (
    <Dialog label="Name, style and fonts" close={p.close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim() !== p.project.name) await p.save({ name: name.trim() });
          p.close();
        }}
      >
        <h1>Name, style and fonts</h1>
        <Field label="Project name">
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="row">
          <span className="grow">
            <b>Style of new canvases: </b>
            {style ? (styles.find((s) => s.id === style.id)?.name ?? style.id) : 'Light'}
          </span>
          <button type="button" aria-label="Choose the style of new canvases" onClick={() => setChoosing(true)}>
            Choose
          </button>
        </div>
        <div className="grid">
          {(Object.keys(SCRIPTS) as Script[]).map((script) => (
            <div className="field" key={script}>
              <span>{SCRIPTS[script].name} font</span>
              <FontSelect
                label={`${SCRIPTS[script].name} font`}
                script={script}
                none="As in the style"
                value={fonts[script] ?? ''}
                set={(family) => void p.save({ fonts: { [script]: family || null } })}
              />
            </div>
          ))}
        </div>
        <p>
          {colors.length
            ? 'These colours apply to every canvas in this project.'
            : 'Every canvas uses the colours of its style. To set one for the whole project, open a canvas, change a colour and choose “Whole project”.'}
        </p>
        <ul className="plain">
          {colors.map(([key, value]) => (
            <li key={key} className="row">
              <i className="swatch" style={{ background: value }} />
              <span className="grow">{COLOURS[key] ?? key}</span>
              <button type="button" className="link" onClick={() => void p.save({ colors: { [key]: null } })}>
                Back to the style
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <button className="main">Done</button>
        </div>
      </form>
      {choosing && (
        <StyleDialog
          title="Style of new canvases"
          value={style?.id ?? 'light'}
          close={() => setChoosing(false)}
          pick={(chosen) => {
            keepStyle(chosen);
            setChoosing(false);
            void p.save({ style: { id: chosen.id, ver: chosen.ver } });
          }}
        />
      )}
    </Dialog>
  );
}
