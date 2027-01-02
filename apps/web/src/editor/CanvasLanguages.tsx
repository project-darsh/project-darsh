import { useState } from 'react';
import { Link } from 'react-router';
import { CLASSIC } from '@darsh/engine';
import { languageName } from '../languages';
import { Dialog } from '../parts/Dialog';
import { LanguageList } from '../parts/LanguageList';
import type { CanvasStore, Doc } from './store';

/** The languages of this canvas: those of the project, unless it has its own. */
export function CanvasLanguages({ store, doc, canEdit }: { store: CanvasStore; doc: Doc; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const own = doc.scene.languages;
  const project = doc.projectLanguages ?? CLASSIC;
  const now = own ?? project;
  return (
    <div className="prop">
      <span>Languages</span>
      <span>
        <b>{now.list.map((c) => languageName(c.code)).join(', ')}</b>
        <small>{own ? 'Only on this canvas' : 'As in the project'}</small>
        <span className="row tight">
          {canEdit && (
            <button className="link" aria-label="Change languages of this canvas" onClick={() => setOpen(true)}>
              Change
            </button>
          )}
          {canEdit && own && (
            <button
              className="link"
              aria-label="Use the languages of the project"
              onClick={() => store.change('Languages of the project', (d) => void delete d.scene.languages)}
            >
              Reset
            </button>
          )}
          <Link to={`/projects/${store.state.canvas.project.uid}/languages`}>Translations</Link>
        </span>
      </span>
      {open && (
        <Dialog label="Languages of this canvas" close={() => setOpen(false)}>
          <h1>Languages of this canvas</h1>
          <p className="quiet">
            Changes here apply to this canvas only. Names in a language that you take out are kept, and come back with
            it.
          </p>
          <LanguageList
            value={now}
            set={(languages) => store.change('Languages of this canvas', (d) => void (d.scene.languages = languages))}
          />
          <div className="row">
            <button className="main" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
