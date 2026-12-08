// Free layout on an invisible COLS x ROWS grid. Drag a module by its grip: it floats over the others, and the ones
// under it make room live (swap, or scoot to the nearest free spot), like icons on a phone home screen. Drag an edge to resize: touching neighbours give way like a split-screen
// divider. Arrow keys work on grip and edges. Modules never overlap; nothing fills gaps. Saved in localStorage.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export const IDS = ['digest', 'calendar', 'habits', 'spending', 'sleep', 'usg', 'coursework'];
const COLS = 16, ROWS = 12;
const DEFAULT_SIZE = { digest: [4, 8], calendar: [6, 8], habits: [12, 4], spending: [4, 4], sleep: [4, 4], usg: [4, 4], coursework: [4, 4] };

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

// Layout l0 with id's edge moved d cells. Only id resizes: modules in its way are pushed (shrunk), the rest stay
// put. Nobody below 1 cell. null if impossible.
export function resizeEdge(l0, id, edge, d) {
  const axis = edge === 'l' || edge === 'r' ? 'x' : 'y';
  const max = (axis === 'x' ? COLS : Math.max(ROWS, ...Object.values(l0).map((r) => r.y + r.h - 1))) + 1; // exclusive end
  const R = Object.fromEntries(Object.entries(l0).map(([o, r]) => [o, along(r, axis)]));
  const endOf = (B) => B.p + B.s;
  const cross = (a, b) => a.q < b.q + b.t && b.q < a.q + a.t;
  const far = edge === 'r' || edge === 'b';
  const at = far ? endOf(R[id]) : R[id].p;
  const before = new Set(far ? [id] : []), after = new Set(far ? [] : [id]); // id ends / starts on the moving line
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

// Damped spring (damping ratio 0.5: ~16% overshoot, settled by the end) sampled into a CSS linear() easing.
// BOUNCE never goes past the end, it recoils off it, so a module that grows squashes back from its new edge
// instead of swelling over its neighbour. Softer than SPRING: more damping (0.65) and the overshoot folded back
// at half strength, so it gives one gentle ~3% dip instead of bouncing.
const springAt = (t, z = 0.5, w = 4.6 / z, wd = w * Math.sqrt(1 - z * z)) => 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
const easing = (f) => `linear(${Array.from({ length: 41 }, (_, i) => (i === 40 ? 1 : f(i / 40).toFixed(3))).join(', ')})`;
const SPRING = easing((t) => springAt(t));
const BOUNCE = easing((t) => { const v = springAt(t, 0.65); return v > 1 ? 1 - (v - 1) / 2 : v; });
// GLIDE, for moves and slides: a critically damped spring. It eases in softly and never overshoots or falls
// short, so a sliding module never runs into, or leaves a gap beside, the one next to it.
const GLIDE = easing((t) => 1 - (1 + 7.4 * t) * Math.exp(-7.4 * t));
// ARRIVE, for a slide that runs into a neighbour: it speeds up and is still moving when it reaches its slot
// (end slope 1.6), so stopping there reads as a hit. Never passes 1: the module never overlaps the neighbour.
const ARRIVE = 'cubic-bezier(0.45, 0, 0.75, 0.6)';
const HIT_MS = 360;
// Side the move heads to (old minus new position: positive dx means it moved left), or null if it barely moved
const heading = (dx, dy) => (Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'left' : dx < 0 ? 'right' : null) : (dy > 0 ? 'top' : 'bottom'));
// A module sits right against rect r on that side: touching within the grid gap, and overlapping it lengthwise
function bumps(r, side, others) {
  const near = (gap) => gap >= -2 && gap < 32;
  return others.some((o) => (side === 'left' || side === 'right'
    ? o.top < r.bottom && r.top < o.bottom && near(side === 'left' ? r.left - o.right : o.left - r.right)
    : o.left < r.right && r.left < o.right && near(side === 'top' ? r.top - o.bottom : o.top - r.bottom)));
}
// The hit, like the resize recoil: the module presses ~5% into the neighbour it ran into (its front edge stays
// against it, the back catches up), then springs back out. Only ever smaller, so it never overlaps anything.
function squash(el, side) {
  const origin = { left: 'left center', right: 'right center', top: 'center top', bottom: 'center bottom' }[side];
  const s = side === 'left' || side === 'right' ? '0.95 1' : '1 0.95';
  // quick ease-out into the squash, slower ease-in-out back out of it
  el.animate([{ scale: '1 1', transformOrigin: origin, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' },
    { scale: s, transformOrigin: origin, offset: 0.3, easing: 'cubic-bezier(0.37, 0, 0.63, 1)' },
    { scale: '1 1', transformOrigin: origin }], { duration: 380, delay: HIT_MS });
}
// a is over 3% wider or taller than b: a real resize, not the 1.02 lift a dropped module lands from
const grew = (a, b) => (a.width ?? a.w) > (b.width ?? b.w) * 1.03 || (a.height ?? a.h) > (b.height ?? b.h) * 1.03;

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
// compact (split view, or a window under 1000px): modules just flow in reading order, no moving or resizing.
// Under 1000px the 16 columns get too narrow to read, so modules flow in reading order instead (as in split view)
const NARROW = '(max-width: 999px)';
function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

// A module only re-renders when its own props change, not on every drag step of the board around it
const Slot = memo(function Slot({ id, render, grip }) { return render(id, grip); });

export default function Grid({ hidden, render, compact: split }) {
  const compact = useNarrow() || split;
  const [layout, setLayout] = useState(loadLayout);
  const [float, setFloat] = useState(null); // module being moved: { id, dx, dy, to: target rect, ok }
  const [active, setActive] = useState(null);
  const grid = useRef(null);
  const drag = useRef(null);
  const now = useRef({}); // latest layout and hidden id, read by the (stable) drag handlers
  now.current = { layout, hidden };
  useEffect(() => localStorage.setItem('layout', JSON.stringify(layout)), [layout]);

  // Where each module is drawn this render: during a move, the others show where they'd go if dropped now
  const shown = IDS.filter((id) => id !== hidden).sort((a, b) => layout[a].y - layout[b].y || layout[a].x - layout[b].x);
  const placed = (id) => (float?.ok && float.id !== id ? float.preview[id] : layout[id]);
  const posKey = shown.map((id) => { const r = placed(id); return `${id}:${r.x},${r.y},${r.w},${r.h}`; }).join('|') + `|${float?.id ?? ''}`;

  // Modules that change place or size spring there (FLIP): from where and how big they were drawn last time to
  // now, overshooting a little and settling, like jelly. The dragged one is remembered where it floats (at its
  // 1.02 lift), so on drop it springs from the pointer into its slot.
  // Runs only when a position changes; all writes, then one layout read, then writes (no thrash)
  const last = useRef({});
  useLayoutEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const els = [...grid.current.querySelectorAll('.cell')].filter((el) => el.dataset.id !== float?.id);
    els.forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
    const rects = els.map((el) => el.getBoundingClientRect());
    els.forEach((el, i) => {
      const id = el.dataset.id, r = rects[i], p = last.current[id];
      if (p && !reduce && (p.x !== r.x || p.y !== r.y || p.w !== r.width || p.h !== r.height)) {
        const resized = grew(r, p) || grew(p, r);
        const side = !resized && heading(p.x - r.x, p.y - r.y);
        const hit = side && bumps(r, side, rects.filter((_, j) => j !== i)); // a slide into a neighbour
        el.animate([{ transformOrigin: '0 0', transform: `translate(${p.x - r.x}px, ${p.y - r.y}px) scale(${p.w / r.width}, ${p.h / r.height})` },
          { transformOrigin: '0 0', transform: 'none' }],
          hit ? { duration: HIT_MS, easing: ARRIVE } : { duration: 550, easing: grew(r, p) ? BOUNCE : resized ? SPRING : GLIDE });
        if (hit) squash(el, side);
      }
      last.current[id] = { x: r.x, y: r.y, w: r.width, h: r.height };
    });
  }, [posKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The full-screen module is out of the grid: it neither blocks nor gets pushed
  const visible = (l) => Object.fromEntries(Object.entries(l).filter(([o]) => o !== now.current.hidden));
  const commit = (next) => next && setLayout((l) => ({ ...l, ...next }));

  // Screen readers hear where a module ended up after a move or resize (polite live region below the grid)
  const [said, setSaid] = useState('');
  const say = (id, next) => { const r = next?.[id]; if (r) setSaid(`${id}: column ${r.x}, row ${r.y}, ${r.w} by ${r.h}.`); };

  // One drag at a time, by the pointer that started it: a second finger is ignored, never jumps the module.
  function begin(e, id, mode) {
    if (drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const cs = getComputedStyle(grid.current);
    drag.current = {
      id, mode, pid: e.pointerId, el: e.currentTarget,
      sx: e.clientX, sy: e.clientY, l0: visible(now.current.layout),
      col: parseFloat(cs.gridTemplateColumns) + parseFloat(cs.columnGap), row: parseFloat(cs.gridTemplateRows) + parseFloat(cs.rowGap),
    };
    setActive(id);
  }
  const cells = (e) => { const d = drag.current; return [Math.round((e.clientX - d.sx) / d.col), Math.round((e.clientY - d.sy) / d.row)]; };
  const end = () => { drag.current = null; setActive(null); setFloat(null); };
  const mine = (e) => drag.current && e.pointerId === drag.current.pid;
  // Escape or leaving the window mid-drag: a move lands nowhere, a resize snaps back to where it started
  function cancel() {
    const d = drag.current;
    if (!d) return;
    if (d.mode === 'resize') setLayout((l) => ({ ...l, ...d.l0 }));
    if (d.el.hasPointerCapture?.(d.pid)) d.el.releasePointerCapture(d.pid);
    end();
  }
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && drag.current) cancel(); };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('blur', cancel); window.removeEventListener('keydown', esc); };
  });

  // Grip: the module follows the pointer freely; the outline shows where it lands
  const mover = (id) => ({
    onPointerDown(e) { if (e.button === 0) begin(e, id, 'move'); },
    onPointerMove(e) {
      if (!mine(e)) return;
      const d = drag.current;
      const [cx, cy] = cells(e);
      const next = dropAt(d.l0, id, d.l0[id].x + cx, d.l0[id].y + cy);
      const A = d.l0[id];
      setFloat({ id, dx: e.clientX - d.sx, dy: e.clientY - d.sy, ok: !!next, preview: next,
        to: { ...A, x: clamp(A.x + cx, 1, COLS - A.w + 1), y: clamp(A.y + cy, 1, Math.max(1, ROWS - A.h + 1)) } });
      d.next = next;
    },
    onPointerUp(e) {
      if (!mine(e)) return;
      // the slide-in starts from where it floats now, not from where the drag began
      const r = grid.current.querySelector(`[data-id="${id}"]`).getBoundingClientRect();
      last.current[id] = { x: r.x, y: r.y, w: r.width, h: r.height };
      commit(drag.current.next); say(id, drag.current.next); end();
    },
    onLostPointerCapture(e) { if (mine(e)) end(); },
    onKeyDown(e) {
      const step = ARROWS[e.key];
      if (!step || drag.current) return;
      e.preventDefault();
      const l = visible(now.current.layout);
      const next = dropAt(l, id, l[id].x + step[0], l[id].y + step[1]);
      commit(next);
      say(id, next);
    },
  });

  // Edge: live resize, neighbours give way
  const sizer = (id, edge) => ({
    onPointerDown(e) { if (e.button === 0) begin(e, id, 'resize'); },
    onPointerMove(e) {
      if (!mine(e)) return;
      const d = drag.current;
      const [cx, cy] = cells(e);
      d.next = resizeEdge(d.l0, id, edge, edge === 'l' || edge === 'r' ? cx : cy) ?? d.next;
      commit(d.next);
    },
    onPointerUp(e) { if (!mine(e)) return; say(id, drag.current.next); end(); },
    onLostPointerCapture(e) { if (mine(e)) end(); },
    onKeyDown(e) {
      const step = ARROWS[e.key];
      const n = step && ((edge === 'l' || edge === 'r') ? step[0] : step[1]);
      if (!n || drag.current) return;
      e.preventDefault();
      const next = resizeEdge(visible(now.current.layout), id, edge, n);
      commit(next);
      say(id, next);
    },
  });

  // Built once: they read state through refs, so module props stay identical between drag steps
  const handlers = useMemo(() => Object.fromEntries(IDS.map((id) => [id, {
    move: mover(id), ...Object.fromEntries(Object.keys(EDGES).map((e) => [e, sizer(id, e)])),
  }])), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main ref={grid} className={`grid${compact ? ' compact' : ''}${active ? ' moving' : ''}`}>
      {shown.map((id) => {
        const f = float?.id === id ? float : null;
        const r = placed(id);
        return (
          <div key={id} data-id={id} className={`cell ${id}${active === id ? ' dragging' : ''}`}
            style={{ '--x': r.x, '--y': r.y, '--w': r.w, '--h': r.h, transform: f ? `translate(${f.dx}px, ${f.dy}px) scale(1.02)` : undefined, zIndex: f ? 10 : undefined }}>
            <Slot id={id} render={render} grip={compact ? undefined : handlers[id].move} />
            {!compact && Object.entries(EDGES).map(([edge, name]) => (
              <button key={edge} className={`edge ${edge}`} tabIndex={edge === 'l' || edge === 't' ? -1 : undefined} aria-label={`Resize ${id} from the ${name} edge (${r.w} by ${r.h}). Arrow keys move it.`} {...handlers[id][edge]} />
            ))}
          </div>
        );
      })}
      <p className="sr-only" aria-live="polite">{said}</p>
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
