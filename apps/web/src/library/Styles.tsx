import type { ReactNode } from 'react';
import { STARTER_STYLES } from '@darsh/engine';
import { useApi, type LibraryStyle } from '../api';
import { Dialog } from '../parts/Dialog';
import { Problem } from '../parts/ui';
import { T } from '../text';
import { asStyle, type KnownStyle } from './parts';
import { SampleMap } from './Sample';

export const STARTERS: KnownStyle[] = STARTER_STYLES.map((s) => ({ ...s, note: '', newest: 1 }));

/** The styles that a canvas can use: the two starters, then what people have shared. */
export function useStyles() {
  const list = useApi<LibraryStyle[]>('styles');
  const shared = (list.data ?? []).flatMap((s) =>
    s.shared && !s.retired ? [{ style: asStyle(s.shared), by: `By ${s.made_by}, version ${s.shared.number}` }] : [],
  );
  return { ...list, usable: [...STARTERS.map((style) => ({ style, by: 'Starter style' })), ...shared] };
}

export function StyleCard(p: { style: KnownStyle; note: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="style-picture">
        <SampleMap rules={p.style} id={p.style.id} />
      </div>
      <div className="pad">
        <b>{p.style.name}</b>
        <small>{p.note}</small>
        {p.style.note && <small>{p.style.note}</small>}
        {p.children}
      </div>
    </>
  );
}

export function StyleDialog(p: {
  title: string;
  value?: string;
  close: () => void;
  pick: (style: KnownStyle) => void;
}) {
  const styles = useStyles();
  return (
    <Dialog label={p.title} close={p.close} wide>
      <div className="pad">
        <div className="head">
          <h1 className="grow">{p.title}</h1>
          <button onClick={p.close}>Close</button>
        </div>
        <Problem error={styles.error} retry={styles.reload} />
        {styles.loading && !styles.data && <p>{T.loading}</p>}
        <ul className="cards">
          {styles.usable.map(({ style, by }) => (
            <li key={style.id} className={`card pick ${p.value === style.id ? 'on' : ''}`}>
              <button aria-label={style.name} aria-pressed={p.value === style.id} onClick={() => p.pick(style)}>
                <StyleCard style={style} note={by} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
