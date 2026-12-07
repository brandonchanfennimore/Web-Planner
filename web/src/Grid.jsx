// Free layout on an invisible COLS x ROWS grid. Drag a module by its grip: it floats over the others, and the ones
// under it make room live (swap, or scoot to the nearest free spot), like icons on a phone home screen. Drag an edge to resize: touching neighbours give way like a split-screen
// divider. Arrow keys work on grip and edges. Modules never overlap; nothing fills gaps. Saved in localStorage.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const IDS = ['digest', 'habits', 'spending', 'sleep', 'usg', 'coursework'];
const COLS = 16, ROWS = 12;
const DEFAULT_SIZE = { digest: [4, 8], habits: [12, 4], spending: [4, 4], sleep: [4, 4], usg: [4, 4], coursework: [4, 4] };

// Rects are { x, y, w, h } in cells, x and y from 1
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } };
const isRect = (r) => r && [r.x, r.y, r.w, r.h].every(Number.isInteger) && r.x >= 1 && r.y >= 1 && r.w >= 1 && r.h >= 1 && r.x + r.w - 1 <= COLS;

// First free spot scanning rows top-down (past ROWS if the board is full, then the board scrolls)
function place(w, h, taken) {
  for (let y = 1; ; y++) {
    for (let x = 1; x + w - 1 <= COLS; x++) {
      const r = { x, y, w, h };
      if (!taken.some((o) => overlaps(r, o))) return r;
    }
  }
}

// Saved layout, repaired: bad or overlapping entries and new modules get the first free spot.
// No saved layout yet: packs the older saved order and sizes, so the board starts as it looked.
export function loadLayout() {
  const saved = read('layout'), sizes = read('sizes');
  const oldOrder = Array.isArray(read('order')) ? read('order') : [];
  const order = [...new Set([...oldOrder.filter((id) => IDS.includes(id)), ...IDS])];
  const out = {};
  for (const id of order) {
    const r = saved[id];
    if (isRect(r) && !Object.values(out).some((o) => overlaps(r, o))) out[id] = { x: r.x, y: r.y, w: r.w, h: r.h };
  }
  for (const id of order) {
    if (out[id]) continue;
    const s = sizes[id];
    const [w, h] = Array.isArray(s) && s.every(Number.isInteger) ? s : DEFAULT_SIZE[id];
    out[id] = place(clamp(w, 1, COLS), clamp(h, 1, ROWS), Object.values(out));
  }
  return out;
}

const ARROWS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
const EDGES = { l: 'left', r: 'right', t: 'top', b: 'bottom' };

// A rect seen along one axis: p = position, s = size on it; q, t = the same across it
const along = (r, axis) => (axis === 'x' ? { p: r.x, s: r.w, q: r.y, t: r.h } : { p: r.y, s: r.h, q: r.x, t: r.w });
const back = (a, axis) => (axis === 'x' ? { x: a.p, w: a.s, y: a.q, h: a.t } : { y: a.p, h: a.s, x: a.q, w: a.t });
const clashFree = (l) => { const v = Object.values(l); return v.every((a, i) => v.slice(i + 1).every((b) => !overlaps(a, b))); };

// Layout l0 with id's edge moved d cells, like a split-screen divider. The divider is every module edge on that
// line joined to id's through modules touching across it: all of them move together, whichever handle was grabbed.
// Modules further out that the line runs into are pushed (shrunk). Nobody below 1 cell. null if impossible.
export function resizeEdge(l0, id, edge, d) {
  const axis = edge === 'l' || edge === 'r' ? 'x' : 'y';
  const max = (axis === 'x' ? COLS : Math.max(ROWS, ...Object.values(l0).map((r) => r.y + r.h - 1))) + 1; // exclusive end
  const R = Object.fromEntries(Object.entries(l0).map(([o, r]) => [o, along(r, axis)]));
  const endOf = (B) => B.p + B.s;
  const cross = (a, b) => a.q < b.q + b.t && b.q < a.q + a.t;
  const far = edge === 'r' || edge === 'b';
  const at = far ? endOf(R[id]) : R[id].p;
  const before = new Set(far ? [id] : []), after = new Set(far ? [] : [id]); // ending / starting on the line
  for (let grew = true; grew;) {
    grew = false;
    for (const o in R) {
      if (before.has(o) || after.has(o)) continue;
      if (endOf(R[o]) === at && [...after].some((a) => cross(R[o], R[a]))) { before.add(o); grew = true; }
      else if (R[o].p === at && [...before].some((a) => cross(R[o], R[a]))) { after.add(o); grew = true; }
    }
  }
  const free = Object.keys(R).filter((o) => !before.has(o) && !after.has(o));
  const pushOut = free.filter((o) => R[o].p >= at && [...before].some((a) => cross(R[o], R[a])));
  const pushIn = free.filter((o) => endOf(R[o]) <= at && [...after].some((a) => cross(R[o], R[a])));
  const E = clamp(at + d,
    Math.max(1, ...[...before, ...pushIn].map((o) => R[o].p + 1)),
    Math.min(max, ...[...after, ...pushOut].map((o) => endOf(R[o]) - 1)));
  const out = { ...l0 };
  const set = (o, p, e) => { out[o] = back({ ...R[o], p, s: e - p }, axis); };
  for (const o of before) set(o, R[o].p, E);
  for (const o of after) set(o, E, endOf(R[o]));
  for (const o of pushOut) set(o, Math.max(R[o].p, E), endOf(R[o]));
  for (const o of pushIn) set(o, R[o].p, Math.min(endOf(R[o]), E));
  return clashFree(out) ? out : null;
}

// Layout with id dropped at (x, y). Modules in the way make room: exactly one that fits in id's old spot swaps with
// it; otherwise each scoots to the free spot nearest where it was. null if one has nowhere to go.
export function dropAt(l, id, x, y) {
  const A = l[id];
  const to = { ...A, x: clamp(x, 1, COLS - A.w + 1), y: clamp(y, 1, Math.max(1, ROWS - A.h + 1)) };
  const rest = { ...l };
  delete rest[id];
  const hits = Object.keys(rest).filter((o) => overlaps(to, rest[o])).sort((a, b) => rest[a].y - rest[b].y || rest[a].x - rest[b].x);
  if (hits.length === 0) return { ...rest, [id]: to };
  if (hits.length === 1) {
    const B = { ...rest[hits[0]], x: A.x, y: A.y };
    const swapped = { ...rest, [id]: to, [hits[0]]: B };
    if (B.x + B.w - 1 <= COLS && B.y + B.h - 1 <= ROWS && clashFree(swapped)) return swapped;
  }
  const out = { ...rest, [id]: to };
  for (const o of hits) delete out[o];
  for (const o of hits) {
    const spot = nearestFree(out, rest[o]);
    if (!spot) return null;
    out[o] = spot;
  }
  return out;
}

// Free spot for rect r (same size) closest to where it is, inside the board
function nearestFree(l, r) {
  const taken = Object.values(l);
  let best = null, bestD = Infinity;
  for (let y = 1; y + r.h - 1 <= ROWS; y++) {
    for (let x = 1; x + r.w - 1 <= COLS; x++) {
      const c = { x, y, w: r.w, h: r.h };
      const dist = Math.abs(x - r.x) + Math.abs(y - r.y);
      if (dist < bestD && !taken.some((t) => overlaps(c, t))) { best = c; bestD = dist; }
    }
  }
  return best;
}

// hidden: the id open full screen (not shown). render(id, gripProps) draws one module.
// compact (split view): modules just flow in reading order, no moving or resizing.
export default function Grid({ hidden, render, compact }) {
  const [layout, setLayout] = useState(loadLayout);
  const [float, setFloat] = useState(null); // module being moved: { id, dx, dy, to: target rect, ok }
  const [active, setActive] = useState(null);
  const grid = useRef(null);
  const drag = useRef(null);
  useEffect(() => localStorage.setItem('layout', JSON.stringify(layout)), [layout]);

  // Modules that change place slide there (FLIP): from where they were drawn last time to where they are now.
  // The dragged one is remembered where it floats, so on drop it glides from the pointer into its slot.
  const last = useRef({});
  useLayoutEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const el of grid.current.querySelectorAll('.cell')) {
      const id = el.dataset.id;
      if (id !== float?.id) el.getAnimations().forEach((a) => a.cancel());
      const r = el.getBoundingClientRect();
      const p = last.current[id];
      if (p && !reduce && id !== float?.id && (p.x !== r.x || p.y !== r.y)) {
        el.animate([{ transform: `translate(${p.x - r.x}px, ${p.y - r.y}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
      }
      last.current[id] = { x: r.x, y: r.y };
    }
  });
  // The full-screen module is out of the grid: it neither blocks nor gets pushed
  const visible = (l) => Object.fromEntries(Object.entries(l).filter(([o]) => o !== hidden));
  const commit = (next) => next && setLayout((l) => ({ ...l, ...next }));

  function begin(e, id) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const cs = getComputedStyle(grid.current);
    drag.current = {
      sx: e.clientX, sy: e.clientY, l0: visible(layout),
      col: parseFloat(cs.gridTemplateColumns) + parseFloat(cs.columnGap), row: parseFloat(cs.gridTemplateRows) + parseFloat(cs.rowGap),
    };
    setActive(id);
  }
  const cells = (e) => { const d = drag.current; return [Math.round((e.clientX - d.sx) / d.col), Math.round((e.clientY - d.sy) / d.row)]; };
  const end = () => { drag.current = null; setActive(null); setFloat(null); };

  // Grip: the module follows the pointer freely; the outline shows where it lands
  const mover = (id) => ({
    onPointerDown(e) { if (e.button === 0) begin(e, id); },
    onPointerMove(e) {
      const d = drag.current;
      if (!d) return;
      const [cx, cy] = cells(e);
      const next = dropAt(d.l0, id, d.l0[id].x + cx, d.l0[id].y + cy);
      const A = d.l0[id];
      setFloat({ id, dx: e.clientX - d.sx, dy: e.clientY - d.sy, ok: !!next, preview: next,
        to: { ...A, x: clamp(A.x + cx, 1, COLS - A.w + 1), y: clamp(A.y + cy, 1, Math.max(1, ROWS - A.h + 1)) } });
      d.next = next;
    },
    onPointerUp() { commit(drag.current?.next); end(); },
    onLostPointerCapture: end,
    onKeyDown(e) {
      const step = ARROWS[e.key];
      if (!step) return;
      e.preventDefault();
      const l = visible(layout);
      commit(dropAt(l, id, l[id].x + step[0], l[id].y + step[1]));
    },
  });

  // Edge: live resize, neighbours give way
  const sizer = (id, edge) => ({
    onPointerDown(e) { if (e.button === 0) begin(e, id); },
    onPointerMove(e) {
      const d = drag.current;
      if (!d) return;
      const [cx, cy] = cells(e);
      commit(resizeEdge(d.l0, id, edge, edge === 'l' || edge === 'r' ? cx : cy));
    },
    onPointerUp: end,
    onLostPointerCapture: end,
    onKeyDown(e) {
      const step = ARROWS[e.key];
      const n = step && ((edge === 'l' || edge === 'r') ? step[0] : step[1]);
      if (!n) return;
      e.preventDefault();
      commit(resizeEdge(visible(layout), id, edge, n));
    },
  });

  const shown = IDS.filter((id) => id !== hidden).sort((a, b) => layout[a].y - layout[b].y || layout[a].x - layout[b].x);
  return (
    <main ref={grid} className={`grid${compact ? ' compact' : ''}${active ? ' moving' : ''}`}>
      {shown.map((id) => {
        const f = float?.id === id ? float : null;
        const r = float?.ok && !f ? float.preview[id] : layout[id]; // others show where they'd go if dropped now
        return (
          <div key={id} data-id={id} className={`cell ${id}${active === id ? ' dragging' : ''}`}
            style={{ '--x': r.x, '--y': r.y, '--w': r.w, '--h': r.h, transform: f ? `translate(${f.dx}px, ${f.dy}px)` : undefined, zIndex: f ? 10 : undefined }}>
            {render(id, compact ? undefined : mover(id))}
            {!compact && Object.entries(EDGES).map(([edge, name]) => (
              <button key={edge} className={`edge ${edge}`} aria-label={`Resize ${id} from the ${name} edge (${r.w} by ${r.h}). Arrow keys move it.`} {...sizer(id, edge)} />
            ))}
          </div>
        );
      })}
      {float && <div className={`ghost${float.ok ? '' : ' bad'}`} aria-hidden="true" style={{ '--x': float.to.x, '--y': float.to.y, '--w': float.to.w, '--h': float.to.h }} />}
    </main>
  );
}

// Split view: the dashboard on the left, the open module filling the right.
// Drag the divider (or focus it and use the arrow keys) to resize; the width is saved.
const clampSplit = (p) => clamp(p, 20, 80);
export function Split({ left, right }) {
  const [pct, setPct] = useState(() => clampSplit(Number(localStorage.getItem('split')) || 50));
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
        onPointerMove={(e) => { const d = drag.current; if (d) setPct(clampSplit(((e.clientX - d.grab - d.r.left) / d.r.width) * 100)); }}
        onPointerUp={() => { drag.current = null; save(pct); }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -2, ArrowRight: 2 }[e.key];
          if (step) { e.preventDefault(); save(clampSplit(pct + step)); }
        }} />
      <div className="fullpane">{right}</div>
    </div>
  );
}
