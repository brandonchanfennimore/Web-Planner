// Range total, need vs want, per type, per-day heat, purchases (edit / delete / undo), add form.
import { useState } from 'react';
import { act, useData } from '../api.js';
import Module, { dayKey, Range } from '../Module.jsx';
import { shade } from './Habits.jsx';

const $ = (cents) => `$${(cents / 100).toFixed(2)}`;
const DAY = 24 * 60 * 60 * 1000;

export default function Spending(props) {
  const [range, setRange] = useState('month');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const { data, offline } = useData(`/spending?range=${range}`);
  const shown = props.full ? data?.purchases : data?.purchases.slice(0, 5);
  const biggest = Math.max(0, ...Object.values(data?.perDay ?? {}));

  return (
    <Module title="Spending" {...props} offline={offline && !data} loading={!data}
      actions={<>
        <Range value={range} options={['day', 'week', 'month', 'year']} onChange={setRange} />
        <button className="icon" onClick={() => setAdding((a) => !a)} aria-label="Add a purchase" aria-expanded={adding}>＋</button>
      </>}>
      {data && <>
        {adding && <SpendForm types={data.types} onDone={() => setAdding(false)} />}
        <p className="total">{$(data.total)} <span className="muted small">{data.label}</span></p>
        <p className="small">need <b>{$(data.need)}</b> · want <b>{$(data.want)}</b></p>
        {range !== 'day' && data.total > 0 && <Heat range={range} perDay={data.perDay} full={biggest} />}
        <p className="small types">
          {Object.entries(data.perType).sort((a, b) => b[1] - a[1]).map(([t, c]) => (
            <span key={t}>{data.types[t] ?? '📦'} {t} {$(c)}</span>
          ))}
        </p>
        <div className="row-between">
          <h3 className="small muted">{props.full ? 'All purchases' : 'Recent'}</h3>
          <button className="small" onClick={() => act('/spending/undo')}>Undo last</button>
        </div>
        {shown.length === 0 && <p className="muted">Nothing logged.</p>}
        <ul className="purchases">
          {shown.map((p) => editing === p.id
            ? <li key={p.id}><SpendForm types={data.types} edit={p} onDone={() => setEditing(null)} /></li>
            : (
              <li key={p.id} className="purchase">
                <span>{data.types[p.type] ?? '📦'} {p.item}</span>
                <span className="muted small">{p.day.slice(5).replace('-', '/')} · {p.need ? 'need' : 'want'}</span>
                <b>{$(p.cents)}</b>
                <button className="icon" onClick={() => setEditing(p.id)} aria-label={`Edit ${p.item}`}>✎</button>
                <button className="icon" onClick={() => confirm(`Delete ${p.item} ${$(p.cents)}?`) && act(`/spending/${p.id}`, 'DELETE')} aria-label={`Delete ${p.item}`}>×</button>
              </li>
            ))}
        </ul>
      </>}
    </Module>
  );
}

// Per-day spend, darkest = biggest day in the range
function Heat({ range, perDay, full }) {
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const first = range === 'week' ? new Date(today.getTime() - 6 * DAY)
    : range === 'month' ? new Date(today.getFullYear(), today.getMonth(), 1, 12)
    : new Date(today.getTime() - (today.getDay() + 51 * 7) * DAY);
  const days = [];
  for (let d = first; d <= today; d = new Date(d.getTime() + DAY)) days.push(dayKey(d));
  return (
    <div className={`squares ${range === 'year' ? 'year' : ''}`} role="img" aria-label={`Biggest day ${$(full)}`}
      ref={range === 'year' ? (el) => { if (el) el.scrollLeft = el.scrollWidth; } : undefined}>
      {range === 'year' && Array.from({ length: first.getDay() }, (_, i) => <span key={`pad${i}`} className="sq empty" />)}
      {days.map((k) => <span key={k} className={`sq s${shade(perDay[k] ?? 0, full)}`} title={`${k}: ${$(perDay[k] ?? 0)}`} />)}
    </div>
  );
}

// Add (no edit) or change one purchase (edit = the purchase). Price in dollars, like /spend add.
function SpendForm({ types, edit, onDone }) {
  const [f, setF] = useState(edit
    ? { item: edit.item, price: (edit.cents / 100).toFixed(2), type: edit.type, need: edit.need ? 'need' : 'want', date: '' }
    : { item: '', price: '', type: 'other', need: 'need', date: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    const body = { item: f.item, price: Number(f.price), type: f.type, need: f.need, date: f.date || undefined };
    if (await (edit ? act(`/spending/${edit.id}`, 'PATCH', body) : act('/spending', 'POST', body))) onDone();
  }
  return (
    <form className="form" onSubmit={submit}>
      <input required placeholder="Item" aria-label="Item" value={f.item} onChange={set('item')} />
      <input required type="number" inputMode="decimal" step="0.01" min="0" placeholder="Price" aria-label="Price" value={f.price} onChange={set('price')} />
      <select value={f.type} onChange={set('type')} aria-label="Type">
        {Object.entries(types).map(([t, emoji]) => <option key={t} value={t}>{emoji} {t}</option>)}
      </select>
      <select value={f.need} onChange={set('need')} aria-label="Need or want"><option>need</option><option>want</option></select>
      <input placeholder={edit ? `Date (${edit.day.slice(5).replace('-', '/')})` : 'Date (today)'} aria-label="Date" value={f.date} onChange={set('date')} />
      <button>{edit ? 'Save' : 'Add'}</button>
      {edit && <button type="button" onClick={onDone}>Cancel</button>}
    </form>
  );
}
