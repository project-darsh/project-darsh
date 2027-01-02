import type { Adjustment, DrawnLanguage, NameNote } from '@darsh/engine';
import { languageName } from '../languages';
import { find } from './layers';
import { shownName } from './WordFields';
import type { NewCanvas } from '@darsh/engine';

export const nameKey = (n: { layer: string; id: string }) => `${n.layer} ${n.id}`;
/** Whether the layer of a name, or a group or frame around it, is locked. */
export function lockedName(canvas: NewCanvas, layer: string): string | undefined {
  const spot = find(canvas.layers, layer);
  return [spot?.layer, spot?.parent, spot?.frame].find((l) => l?.locked)?.id;
}
/** How far a name lies from its usual spot. */
export const offset = (n: NameNote): [number, number] => {
  const tidy = (v: number) => Math.round(v * 100) / 100;
  return n.usual && n.boxes[0] ? [tidy(n.boxes[0][0] - n.usual[0]), tidy(n.boxes[0][1] - n.usual[1])] : [0, 0];
};

/** What can be done with the chosen name, and the names that are not where the software would put them. */
export function NamesPanel(p: {
  canvas: NewCanvas;
  names: NameNote[];
  languages: DrawnLanguage[];
  /** The fields to change a name in each language. */
  fields: (n: NameNote) => React.ReactNode;
  chosen?: NameNote;
  canEdit: boolean;
  choose: (n: NameNote) => void;
  set: (n: NameNote, label: string, changes: Partial<Adjustment>) => void;
  unlock: (layer: string) => void;
}) {
  const { chosen: n, canvas } = p;
  const own = n && canvas.adjust[n.layer]?.[n.id];
  const locked = n && lockedName(canvas, n.layer);
  const nameOf = (f: NameNote) => shownName(f.names, p.languages, f.id);
  const lacking = p.names.filter((f) => p.languages.some((l) => !f.names[l.code]));
  const list = (title: string, note: string, found: NameNote[]) =>
    found.length > 0 && (
      <>
        <h3>
          {title} <small>{found.length}</small>
        </h3>
        {note && <p className="quiet">{note}</p>}
        <ul className="names" aria-label={title}>
          {found.map((f) => (
            <li key={nameKey(f)}>
              <button
                aria-pressed={!!n && nameKey(n) === nameKey(f)}
                onClick={() => p.choose(f)}
                title={find(canvas.layers, f.layer)?.layer.name}
              >
                {nameOf(f)}
              </button>
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <>
      <h2>{n ? nameOf(n) : 'Names'}</h2>
      {!n && (
        <p className="quiet">
          Drag the name of a place to move it. Drag a street name to slide it along its street. The arrow keys move the
          chosen name in small steps.
        </p>
      )}
      {n && (
        <>
          <p className="quiet">{n.id}</p>
          {p.fields(n)}
          {locked ? (
            <p className="note amber">
              The layer “{find(canvas.layers, locked)!.layer.name}” is locked, so its names stay where they are.{' '}
              {p.canEdit && <button onClick={() => p.unlock(locked)}>Unlock it</button>}
            </p>
          ) : (
            p.canEdit && (
              <div className="row tight actions">
                {n.state === 'off' ? (
                  <button onClick={() => p.set(n, 'Show name', { label: undefined, hidden: undefined })}>
                    Show name
                  </button>
                ) : (
                  <button onClick={() => p.set(n, 'Hide name', { label: false })}>Hide name</button>
                )}
                {n.state === 'full' && n.kind === 'place' && (
                  <button onClick={() => p.set(n, 'Place name', { dx: 0, dy: 0 })}>Show it anyway</button>
                )}
                {n.state === 'full' && n.kind === 'street' && (
                  <button onClick={() => p.set(n, 'Place name', { along: 0.5 })}>Show it anyway</button>
                )}
                {n.kind === 'place' && n.state === 'shown' && (
                  <button
                    aria-pressed={!!own?.leader}
                    onClick={() => p.set(n, 'Leader line', { leader: own?.leader ? undefined : true })}
                  >
                    Leader line
                  </button>
                )}
                {n.hand && (
                  <button
                    onClick={
                      () =>
                      p.set(n, 'Back to automatic', {
                        dx: undefined, dy: undefined, along: undefined, leader: undefined, at: undefined,
                      }) // prettier-ignore
                    }
                  >
                    Back to automatic
                  </button>
                )}
              </div>
            )
          )}
          {n.moved && (
            <p className="note amber">
              This place has moved since its name was placed by hand. Check the name.{' '}
              {p.canEdit && !locked && (
                <button onClick={() => p.set(n, 'Name checked', { at: undefined })}>It is correct</button>
              )}
            </p>
          )}
          {!!n.fewer?.length && (
            <p className="note amber">
              This street is too short for {n.fewer.map(languageName).join(' and ')}, so the name leaves it out.
            </p>
          )}
          {n.state === 'full' && <p className="note amber">Other names or symbols are in its way.</p>}
          {n.state === 'short' && (
            <p className="note amber">The part of this street on the map is too short for its name.</p>
          )}
        </>
      )}
      {list(
        'Did not fit',
        'Less important names give way to more important ones.',
        p.names.filter((f) => f.state === 'full'),
      )}
      {list(
        'Street too short',
        '',
        p.names.filter((f) => f.state === 'short'),
      )}
      {list('Missing in a language', 'A missing name is left out, and the other languages show.', lacking)}
      {list(
        'Hidden by hand',
        '',
        p.names.filter((f) => f.state === 'off'),
      )}
      {list(
        'Placed by hand',
        '',
        p.names.filter((f) => f.hand && f.state === 'shown'),
      )}
    </>
  );
}
