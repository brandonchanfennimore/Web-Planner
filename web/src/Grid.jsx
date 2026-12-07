// Drag to rearrange (grip only; space + arrows by keyboard), resize by the corner handle (snaps to a 16 x 12 grid;
// arrows by keyboard), and the split view for a module opened full screen. Order, sizes and split width are saved in localStorage.
import { useRef, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export const IDS = ['digest', 'habits', 'spending', 'sleep', 'usg', 'coursework'];

// Saved order, repaired: unknown ids dropped, missing ones appended (e.g. a module added later)
export function loadOrder() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('order')) ?? []; } catch { /* bad JSON: default order */ }
  const known = [...new Set(Array.isArray(saved) ? saved : [])].filter((id) => IDS.includes(id));
  return [...known, ...IDS.filter((id) => !known.includes(id))];
}

// Module size in grid cells [columns, rows]. The board is COLS x ROWS cells and fills the window below the header.
const COLS = 16, ROWS = 12;
const DEFAULT_SIZE = { digest: [4, 8], habits: [12, 4], spending: [4, 4], sleep: [4, 4], usg: [4, 4], coursework: [4, 4] };
const fit = (n, max) => Math.min(max, Math.max(1, n));
function loadSizes() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('sizes')) ?? {}; } catch { /* bad JSON: defaults */ }
  return Object.fromEntries(IDS.map((id) => {
    const v = saved[id];
    return [id, Array.isArray(v) && v.length === 2 && v.every(Number.isInteger) ? [fit(v[0], COLS), fit(v[1], ROWS)] : DEFAULT_SIZE[id]];
  }));
}

const useGripSensors = () => useSensors(
  useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), // a click on the grip isn't a drag
  useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
);

// order: all ids. hidden: the id open full screen (not shown in the grid). render(id, gripProps) draws one module.
export default function Grid({ order, hidden, onOrder, render, compact }) {
  const sensors = useGripSensors();
  const [sizes, setSizes] = useState(loadSizes);
  const resize = (id, size) => setSizes((all) => {
    const next = { ...all, [id]: [fit(size[0], COLS), fit(size[1], ROWS)] };
    localStorage.setItem('sizes', JSON.stringify(next));
    return next;
  });
  const shown = order.filter((id) => id !== hidden);
  function onDragEnd({ active, over }) {
    if (!over || active.id === over.id) return;
    const next = arrayMove(order, order.indexOf(active.id), order.indexOf(over.id));
    localStorage.setItem('order', JSON.stringify(next));
    onOrder(next);
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={shown} strategy={rectSortingStrategy}>
        <main className={`grid${compact ? ' compact' : ''}`}>
          {shown.map((id) => <Cell key={id} id={id} render={render} size={sizes[id]} onSize={compact ? null : resize} />)}
        </main>
      </SortableContext>
    </DndContext>
  );
}

function Cell({ id, render, size, onSize }) {
  // Reduced motion: the other boxes jump to their new place instead of sliding
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, transition: reduce ? null : undefined });
  const drag = useRef(null);
  const style = { transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 10 : undefined, '--w': size[0], '--h': size[1] };
  return (
    <div ref={setNodeRef} style={style} className={`cell ${id}${isDragging ? ' dragging' : ''}`}>
      {render(id, { ...attributes, ...listeners })}
      {onSize && (
        <button className="resize" aria-label={`Resize ${id}, ${size[0]} by ${size[1]}. Arrow keys change it.`} title={`${size[0]} × ${size[1]}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            // One step = a track plus a gap, read from the live grid so it matches any window size
            const cs = getComputedStyle(e.currentTarget.closest('.grid'));
            const colGap = parseFloat(cs.columnGap), rowGap = parseFloat(cs.rowGap);
            drag.current = {
              box: e.currentTarget.parentElement.getBoundingClientRect(), colGap, rowGap,
              col: parseFloat(cs.gridTemplateColumns) + colGap, row: parseFloat(cs.gridTemplateRows) + rowGap,
            };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const w = Math.round((e.clientX - d.box.left + d.colGap) / d.col);
            const h = Math.round((e.clientY - d.box.top + d.rowGap) / d.row);
            if (w !== size[0] || h !== size[1]) onSize(id, [w, h]);
          }}
          onPointerUp={() => { drag.current = null; }}
          onLostPointerCapture={() => { drag.current = null; }}
          onKeyDown={(e) => {
            const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
            if (step) { e.preventDefault(); onSize(id, [size[0] + step[0], size[1] + step[1]]); }
          }} />
      )}
    </div>
  );
}

// Split view: the dashboard on the left, the open module filling the right.
// Drag the divider (or focus it and use the arrow keys) to resize; the width is saved.
const clamp = (p) => Math.min(80, Math.max(20, p));
export function Split({ left, right }) {
  const [pct, setPct] = useState(() => clamp(Number(localStorage.getItem('split')) || 50));
  const box = useRef(null);
  const drag = useRef(null);
  const save = (p) => { setPct(p); localStorage.setItem('split', p); };
  return (
    <div ref={box} className="split" style={{ '--left': `${pct}%` }}>
      <div className="board">{left}</div>
      <div className="divider" role="separator" aria-orientation="vertical" aria-label="Resize split" tabIndex={0}
        aria-valuenow={Math.round(pct)} aria-valuemin={20} aria-valuemax={80}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = box.current.getBoundingClientRect();
          drag.current = { r, grab: e.clientX - (r.left + (r.width * pct) / 100) }; // keep the spot it was grabbed at
        }}
        onPointerMove={(e) => { const d = drag.current; if (d) setPct(clamp(((e.clientX - d.grab - d.r.left) / d.r.width) * 100)); }}
        onPointerUp={() => { drag.current = null; save(pct); }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -2, ArrowRight: 2 }[e.key];
          if (step) { e.preventDefault(); save(clamp(pct + step)); }
        }} />
      <div className="fullpane">{right}</div>
    </div>
  );
}
