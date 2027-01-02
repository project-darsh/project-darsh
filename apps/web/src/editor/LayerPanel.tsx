import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { color, type Canvas, type Layer, type Scene } from '@darsh/engine';
import { isParent, mayPlace, type Where } from './layers';

interface Props {
  scene: Scene;
  canvas: Canvas;
  selection: string[];
  canEdit: boolean;
  counts: Record<string, Map<string, number>>;
  select: (ids: string[]) => void;
  place: (ids: string[], target: string, where: Where) => void;
  set: (id: string, label: string, changes: { name?: string; hidden?: boolean; locked?: boolean }) => void;
}

export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);
const PATHS = {
  eye: 'M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  shut: 'M4 4l16 16M9.500 6A10 10 0 0 1 12 5.500C18.400 5.500 22 12 22 12a17 17 0 0 1-3 3.700M14.500 17.900a10 10 0 0 1-2.500.6C5.600 18.500 2 12 2 12a17 17 0 0 1 4.500-4.800',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  open: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 6.800-1.200',
  select: 'M6 3l12 9-6 1.200L9 19z',
  pan: 'M7 12V6.500a1.500 1.500 0 0 1 3 0V11V4.500a1.500 1.500 0 0 1 3 0V11V6a1.500 1.500 0 0 1 3 0v6V9a1.500 1.500 0 0 1 3 0v6c0 4-2.500 6-6 6s-5-1.500-7.500-5.500L4 13.500c-.6-1.400 1-2.400 2-1.400z',
  ground:
    'M12 3v18M3 12h18M12 3l-2.500 2.500M12 3l2.500 2.500M12 21l-2.500-2.500M12 21l2.500-2.500M3 12l2.500-2.500M3 12l2.500 2.500M21 12l-2.500-2.500M21 12l-2.500 2.500',
  frame: 'M4 5h16v14H4zM4 15l5-4 4 3 3-2 4 3',
  text: 'M5 7V5h14v2M12 5v14M9.500 19h5',
  names: 'M3 8.500l7-4h11v11l-7 4H3zM7 12h9M7 15h6',
  star: 'M12 3.500l2.600 5.600 6 .7-4.500 4.100 1.200 6L12 16.900l-5.300 3 1.200-6L3.400 9.800l6-.7z',
  pin: 'M12 21s7-6.500 7-11.500a7 7 0 0 0-14 0C5 14.500 12 21 12 21zM12 7.500a2.300 2.300 0 1 0 0 4.600a2.300 2.300 0 1 0 0-4.600z',
};

/** The layer list. The top of the list lies on top of the map. */
export function LayerPanel(p: Props) {
  const [shut, setShut] = useState<string[]>([]);
  const [naming, setNaming] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string[]>([]);
  const [drop, setDrop] = useState<{ id: string; where: Where } | null>(null);
  const shown: { layer: Layer; depth: number; faint: boolean }[] = [];
  const collect = (layers: Layer[], depth: number, faint: boolean) => {
    for (const layer of layers) {
      shown.push({ layer, depth, faint: faint || layer.hidden });
      if (isParent(layer) && !shut.includes(layer.id)) collect(layer.layers, depth + 1, faint || layer.hidden);
    }
  };
  collect(p.canvas.layers, 0, false);

  const choose = (id: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (e.ctrlKey || e.metaKey)
      return p.select(p.selection.includes(id) ? p.selection.filter((s) => s !== id) : [...p.selection, id]);
    if (e.shiftKey && p.selection.length) {
      const order = shown.map((s) => s.layer.id);
      const [a, b] = [order.indexOf(p.selection[0]), order.indexOf(id)].sort((m, n) => m - n);
      return p.select([...new Set([p.selection[0], ...order.slice(a, b + 1)])]);
    }
    p.select([id]);
  };
  const over = (e: DragEvent, layer: Layer) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = (e.clientY - r.top) / r.height;
    const choices: Where[] = isParent(layer) && at > 0.25 ? ['inside', 'after', 'before'] : at < 0.5 ? ['before', 'after'] : ['after', 'before']; // prettier-ignore
    const where = choices.find((w) => mayPlace(p.canvas, dragged, layer.id, w));
    if (!dragged.length || !where) return setDrop(null);
    e.preventDefault();
    if (drop?.id !== layer.id || drop.where !== where) setDrop({ id: layer.id, where });
  };
  const keys = (e: KeyboardEvent, index: number, layer: Layer) => {
    if (e.target !== e.currentTarget) return;
    const go = (to: number) => {
      const next = shown[to]?.layer.id;
      if (!next) return;
      p.select([next]);
      e.currentTarget.parentElement!.querySelector<HTMLElement>(`[data-row="${next}"]`)?.focus();
    };
    if (e.key === 'ArrowDown') go(index + 1);
    else if (e.key === 'ArrowUp') go(index - 1);
    else if (e.key === 'ArrowLeft' && isParent(layer)) setShut([...shut, layer.id]);
    else if (e.key === 'ArrowRight' && isParent(layer)) setShut(shut.filter((s) => s !== layer.id));
    else if (e.key === 'Enter' || e.key === ' ') choose(layer.id, e);
    else if (e.key === 'F2' && p.canEdit) setNaming(layer.id);
    else return;
    e.preventDefault();
  };

  if (!shown.length) return <p className="quiet pad">This canvas is empty. Add a map frame or a text to begin.</p>;
  return (
    <ul className="layers" role="tree" aria-label="Layers" aria-multiselectable="true">
      {shown.map(({ layer: l, depth, faint }, index) => {
        const on = p.selection.includes(l.id);
        const count = l.kind === 'loc' ? p.counts[l.id]?.get(l.src) : undefined;
        return (
          <li
            key={l.id}
            data-row={l.id}
            role="treeitem"
            aria-label={l.name}
            aria-level={depth + 1}
            aria-selected={on}
            aria-expanded={isParent(l) ? !shut.includes(l.id) : undefined}
            tabIndex={on || (!p.selection.length && index === 0) ? 0 : -1}
            className={[on && 'on', faint && 'faint', drop?.id === l.id && `drop-${drop.where}`]
              .filter(Boolean)
              .join(' ')}
            draggable={p.canEdit && naming !== l.id}
            onClick={(e) => choose(l.id, e)}
            onKeyDown={(e) => keys(e, index, l)}
            onDoubleClick={() => p.canEdit && setNaming(l.id)}
            onDragStart={(e) => {
              setDragged(on ? p.selection : [l.id]);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', l.name);
            }}
            onDragOver={(e) => over(e, l)}
            onDrop={(e) => {
              e.preventDefault();
              if (drop) p.place(dragged, drop.id, drop.where);
            }}
            onDragEnd={() => {
              setDragged([]);
              setDrop(null);
            }}
          >
            <button
              className="tiny"
              aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`}
              disabled={!p.canEdit}
              onClick={(e) => {
                e.stopPropagation();
                p.set(l.id, l.hidden ? 'Show layer' : 'Hide layer', { hidden: !l.hidden });
              }}
            >
              <Icon name={l.hidden ? 'shut' : 'eye'} />
            </button>
            <button
              className={`tiny ${l.locked ? '' : 'dim'}`}
              aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`}
              disabled={!p.canEdit}
              onClick={(e) => {
                e.stopPropagation();
                p.set(l.id, l.locked ? 'Unlock layer' : 'Lock layer', { locked: !l.locked });
              }}
            >
              <Icon name={l.locked ? 'lock' : 'open'} />
            </button>
            <span className="indent" style={{ width: depth * 16 }} />
            {isParent(l) ? (
              <button
                className="tiny fold"
                tabIndex={-1}
                aria-label={`${shut.includes(l.id) ? 'Open' : 'Close'} ${l.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setShut(shut.includes(l.id) ? shut.filter((s) => s !== l.id) : [...shut, l.id]);
                }}
              >
                {shut.includes(l.id) ? '▸' : '▾'}
              </button>
            ) : (
              <i className="swatch" style={{ background: color(p.scene, p.canvas, l) }} />
            )}
            {naming === l.id ? (
              <input
                autoFocus
                aria-label="Layer name"
                defaultValue={l.name}
                maxLength={120}
                onFocus={(e) => e.target.select()}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setNaming(null);
                }}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name) p.set(l.id, 'Rename layer', { name });
                  setNaming(null);
                }}
              />
            ) : (
              <span className="grow name">{l.name}</span>
            )}
            {l.kind === 'frame' && <small>1:{l.scale.toLocaleString('en-IN')}</small>}
            {count !== undefined && <small>{count}</small>}
          </li>
        );
      })}
    </ul>
  );
}
