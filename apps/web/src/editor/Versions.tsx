import { useState } from 'react';
import type { NewCanvas } from '@darsh/engine';
import { api, useApi, type ApiError, type CanvasVersion, type VersionScene } from '../api';
import { Dialog } from '../parts/Dialog';
import { Problem } from '../parts/ui';
import { moment, T } from '../text';
import type { CanvasStore } from './store';

export function Versions({ store, uid, close }: { store: CanvasStore; uid: string; close: () => void }) {
  const list = useApi<CanvasVersion[]>(`canvases/${uid}/versions`);
  const [error, setError] = useState<ApiError | null>(null);
  const bringBack = async (v: CanvasVersion) => {
    try {
      const old = await api<VersionScene>(`canvases/${uid}/versions/${v.number}`);
      store.restore(`Go back to version ${v.number}`, old.name, old.scene as unknown as NewCanvas);
      close();
    } catch (e) {
      setError(e as ApiError);
    }
  };
  return (
    <Dialog label="Versions" close={close}>
      <div className="head">
        <h1 className="grow">Versions</h1>
        <button onClick={close}>Close</button>
      </div>
      <p className="quiet">
        Each stretch of work by one person is kept. Going back adds a new version, so nothing is lost.
      </p>
      <Problem error={error ?? list.error} retry={list.reload} />
      {!list.data && !list.error && <p>{T.loading}</p>}
      <ol className="versions">
        {list.data?.map((v, i) => (
          <li key={v.number}>
            <span className="grow">
              <b>Version {v.number}</b>
              <small>
                {v.saved_by}, {moment(v.saved_at)}
              </small>
            </span>
            {i === 0 ? (
              <span className="quiet">Now</span>
            ) : (
              store.canEdit && <button onClick={() => void bringBack(v)}>Go back to this</button>
            )}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
