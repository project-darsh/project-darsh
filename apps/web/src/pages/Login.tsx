import '@fontsource/noto-sans/latin-700.css';
import '@fontsource/noto-sans-devanagari/devanagari-700.css';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { render, type FrameLayer } from '@darsh/engine';
import { makeData, sampleScene } from '@darsh/engine/sample';
import type { ApiError } from '../api';
import { InstallButton } from '../install';
import { Field, Problem } from '../parts/ui';
import { useSession } from '../session';
import { COPYRIGHT, T } from '../text';

/** The picture beside the form is a real map, drawn by the same engine as every sign. */
function samplePicture(): string {
  const scene = sampleScene();
  const canvas = scene.canvases[0];
  const area = canvas.layers.find((l) => l.kind === 'frame') as FrameLayer;
  canvas.w = canvas.h = 300;
  Object.assign(area, { x: 0, y: 0, w: 300, h: 300, layers: area.layers.filter((l) => l.kind === 'base') });
  canvas.layers = [canvas.layers.find((l) => l.kind === 'sheet' && l.src === 'here')!, area];
  return render(scene, canvas.id, makeData()).replace('<svg ', '<svg preserveAspectRatio="xMidYMid slice" ');
}

export function Login({ brand }: { brand: ReactNode }) {
  const { user, signIn } = useSession();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const picture = useMemo(samplePicture, []);
  if (user) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await signIn(String(form.get('email')), String(form.get('password')));
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
    }
  };
  return (
    <div className="login">
      <div className="picture" aria-hidden="true" dangerouslySetInnerHTML={{ __html: picture }} />
      <main>
        {brand}
        <h1>{T.signIn}</h1>
        <form onSubmit={submit}>
          <Problem error={error} />
          <Field label={T.email} error={error?.fields.email}>
            <input name="email" type="email" autoComplete="username" required autoFocus />
          </Field>
          <Field label={T.password}>
            <input name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required />
          </Field>
          <div className="row">
            <button className="main" disabled={busy}>
              {T.signIn}
            </button>
            <button type="button" className="link" aria-pressed={visible} onClick={() => setVisible(!visible)}>
              {visible ? T.hide : T.show} password
            </button>
          </div>
        </form>
        <p className="quiet">{T.invited}</p>
        <InstallButton className="link" />
        <footer className="rights">{COPYRIGHT}</footer>
      </main>
    </div>
  );
}
