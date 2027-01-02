import { useEffect, useState } from 'react';
import type { Problem as Check } from '@darsh/engine';
import script from '../../../../packages/print/make-layers.jsx?url&no-inline';
import { api, ApiError, useApi, type Proof } from '../api';
import { Dialog } from '../parts/Dialog';
import { Problem } from '../parts/ui';
import { moment, T } from '../text';
import type { CanvasStore } from './store';

const working = (p?: Proof) => p?.status === 'waiting' || p?.status === 'making';

/** Makes the print files on the server, and lists those of earlier versions. */
export function ProofDialog(p: {
  store: CanvasStore;
  uid: string;
  canEdit: boolean;
  problems: Check[];
  showChecks: () => void;
  close: () => void;
}) {
  const path = `canvases/${p.uid}/proofs`;
  const list = useApi<Proof[]>(path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const waiting = !!list.data?.some(working);
  const stops = p.problems.filter((x) => x.level === 'stop').length;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void list.reload(), 1500);
    return () => clearInterval(timer);
  }, [waiting, list.reload]);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      // The files show what the server has, so everything has to be there first.
      await p.store.save();
      if (p.store.unsaved) throw new ApiError('Your last changes are not saved yet, so no files were made.');
      await api<Proof>(path, 'POST');
      await list.reload();
    } catch (e) {
      setError(e as ApiError);
    }
    setBusy(false);
  };
  return (
    <Dialog label="Proof" close={p.close}>
      <div className="head">
        <h1 className="grow">Proof</h1>
        <button onClick={p.close}>Close</button>
      </div>
      <p>
        Makes a PDF for the printer, at true size with bleed and in CMYK colours, and an SVG to open in Illustrator.
        Both say “Draft” along the top edge until the map is approved.
      </p>
      {stops > 0 && (
        <p className="note amber">
          {stops} {stops === 1 ? 'point has' : 'points have'} to be solved before this map can be published. You can
          make a proof already. <button onClick={p.showChecks}>Show the checks</button>
        </p>
      )}
      {p.canEdit && (
        <button className="main" disabled={busy || waiting} onClick={() => void make()}>
          Make print files
        </button>
      )}
      <Problem error={error ?? list.error} retry={error ? undefined : list.reload} />
      {!list.data && !list.error && <p>{T.loading}</p>}
      {list.data?.length === 0 && <p className="quiet">No print files yet.</p>}
      <ol className="versions proofs" aria-label="Print files">
        {list.data?.map((x, i) => (
          <li key={x.id}>
            <span className="grow">
              <b>Version {x.number}</b>
              <small>
                {x.made_by}, {moment(x.made_at)}
              </small>
              {working(x) && <span role="status">{x.step || 'Waiting for its turn'}…</span>}
              {x.status === 'failed' && <span className="note red">{x.message}</span>}
              {x.status === 'ready' && i === 0 && <Report proof={x} />}
            </span>
            {x.status === 'ready' && (
              <span className="row tight">
                <a className="button" href={`/api/${path}/${x.id}/pdf`} download>
                  PDF
                </a>
                <a className="button" href={`/api/${path}/${x.id}/svg`} download>
                  SVG
                </a>
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="quiet">
        In Illustrator, open the SVG and run{' '}
        <a href={script} download="make-layers.jsx">
          this script
        </a>{' '}
        once, with File, Scripts, Other Script. It turns the groups into real layers with the same names. Changes made
        there do not come back to Darsh.
      </p>
    </Dialog>
  );
}

function Report({ proof }: { proof: Proof }) {
  const notes = [...proof.checks.map((c) => c.text), ...proof.warnings];
  return (
    <>
      <span>The size, print colours, fonts and layers in the file are correct.</span>
      {notes.length > 0 && (
        <details>
          <summary>
            {notes.length} {notes.length === 1 ? 'note' : 'notes'} about this version
          </summary>
          <ul>
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
