// One row per habit: GitHub-style squares (shade = count / goal), streak, today's count, +1.
import { useState } from 'react';

// Year grid is wider than the module: start scrolled to the end, so today is in view
const toEnd = (el) => { if (el) el.scrollLeft = el.scrollWidth; };
import { act, useData } from '../api.js';
import Module, { dayKey, Range } from '../Module.jsx';

const DAY = 24 * 60 * 60 * 1000;
const enc = encodeURIComponent;

// Days shown for a range, oldest first (same starts as the bot's rangeStart)
function rangeDays(range, now = new Date()) {
  const today = new Date(now); today.setHours(12, 0, 0, 0);
  const first = range === 'week' ? new Date(today.getTime() - 6 * DAY)
    : range === 'month' ? new Date(today.getFullYear(), today.getMonth(), 1, 12)
    : new Date(today.getTime() - (today.getDay() + 51 * 7) * DAY); // 52 weeks, starting on a Sunday
  const out = [];
  for (let d = first; d <= today; d = new Date(d.getTime() + DAY)) out.push(new Date(d));
  return out;
}
export const shade = (n, full) => (n > 0 ? Math.min(4, Math.ceil((n / full) * 4)) : 0); // 0..4, like the bot's ·░▒▓█

export default function Habits(props) {
  const [range, setRange] = useState('month');
  const { data, offline } = useData(`/habits?range=${range}`);
  const days = rangeDays(range);
  const today = dayKey(new Date());

  async function addHabit() {
    const name = prompt('New habit name?');
    if (!name) return;
    const goal = Number(prompt('Daily goal (times per day)?', '1')) || 1;
    await act('/habits', 'POST', { name, goal: Math.round(goal) });
  }
  const log = (name) => act(`/habits/${enc(name)}/log`, 'POST', {});

  return (
    <Module title="Habits" {...props} offline={offline && !data} loading={!data}
      actions={<>
        <Range value={range} options={['week', 'month', 'year']} onChange={setRange} />
        <button className="icon" onClick={addHabit} aria-label="Add a habit">＋</button>
      </>}>
      {data?.habits.length === 0 && <p className="muted">No habits yet. Add one with ＋.</p>}
      <ul className="habits">
        {data?.habits.map((h) => (
          <li key={h.name} className="habit">
            <span className="habit-name">{h.name}</span>
            <div ref={range === 'year' ? toEnd : undefined} className={`squares ${range}`} role="img" aria-label={`${h.name}: ${days.filter((d) => (h.days[dayKey(d)] ?? 0) >= h.goal).length} of ${days.length} days met`}>
              {range === 'year' && Array.from({ length: days[0].getDay() }, (_, i) => <span key={`pad${i}`} className="sq empty" />)}
              {days.map((d) => {
                const k = dayKey(d);
                const n = h.days[k] ?? 0;
                return k === today
                  ? <button key={k} className={`sq s${shade(n, h.goal)} today`} onClick={() => log(h.name)} title={`Today: ${n}/${h.goal}. Click to add 1.`} aria-label={`Log ${h.name} for today`} />
                  : <span key={k} className={`sq s${shade(n, h.goal)}`} title={`${k}: ${n}`} />;
              })}
            </div>
            <span className="habit-stats">
              <span title="Day streak">🔥 {h.streak}</span>
              <span className="muted small">{h.today}{h.goal > 1 ? `/${h.goal}` : ''} today</span>
              <button className="plus" onClick={() => log(h.name)} aria-label={`Add 1 to ${h.name}`}>+1</button>
            </span>
          </li>
        ))}
      </ul>
    </Module>
  );
}
