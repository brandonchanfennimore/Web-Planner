// One row per habit: name + streak, rounded day squares (shade = count / goal, × = missed) and a -1 | today | +1 stepper.
import { useEffect, useRef, useState } from 'react';

// Year grid is wider than the module: start scrolled to the end, so today is in view
const toEnd = (el) => { if (el) el.scrollLeft = el.scrollWidth; };
import { RiAddLine } from '@remixicon/react';
import { IconButton } from '@/components/base/buttons/icon-button';
import { act, api, toast, useData } from '../api.js';
import Module, { dayKey, Range } from '../Module.jsx';

const DAY = 24 * 60 * 60 * 1000;
const enc = encodeURIComponent;

// Days shown for a range, oldest first (same starts as the bot's rangeStart)
export function rangeDays(range, now = new Date()) {
  const today = new Date(now); today.setHours(12, 0, 0, 0);
  const first = range === 'week' ? new Date(today.getTime() - 6 * DAY)
    : range === 'month' ? new Date(today.getFullYear(), today.getMonth(), 1, 12)
    : new Date(today.getTime() - (today.getDay() + 51 * 7) * DAY); // 52 weeks, starting on a Sunday
  const out = [];
  for (let d = first; d <= today; d = new Date(d.getTime() + DAY)) out.push(new Date(d));
  return out;
}
export const shade = (n, full) => (n > 0 ? Math.min(4, Math.ceil((n / full) * 4)) : 0); // 0..4, like the bot's ·░▒▓█

// Column-major placement: fill the first column top to bottom, then the next (the eye scans columns, not rows)
const colStyle = (i, n, cols) => {
  const per = Math.ceil(n / cols);
  return { gridColumn: `${Math.floor(i / per) * 3 + 1} / span 3`, gridRow: (i % per) + 2 }; // row 1: weekday letters
};

export default function Habits(props) {
  const [range, setRange] = useState('month');
  const { data, offline } = useData(`/habits?range=${range}`);
  const days = rangeDays(range);
  const today = dayKey(new Date());
  // Last count shown per habit, so a change rolls the number up (+1) or down (-1) instead of jumping
  const shown = useRef({});
  useEffect(() => { for (const h of data?.habits ?? []) shown.current[h.name] = h.today; }, [data]);
  const roll = (h) => (shown.current[h.name] == null || shown.current[h.name] === h.today ? '' : h.today > shown.current[h.name] ? 'roll up' : 'roll down');

  // A wide module packs habits into side-by-side columns (each habit stays one unit: name, squares, stepper)
  // instead of stretching one row across empty space. Year view stays one column: its strip is already wide.
  const list = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!list.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(list.current);
    return () => ro.disconnect();
  }, [data]);
  const unit = 140 + days.length * (range === 'week' ? 31 : 21) + 120; // name + squares (size + gap, see .squares in styles.css) + stepper and gaps
  const cols = range === 'year' ? 1 : Math.max(1, Math.min(3, data?.habits.length ?? 1, Math.floor((width + 24) / (unit + 24))));
  const n = data?.habits.length ?? 0;
  const per = Math.ceil(n / cols);

  async function addHabit() {
    const name = prompt('New habit name?');
    if (!name) return;
    const goal = Number(prompt('Daily goal (times per day)?', '1')) || 1;
    await act('/habits', 'POST', { name, goal: Math.round(goal) });
  }
  // Quiet: the count in the stepper is the feedback, so only errors get a toast
  const log = (name, amount = 1) => api(`/habits/${enc(name)}/log`, { method: 'POST', body: { amount } })
    .catch((err) => toast(err.message === 'offline' ? 'PC offline. Nothing changed.' : err.message, true));

  return (
    <Module title="Habits" {...props} offline={offline && !data} loading={!data}
      actions={<>
        <Range value={range} options={['week', 'month', 'year']} onChange={setRange} />
        <IconButton icon={RiAddLine} onClick={addHabit} aria-label="Add a habit" />
      </>}>
      {data?.habits.length === 0 && <p className="text-body-regular text-text-secondary">No habits yet. Add one with +.</p>}
      <ul ref={list} className={`habit-list${cols > 1 ? ' multi' : ''}`} style={{ '--cols': cols }}>
        {/* weekday letters over the squares, one header per column of habits; today's is bold */}
        {range !== 'year' && n > 0 && Array.from({ length: Math.ceil(n / per) }, (_, c) => (
          <li key={`head${c}`} aria-hidden="true" className={`squares days ${range}`} style={{ gridColumn: c * 3 + 2, gridRow: 1 }}>
            {days.map((d) => <span key={dayKey(d)} className={dayKey(d) === today ? 'today' : undefined}>{'SMTWTFS'[d.getDay()]}</span>)}
          </li>
        ))}
        {data?.habits.map((h, i) => (
          <li key={h.name} className="habit" style={cols > 1 ? colStyle(i, n, cols) : undefined}>
            <span className="habit-name">
              <span className="text-body-semibold text-text-primary">{h.name}</span>
              <span className="text-caption-1-regular text-text-secondary">{h.streak}d streak</span>
            </span>
            <div ref={range === 'year' ? toEnd : undefined} className={`squares ${range}`} role="img" aria-label={`${h.name}: ${days.filter((d) => (h.days[dayKey(d)] ?? 0) >= h.goal).length} of ${days.length} days met`}>
              {range === 'year' && Array.from({ length: days[0].getDay() }, (_, i) => <span key={`pad${i}`} className="sq empty" />)}
              {days.map((d) => {
                const k = dayKey(d);
                const n = h.days[k] ?? 0;
                return k === today
                  ? <button key={k} className={`sq s${shade(n, h.goal)} today`} onClick={() => log(h.name)} title={`Today: ${n}/${h.goal}. Click to add 1.`} aria-label={`Log ${h.name} for today`} />
                  : <span key={k} className={`sq s${shade(n, h.goal)}${n === 0 && range !== 'year' ? ' miss' : ''}`} title={`${k}: ${n}`} />;
              })}
            </div>
            <span className="stepper" role="group" aria-label={`${h.name} today`}>
              <button onClick={() => log(h.name, -1)} disabled={h.today === 0} aria-label={`Take 1 off ${h.name}`}>-1</button>
              <span className="count" title={h.goal > 1 ? `Goal: ${h.goal} a day` : undefined}><span key={h.today} className={roll(h)}>{h.today}</span></span>
              <button onClick={() => log(h.name)} aria-label={`Add 1 to ${h.name}`}>+1</button>
            </span>
          </li>
        ))}
      </ul>
    </Module>
  );
}
