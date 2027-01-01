import { useState } from 'react';
import { AddFont, FontSelect } from '../library/Fonts';
import { SCRIPTS, type Script } from '../library/fonts';
import { PackGrid, UploadPack } from '../library/Packs';
import type { KnownItem } from '../library/parts';

/** The shared library inside the editor: drag an item onto the canvas, or click it, and add packs and fonts. */
export function ElementPanel(p: {
  /** Set when the next item becomes the symbol of a layer. */
  symbolFor?: string;
  place: (item: KnownItem) => void;
  fonts: Partial<Record<Script, string>>;
  setFont: (script: Script, family: string) => void;
  close: () => void;
}) {
  const [tab, setTab] = useState<'elements' | 'fonts'>('elements');
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  return (
    <section className="shelf-panel" aria-label="Library">
      <div className="head tight">
        {p.symbolFor ? (
          <h2 className="grow">Symbol for {p.symbolFor}</h2>
        ) : (
          <nav className="subtabs grow">
            <button aria-current={tab === 'elements'} onClick={() => setTab('elements')}>
              Elements
            </button>
            <button aria-current={tab === 'fonts'} onClick={() => setTab('fonts')}>
              Fonts
            </button>
          </nav>
        )}
        <button onClick={p.close}>Close</button>
      </div>
      {tab === 'elements' || p.symbolFor ? (
        <>
          {!p.symbolFor && <p className="quiet">Drag an item onto the canvas, or click it.</p>}
          <PackGrid pick={p.place} drag={!p.symbolFor} upload={() => setAdding(true)} reload={reload} />
        </>
      ) : (
        <>
          <p className="quiet">The fonts of the whole project. A text layer can have another one.</p>
          {(Object.keys(SCRIPTS) as Script[]).map((script) => (
            <label className="field" key={script}>
              <span>{SCRIPTS[script].name}</span>
              <FontSelect
                label={`${SCRIPTS[script].name} font for the project`}
                script={script}
                none="As in the style"
                value={p.fonts[script] ?? ''}
                set={(family) => p.setFont(script, family)}
              />
            </label>
          ))}
          <button onClick={() => setAdding(true)}>Add a font</button>
        </>
      )}
      {adding &&
        (tab === 'fonts' && !p.symbolFor ? (
          <AddFont close={() => setAdding(false)} done={() => setAdding(false)} />
        ) : (
          <UploadPack
            close={() => setAdding(false)}
            done={() => {
              setAdding(false);
              setReload(reload + 1);
            }}
          />
        ))}
    </section>
  );
}
