import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  checkCanvas,
  CLASSIC,
  COPYRIGHT,
  firstFrame,
  FONTS,
  hereOf,
  languageOf,
  languagesOf,
  LOCATION_TYPES,
  mapLayers,
  unproject,
  type Adjustment,
  type Drawing,
  type FrameLayer,
  type Layer,
  type MapData,
  type NameNote,
  type NewCanvas,
  type ProjectLook,
  type Problem as Check,
} from '@darsh/engine';
import { api, useApi, type ApiError, type CanvasDetail, type LocationType, type Person } from '../api';
import { AddMenu } from '../editor/AddMenu';
import { Checks } from '../editor/Checks';
import { Icon, LayerPanel } from '../editor/LayerPanel';
import * as edit from '../editor/layers';
import { useMapData } from '../editor/mapdata';
import { lockedName, nameKey, NamesPanel, offset } from '../editor/NamesPanel';
import { NewCanvasDialog } from '../editor/NewCanvasDialog';
import { ProofDialog } from '../editor/ProofDialog';
import { Properties } from '../editor/Properties';
import { SeeAsFilters, VIEWS, type SeenAs } from '../editor/SeeAs';
import { builtInFonts, drawCanvas, fontsReady, sceneOf } from '../editor/scene';
import { countPlaces, fitView, Stage, TRUE_SIZE, zoomAt, type Tool, type View } from '../editor/Stage';
import { CanvasStore, useStore, type Doc, type State } from '../editor/store';
import { WordFields } from '../editor/WordFields';
import { recordId } from '../editor/words';
import { Versions } from '../editor/Versions';
import { ElementPanel } from '../editor/ElementPanel';
import { useFonts } from '../library/fonts';
import { DRAG } from '../library/Packs';
import { keepItem, useParts, type KnownItem } from '../library/parts';
import { sharp } from './Library';
import { Problem } from '../parts/ui';
import { useUser } from '../session';
import { T } from '../text';

const TOOLS: { tool: Tool; key: string; name: string; icon: Parameters<typeof Icon>[0]['name']; changes: boolean }[] = [
  { tool: 'select', key: 'v', name: 'Select', icon: 'select', changes: false },
  { tool: 'pan', key: 'h', name: 'Pan', icon: 'pan', changes: false },
  { tool: 'frame', key: '1', name: 'Map frame', icon: 'frame', changes: true },
  { tool: 'ground', key: 'm', name: 'Move map', icon: 'ground', changes: true },
  { tool: 'names', key: '3', name: 'Names', icon: 'names', changes: false },
  { tool: 'text', key: 't', name: 'Text', icon: 'text', changes: true },
];
const STATUS = {
  saved: 'Saved',
  unsaved: 'Saving…',
  saving: 'Saving…',
  offline: 'Not saved',
  refused: 'Not saved',
};
const NOTHING: MapData = {
  credit: '', versionLine: '', streets: [], buildings: [], parks: [], waterLines: [], waterAreas: [], metroLines: [], places: [],
}; // prettier-ignore

export function EditorPage() {
  const { uid } = useParams();
  return <Opened key={uid} uid={uid!} />;
}

function Opened({ uid }: { uid: string }) {
  const user = useUser();
  const [canvas, setCanvas] = useState<CanvasDetail>();
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let gone = false;
    setError(null);
    // The names are drawn in these fonts, so the canvas waits for them.
    api<CanvasDetail>(`canvases/${encodeURIComponent(uid)}`)
      .then(async (c) => {
        const own = (c.scene as unknown as NewCanvas).languages;
        const { list } = own ?? c.project.languages ?? CLASSIC;
        await fontsReady([FONTS.latin, ...builtInFonts(list.map((l) => languageOf(l.code)))]);
        return c;
      })
      .then(
        (c) => !gone && setCanvas(c),
        (e) => !gone && setError(e as ApiError),
      );
    return () => {
      gone = true;
    };
  }, [uid, attempt]);
  if (error)
    return (
      <main className="pad">
        <Problem error={error} retry={() => setAttempt(attempt + 1)} />
        <Link to="/projects">{T.projects}</Link>
      </main>
    );
  return canvas ? <WithStore canvas={canvas} user={user} /> : <p className="wait">{T.loading}</p>;
}

const lookOf = (doc: Doc): ProjectLook => ({
  colors: doc.projectColors,
  languages: doc.projectLanguages,
  words: doc.projectWords,
});

function WithStore({ canvas, user }: { canvas: CanvasDetail; user: Person }) {
  const [store, setStore] = useState<CanvasStore | null>(null);
  useEffect(() => {
    const made = new CanvasStore(canvas, { id: user.id, can_edit: user.can_edit });
    setStore(made);
    void made.open();
    return () => made.close();
  }, [canvas, user.id, user.can_edit]);
  return store && <Editor store={store} />;
}

function Editor({ store }: { store: CanvasStore }) {
  const state = useStore(store);
  const { doc, selection, mode, canvas } = state;
  const go = useNavigate();
  const canEdit = mode.kind === 'edit';
  const [tool, setTool] = useState<Tool>('select');
  const [view, setView] = useState<View | null>(null);
  const [nameChosen, setNameChosen] = useState('');
  const [seenAs, setSeenAs] = useState<SeenAs>('normal');
  const [pointer, setPointer] = useState<{ metres: number } | null>(null);
  const [open, setOpen] = useState<'add' | 'versions' | 'new' | 'elements' | 'symbol' | 'checks' | 'proof' | null>(
    null,
  );
  const area = useRef<HTMLDivElement>(null);
  const types = useApi<LocationType[]>('location-types');
  const map = useMapData(canvas.project.city, doc.scene);
  const data = map.data ?? NOTHING;

  useFonts();
  const library = useParts([doc.scene], [], true);
  const scene = useMemo(() => sceneOf(doc.name, doc.scene, lookOf(doc), library.parts), [doc, library.parts]);
  // The name is not part of the drawing, and a style must not show in the colours of another one while it loads.
  const last = useRef<Drawing>({ svg: '', names: [], words: [], tight: [] });
  const { svg, names, words, tight } = useMemo(
    () => (library.ready || library.error ? (last.current = drawCanvas(scene, data, true)) : last.current),
    [
      doc.scene,
      doc.projectColors,
      doc.projectLanguages,
      doc.projectWords,
      library.parts,
      library.ready,
      library.error,
      data,
    ],
  );
  const problems = useMemo(
    () => (map.data && library.ready ? checkCanvas(scene, scene.canvases[0], map.data, { names, words, tight }) : []),
    [scene, map.data, library.ready, names, words],
  );
  const chosenName = names.find((n) => nameKey(n) === nameChosen);
  const counts = useMemo(() => {
    const found: Record<string, Map<string, number>> = {};
    const visit = (layers: Layer[], inside?: Map<string, number>) => {
      for (const l of layers) {
        if (l.kind === 'frame') visit(l.layers, (found[l.id] = countPlaces(l, data.places)));
        else if (l.kind === 'group') visit(l.layers, inside);
        else if (inside) found[l.id] = inside;
      }
    };
    visit(doc.scene.layers);
    return found;
  }, [doc.scene, data]);
  const target = edit.targetFrame(doc.scene, selection);

  const fit = useCallback(() => {
    const r = area.current?.getBoundingClientRect();
    if (r) setView(fitView(store.state.doc.scene, r.width, r.height));
  }, [store]);
  useEffect(fit, [fit]);
  const zoom = (by: number) => {
    const r = area.current!.getBoundingClientRect();
    setView((v) => v && zoomAt(v, by, r.width / 2, r.height / 2));
  };

  const change = (label: string, run: (scene: NewCanvas, doc: Doc) => void, key?: string) =>
    store.change(label, (d) => run(d.scene, d), key);
  const add = (layer: Layer, inFrame: boolean) => {
    change(`Add ${layer.name}`, (s) =>
      edit.add(s, layer, selection, inFrame ? edit.targetFrame(s, selection) : undefined),
    );
    store.select([layer.id]);
  };
  const setName = (n: NameNote, label: string, changes: Partial<Adjustment>, key?: string) => {
    if (lockedName(doc.scene, n.layer)) return;
    change(label, (s) => edit.adjust(s, n.layer, n.id, changes), key);
  };
  const moveName = (n: NameNote, { dx, dy, along }: Partial<Adjustment>, key?: string) => {
    const tidy = (v: number, by = 100) => Math.round(v * by) / by;
    if (along !== undefined) return setName(n, 'Move name', { along: tidy(along, 10000) }, key);
    const place = data.places.find((q) => q.id === n.id);
    // The position is kept too, to notice later that the place itself has moved.
    const at: [number, number] | undefined = place && [place.x, place.y];
    setName(n, 'Move name', { dx: tidy(dx ?? 0), dy: tidy(dy ?? 0), at }, key);
  };
  const jump = ([x, y]: [number, number]) => {
    const r = area.current!.getBoundingClientRect();
    setView((v) => v && { ...v, x: r.width / 2 - x * v.zoom, y: r.height / 2 - y * v.zoom });
  };
  const chooseName = (n: NameNote) => {
    setTool('names');
    setNameChosen(nameKey(n));
    jump(n.at);
  };
  const showProblem = (x: Check) => {
    if (x.names || x.name) {
      setTool('names');
      const n = names.find((q) => q.layer === x.layer && q.id === x.name);
      if (n) chooseName(n);
      return;
    }
    setTool('select');
    if (x.layer) store.select([x.layer]);
    if (x.at) jump(x.at);
  };
  /** Puts a library item on the sheet, or on the ground when a map frame is being worked on. */
  const placeItem = (item: KnownItem, at?: [number, number]) => {
    const r = area.current!.getBoundingClientRect();
    const middle = view && [(r.width / 2 - view.x) / view.zoom, (r.height / 2 - view.y) / view.zoom];
    const [x, y] = at ?? middle ?? [doc.scene.w / 2, doc.scene.h / 2];
    const spot = selection.length ? edit.find(doc.scene.layers, selection[0]) : undefined;
    const frame = spot?.layer.kind === 'frame' ? spot.layer : spot?.frame;
    const inside = frame && x > frame.x && x < frame.x + frame.w && y > frame.y && y < frame.y + frame.h;
    const position = inside ? unproject(frame)(x, y) : [x, y];
    const size = Math.max(5, Math.min(doc.scene.w, doc.scene.h) / 12);
    keepItem(item);
    const layer: Layer = {
      id: edit.newId('element'),
      name: item.name,
      kind: 'element',
      locked: false,
      hidden: false,
      items: [
        {
          item: item.id,
          x: Math.round(position[0] * 100) / 100,
          y: Math.round(position[1] * 100) / 100,
          size: Math.round(item.png ? Math.min(size, Math.max(1, sharp(item.vb))) : size),
        },
      ],
    };
    change(`Add ${item.name}`, (s) =>
      edit.add(s, layer, selection, inside ? (edit.find(s.layers, frame.id)!.layer as FrameLayer) : undefined),
    );
    store.select([layer.id]);
    setTool('select');
  };
  const pick = (item: KnownItem) => {
    if (open !== 'symbol') return placeItem(item);
    keepItem(item);
    const id = selection[0];
    // The place that a template keeps for a symbol.
    if (layer?.kind === 'shape') {
      const at = { x: layer.x + layer.w / 2, y: layer.y + layer.h / 2, size: Math.min(layer.w, layer.h) };
      change('Choose symbol', (s) => {
        const spot = edit.find(s.layers, id)!;
        spot.list[spot.index] = { id, name: item.name, kind: 'element', locked: false, hidden: false, items: [{ item: item.id, ...at }] }; // prettier-ignore
      });
      return setOpen(null);
    }
    change('Change symbol', (s) => void Object.assign(edit.find(s.layers, id)!.layer, { symbol: item.id }));
    setOpen(null);
  };
  const actions = {
    remove: () => {
      change('Delete layer', (s) => edit.remove(s, selection));
      store.select(selection.filter((id) => edit.find(store.state.doc.scene.layers, id)));
    },
    duplicate: () => {
      let made: string[] = [];
      change('Duplicate layer', (s) => (made = edit.duplicate(s, selection)));
      if (made.length) store.select(made);
    },
    group: () => {
      let made: string | undefined;
      change('Group layers', (s) => (made = edit.group(s, selection)));
      if (made) store.select([made]);
    },
    ungroup: () => {
      let made: string[] = [];
      change('Ungroup', (s) => (made = edit.ungroup(s, selection[0])));
      if (made.length) store.select(made);
    },
    up: () => change('Move layer up', (s) => edit.step(s, selection, -1)),
    down: () => change('Move layer down', (s) => edit.step(s, selection, 1)),
  };

  const latest = useRef<(e: KeyboardEvent) => void>(() => {});
  latest.current = (e) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, select, textarea, dialog') || open === 'new' || open === 'versions' || open === 'proof')
      return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    const run = (() => {
      if (ctrl && key === 'z') return e.shiftKey ? store.redo : store.undo;
      if (ctrl && key === 'y') return store.redo;
      if (ctrl && key === 's') return () => void store.save();
      if (ctrl && (key === '=' || key === '+')) return () => zoom(1.25);
      if (ctrl && key === '-') return () => zoom(0.8);
      if (ctrl && key === '0') return fit;
      if (key === 'escape')
        return () => (open ? setOpen(null) : tool !== 'select' ? setTool('select') : store.select([]));
      if (!ctrl && !e.altKey) {
        const found = TOOLS.find((t) => t.key === key && (canEdit || !t.changes));
        if (found) return () => setTool(found.tool);
        if (key === '2' && canEdit) return () => setOpen('add');
        if (key === '4') return () => setTool('names');
        if (key === 'e' && canEdit) return () => setOpen(open === 'elements' ? null : 'elements');
      }
      if (canEdit && tool === 'names') {
        if (!chosenName || !nudge || el.closest('[role=tree]')) return undefined;
        const by = e.shiftKey ? 5 : 1;
        const key = `nudge ${nameChosen}`;
        if (chosenName.kind === 'street') {
          const now = ((chosenName.start ?? 3) - 3) / (chosenName.room || 1);
          const to = now + ((nudge[0] - nudge[1]) * by) / (chosenName.room || 1);
          return () => moveName(chosenName, { along: Math.min(1, Math.max(0, to)) }, key);
        }
        const [dx, dy] = offset(chosenName);
        return () => moveName(chosenName, { dx: dx + nudge[0] * by, dy: dy + nudge[1] * by }, key);
      }
      if (!canEdit || !selection.length) return undefined;
      if (ctrl && key === '[') return actions.down;
      if (ctrl && key === ']') return actions.up;
      if (ctrl && key === 'j') return actions.duplicate;
      if (ctrl && key === 'g') return e.shiftKey ? actions.ungroup : actions.group;
      if (key === 'delete' || key === 'backspace') return actions.remove;
      if (nudge && !el.closest('[role=tree]')) {
        const by = e.shiftKey ? 10 : 1;
        return () =>
          change('Move', (s) => edit.shift(s, selection, nudge[0] * by, nudge[1] * by), `nudge ${selection}`);
      }
      return undefined;
    })();
    if (!run) return;
    e.preventDefault();
    run();
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => latest.current(e);
    const leave = (e: BeforeUnloadEvent) => store.unsaved && e.preventDefault();
    window.addEventListener('keydown', press);
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('beforeunload', leave);
    };
  }, [store]);

  const newFrame = (box: { x: number; y: number; w: number; h: number }) => {
    setTool('select');
    if (box.w < 20 || box.h < 20) return;
    const model = firstFrame({ ...doc.scene, id: '', name: '' });
    const id = edit.newId('frame');
    const make = (at: number[]) => {
      const frame: FrameLayer = {
        id,
        name: 'Map frame',
        kind: 'frame',
        locked: false,
        hidden: false,
        ...Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.round(v * 10) / 10])),
        cx: at[0],
        cy: at[1],
        scale: model?.scale ?? 2500,
        bearing: model?.bearing ?? 0,
        layers: mapLayers(id, (types.data ?? []).map((t) => ({ code: t.code, name: LOCATION_TYPES[t.code] ?? t.name })), true),
      } as FrameLayer; // prettier-ignore
      // A new frame goes below the titles and logos, and above the frames that are already there.
      change('Add map frame', (s) => {
        const at = s.layers.findIndex((l) => l.kind === 'frame');
        s.layers.splice(at < 0 ? s.layers.length : at, 0, frame);
      });
      store.select([id]);
    };
    if (model) return make([model.cx, model.cy]);
    void api<{ code: string; centre: number[] }[]>('cities').then((cities) =>
      make(cities.find((c) => c.code === canvas.project.city)!.centre),
    );
  };

  const layer = selection.length === 1 ? edit.find(doc.scene.layers, selection[0])?.layer : undefined;
  const main = firstFrame(scene.canvases[0]);
  const reader = hereOf(scene.canvases[0])?.spot ?? (main && ([main.cx, main.cy] as [number, number]));
  const count = canvas.project.canvases.length;
  return (
    <div className="editor">
      <header className="bar">
        <Link to={`/projects/${canvas.project.uid}`} aria-label={`Back to ${canvas.project.name}`}>
          ←
        </Link>
        <b>{canvas.project.name}</b>
        <CanvasName store={store} name={doc.name} canEdit={canEdit} />
        <span className="quiet">{canvas.uid}</span>
        {canEdit ? (
          <span role="status" className={`status ${state.status}`} title={state.message}>
            {STATUS[state.status]}
          </span>
        ) : (
          <span role="status" className="status">
            {mode.kind === 'opening' ? 'Opening…' : 'View only'}
          </span>
        )}
        <span className="grow" />
        {canEdit && (
          <>
            <button disabled={!state.past.length} title={state.past.at(-1)?.label} onClick={store.undo}>
              Undo
            </button>
            <button disabled={!state.future.length} title={state.future.at(-1)?.label} onClick={store.redo}>
              Redo
            </button>
          </>
        )}
        <button onClick={() => setOpen('versions')}>Versions</button>
        <button aria-expanded={open === 'checks'} onClick={() => setOpen(open === 'checks' ? null : 'checks')}>
          Checks {problems.length > 0 && <b className="badge">{problems.length}</b>}
        </button>
        <button onClick={() => setOpen('proof')}>Proof</button>
      </header>
      <Banner
        state={state}
        store={store}
        go={(to) => void go(to)}
        mapError={map.error ?? library.error}
        retryMap={map.error ? map.retry : library.retry}
      />
      <nav className="tools" aria-label="Tools">
        {TOOLS.filter((t) => canEdit || !t.changes).map((t) => (
          <button
            key={t.tool}
            aria-pressed={tool === t.tool}
            title={`${t.name} (${t.key.toUpperCase()})`}
            onClick={() => setTool(t.tool)}
          >
            <Icon name={t.icon} />
            {t.name}
          </button>
        ))}
        {canEdit && (
          <button
            aria-expanded={open === 'add'}
            title="Location (2)"
            onClick={() => setOpen(open === 'add' ? null : 'add')}
          >
            <Icon name="pin" />
            Location
          </button>
        )}
        {canEdit && (
          <button
            aria-expanded={open === 'elements'}
            title="Element (E)"
            onClick={() => setOpen(open === 'elements' ? null : 'elements')}
          >
            <Icon name="star" />
            Element
          </button>
        )}
      </nav>
      <div className="desk" ref={area}>
        {view && (
          <Stage
            svg={svg}
            names={names}
            chosenName={chosenName}
            chooseName={(n) => setNameChosen(n ? nameKey(n) : '')}
            moveName={moveName}
            filter={seenAs === 'normal' ? undefined : `url(#see-${seenAs})`}
            canvas={doc.scene}
            tool={tool}
            selection={selection}
            canEdit={canEdit}
            view={view}
            setView={setView}
            select={store.select}
            move={(ids, dx, dy) => change('Move', (s) => edit.shift(s, ids, dx, dy))}
            moveGround={(id, cx, cy) =>
              change('Move map', (s) =>
                Object.assign(edit.find(s.layers, id)!.layer, {
                  cx: Math.round(cx * 100) / 100,
                  cy: Math.round(cy * 100) / 100,
                }),
              )
            }
            resizeFrame={(id, box) =>
              change('Size', (s) => {
                const l = edit.find(s.layers, id)!.layer;
                const least = l.kind === 'frame' ? 20 : 1;
                Object.assign(l, {
                  x: Math.round(box.x * 10) / 10,
                  y: Math.round(box.y * 10) / 10,
                  w: Math.max(least, Math.round(box.w * 10) / 10),
                  h: Math.max(least, Math.round(box.h * 10) / 10),
                });
              })
            }
            drawFrame={newFrame}
            addText={([x, y]) => {
              setTool('select');
              const id = edit.newId('text');
              const text: Layer = {
                id,
                name: 'Text',
                kind: 'text',
                text: 'New text',
                x: Math.round(x),
                y: Math.round(y),
                size: 24,
                locked: false,
                hidden: false,
              };
              change('Add text', (s) => s.layers.unshift(text));
              store.select([id]);
            }}
            drop={(transfer, at) => {
              const dragged = transfer.getData(DRAG);
              if (dragged) placeItem(JSON.parse(dragged) as KnownItem, at);
            }}
            resizeElement={(id, size) =>
              change('Size', (s) => {
                const l = edit.find(s.layers, id)!.layer;
                if (l.kind === 'element') l.items[0].size = Math.round(size * 10) / 10;
              })
            }
            pointer={setPointer}
          />
        )}
        {canEdit &&
          (open === 'elements' || (open === 'symbol' && (layer?.kind === 'loc' || layer?.kind === 'shape'))) && (
            <ElementPanel
              symbolFor={open === 'symbol' ? layer?.name : undefined}
              place={pick}
              languages={doc.projectLanguages ?? CLASSIC}
              setFont={(code, family) =>
                change('Project font', (_, d) => {
                  const now = (d.projectLanguages ??= structuredClone(CLASSIC));
                  for (const l of now.list)
                    if (l.code === code) {
                      delete l.font;
                      if (family) l.font = family;
                    }
                })
              }
              close={() => setOpen(null)}
            />
          )}
        {open === 'checks' && <Checks problems={problems} show={showProblem} close={() => setOpen(null)} />}
        <SeeAsFilters />
        {map.loading && <span className="updating">Updating the map…</span>}
      </div>
      <aside className="panel">
        <div className="head tight">
          <h2 className="grow">Layers</h2>
          {canEdit && (
            <button
              className="link"
              aria-expanded={open === 'add'}
              onClick={() => setOpen(open === 'add' ? null : 'add')}
            >
              + Add layer
            </button>
          )}
        </div>
        {open === 'add' && (
          <AddMenu
            canvas={doc.scene}
            frame={target}
            types={types.data ?? []}
            counts={(target && counts[target.id]) ?? new Map()}
            add={add}
            close={() => setOpen(null)}
          />
        )}
        <LayerPanel
          scene={scene}
          canvas={scene.canvases[0]}
          selection={selection}
          canEdit={canEdit}
          counts={counts}
          select={store.select}
          place={(ids, to, where) => change('Move layer', (s) => void edit.place(s, ids, to, where))}
          set={(id, label, changes) => change(label, (s) => Object.assign(edit.find(s.layers, id)!.layer, changes))}
        />
        {canEdit && selection.length > 0 && (
          <div className="row tight actions">
            <button onClick={actions.up} title="Ctrl + ]">
              Up
            </button>
            <button onClick={actions.down} title="Ctrl + [">
              Down
            </button>
            <button onClick={actions.duplicate} title="Ctrl + J">
              Duplicate
            </button>
            {layer?.kind === 'group' ? (
              <button onClick={actions.ungroup} title="Ctrl + Shift + G">
                Ungroup
              </button>
            ) : (
              <button onClick={actions.group} title="Ctrl + G">
                Group
              </button>
            )}
            <button
              onClick={actions.remove}
              disabled={selection.every((id) => edit.find(doc.scene.layers, id)?.layer.locked)}
              title="Delete"
            >
              Delete
            </button>
          </div>
        )}
        <section className="props" aria-label="Properties">
          {tool === 'names' ? (
            <NamesPanel
              canvas={doc.scene}
              names={names}
              languages={languagesOf(scene, scene.canvases[0])}
              fields={(n) => (
                <WordFields
                  key={nameKey(n)}
                  store={store}
                  doc={doc}
                  data={data}
                  word={recordId(n.id)}
                  languages={languagesOf(scene, scene.canvases[0])}
                  canEdit={canEdit}
                  canvasCount={count}
                />
              )}
              chosen={chosenName}
              canEdit={canEdit}
              choose={chooseName}
              set={setName}
              unlock={(id) =>
                change('Unlock layer', (s) => void Object.assign(edit.find(s.layers, id)!.layer, { locked: false }))
              }
            />
          ) : (
            <Properties
              store={store}
              doc={doc}
              scene={scene}
              canvas={scene.canvases[0]}
              layer={layer}
              chosen={selection.length}
              canEdit={canEdit}
              city={canvas.project.city}
              canvasCount={count}
              parts={library.parts}
              data={data}
              words={words}
              chooseSymbol={() => setOpen('symbol')}
              reader={reader}
              moveNames={() => setTool('names')}
            />
          )}
        </section>
      </aside>
      <nav className="tabs" aria-label="Canvases">
        {canvas.project.canvases.map((c) => (
          <Link key={c.uid} to={`/canvas/${c.uid}`} aria-current={c.uid === canvas.uid ? 'page' : undefined}>
            {c.uid === canvas.uid ? doc.name : c.name}
          </Link>
        ))}
        {store.state.mode.kind !== 'view' && (
          <button className="link" onClick={() => setOpen('new')}>
            + New canvas
          </button>
        )}
      </nav>
      <footer className="foot">
        <button aria-label="Zoom out" onClick={() => zoom(0.8)}>
          −
        </button>
        <span>Zoom {view ? Math.round((view.zoom / TRUE_SIZE) * 100) : 100}%</span>
        <button aria-label="Zoom in" onClick={() => zoom(1.25)}>
          +
        </button>
        <button onClick={fit}>Fit</button>
        <button onClick={() => view && zoom(TRUE_SIZE / view.zoom)} title="About as large as in print, on most screens">
          True size
        </button>
        <label>
          See as{' '}
          <select value={seenAs} onChange={(e) => setSeenAs(e.target.value as SeenAs)}>
            {Object.entries(VIEWS).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <span className="grow">
          {pointer &&
            `Pointer: ${Math.round(pointer.metres)} m from the middle of the map, ${Math.ceil(pointer.metres / 80)} min walk`}
        </span>
        <span>{data.versionLine}</span>
        <span>{COPYRIGHT}</span>
      </footer>
      {open === 'versions' && <Versions store={store} uid={canvas.uid} close={() => setOpen(null)} />}
      {open === 'proof' && (
        <ProofDialog
          store={store}
          uid={canvas.uid}
          canEdit={canEdit}
          problems={problems}
          showChecks={() => setOpen('checks')}
          close={() => setOpen(null)}
        />
      )}
      {open === 'new' && (
        <NewCanvasDialog
          project={{ ...canvas.project, ...lookOf(doc) }}
          close={() => setOpen(null)}
          made={(uid) => go(`/canvas/${uid}`)}
        />
      )}
    </div>
  );
}

function CanvasName({ store, name, canEdit }: { store: CanvasStore; name: string; canEdit: boolean }) {
  const [typed, setTyped] = useState<string | null>(null);
  if (!canEdit) return <span>{name}</span>;
  return (
    <input
      aria-label="Canvas name"
      maxLength={120}
      value={typed ?? name}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={() => {
        if (typed?.trim()) store.change('Rename canvas', (d) => (d.name = typed.trim()));
        setTyped(null);
      }}
    />
  );
}

/** Says why the canvas cannot be changed or saved right now, and what to do about it. */
function Banner(p: {
  state: State;
  store: CanvasStore;
  go: (to: string) => void;
  mapError?: ApiError;
  retryMap: () => void;
}) {
  const { state, store } = p;
  const { mode, status, message } = state;
  const [error, setError] = useState('');
  const run = (action: () => Promise<unknown>) => () => {
    setError('');
    action().catch((e: Error) => setError(e.message));
  };
  const line = (() => {
    switch (mode.kind) {
      case 'held':
        return (
          <div className="note blue" role="status">
            {mode.mine
              ? 'You have this canvas open in another window.'
              : message || `${mode.by} is editing this canvas. You can look, and edit when they have closed it.`}{' '}
            <button onClick={run(() => store.open(mode.mine))}>{mode.mine ? 'Edit here instead' : 'Try again'}</button>
          </div>
        );
      case 'paused':
        return (
          <div className="note blue" role="status">
            {message || 'Editing paused, because nothing changed for a while. Others can edit this canvas now.'}{' '}
            <button onClick={run(() => store.open())}>Continue editing</button>
          </div>
        );
      case 'conflict':
        return (
          <div className="note amber" role="alert">
            {message} Your changes are still here.{' '}
            <button onClick={run(async () => p.go(`/canvas/${await store.keepAsCopy()}`))}>Keep mine as a copy</button>{' '}
            <button onClick={run(() => store.openNewer())}>Open the newer one</button>
          </div>
        );
      case 'edit':
        if (status === 'offline')
          return (
            <div className="note amber" role="status">
              Darsh cannot be reached. Keep working: your changes stay on this computer and are saved when it is back.
            </div>
          );
        if (status === 'refused')
          return (
            <div className="note red" role="alert">
              Not saved. {message}
            </div>
          );
        return message ? (
          <div className="note blue" role="status">
            {message}
          </div>
        ) : null;
      default:
        return null;
    }
  })();
  return (
    <div className="banner">
      {line}
      {error && (
        <div className="note red" role="alert">
          {error}
        </div>
      )}
      {p.mapError && <Problem error={p.mapError} retry={p.retryMap} />}
    </div>
  );
}
