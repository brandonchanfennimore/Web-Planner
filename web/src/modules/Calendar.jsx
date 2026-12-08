// Month-style view of the daily digest: every unfinished task, exam, quiz, project and event for the next 6 weeks.
// Click a day to list its items (same rows as the digest: check off, abandon, delete).
import { useState } from 'react';
import { useData } from '../api.js';
import Module, { dayKey } from '../Module.jsx';
import { Row } from './Digest.jsx';
import { cx } from '@/utils/cx';

const WEEKS = 6;
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
// Colour per type; assignments and tasks share the plain one
const COLOR = { exam: 'var(--color-chart-1)', project: 'var(--color-chart-2)', quiz: 'var(--color-chart-3)', event: 'var(--color-chart-4)' };
const LEGEND = [['exam', 'Exam'], ['project', 'Project'], ['quiz', 'Quiz'], ['event', 'Event'], ['assignment', 'Assignment / task']];
const color = (type) => COLOR[type] ?? 'var(--color-foreground-icon-quaternary)';

export default function Calendar(props) {
  const { data, offline } = useData(`/calendar?days=${WEEKS * 7}`);
  const today = new Date();
  const [picked, setPicked] = useState(dayKey(today));

  const byDay = Map.groupBy(data?.items ?? [], (it) => dayKey(new Date(it.due)));
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7)); // this week's Monday
  const cells = Array.from({ length: WEEKS * 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const pickedItems = byDay.get(picked) ?? [];
  const pickedLabel = new Date(`${picked}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

  return (
    <Module title="Calendar" {...props} offline={offline && !data} loading={!data}>
      <div className="cal" role="grid" aria-label="Next 6 weeks">
        {DAYS.map((d) => <span key={d} className="cal-dow text-caption-1-semibold text-text-tertiary" role="columnheader">{d}</span>)}
        {cells.map((d) => {
          const k = dayKey(d), items = byDay.get(k) ?? [], past = k < dayKey(today);
          const max = props.full ? 4 : 5;
          return (
            <button key={k} type="button" role="gridcell" disabled={past} onClick={() => setPicked(k)}
              aria-pressed={k === picked} aria-label={`${d.toDateString()}, ${items.length} due`}
              className={cx('cal-day', k === picked && 'picked', k === dayKey(today) && 'today')}>
              <span className="text-caption-1-regular">{d.getDate() === 1 ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : d.getDate()}</span>
              {props.full
                ? items.slice(0, max).map((it) => <span key={it.ref} className="cal-chip" style={{ '--c': color(it.type) }}>{it.title}</span>)
                : <span className="cal-dots">{items.slice(0, max).map((it) => <i key={it.ref} style={{ background: color(it.type) }} />)}</span>}
              {items.length > max && <span className="text-caption-1-regular text-text-tertiary">+{items.length - max}</span>}
            </button>
          );
        })}
      </div>
      <p className="cal-legend text-caption-1-regular text-text-tertiary">
        {LEGEND.map(([t, label]) => <span key={t}><i style={{ background: color(t) }} />{label}</span>)}
      </p>
      <div className="day">
        <h3>{pickedLabel}</h3>
        {pickedItems.length === 0
          ? <p className="text-body-regular text-text-secondary">Nothing due</p>
          : <ul>{pickedItems.map((it, i) => <Row key={it.ref} item={it} i={i} />)}</ul>}
      </div>
    </Module>
  );
}
