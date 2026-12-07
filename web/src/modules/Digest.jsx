// What the 8 AM #everything digest shows, live: unfinished tasks and events, grouped by day.
import { useState } from 'react';
import { act, useData } from '../api.js';
import Module from '../Module.jsx';

const TYPES = ['assignment', 'exam', 'quiz', 'project', 'task', 'event'];
const ICON = { exam: '📝', project: '🛠️', quiz: '❓', event: '📅', task: '✅', assignment: '📚' };
const enc = encodeURIComponent;

export default function Digest(props) {
  const days = props.full ? 30 : 7;
  const { data, offline } = useData(`/calendar?days=${days}`);
  const [adding, setAdding] = useState(false);

  const groups = [];
  for (const item of data?.items ?? []) {
    const label = new Date(item.due).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1).items.push(item);
  }

  return (
    <Module title="Daily digest" {...props} offline={offline && !data} loading={!data}
      actions={<button className="icon" onClick={() => setAdding((a) => !a)} aria-label="Add a task or event" aria-expanded={adding}>＋</button>}>
      {adding && <AddItem onDone={() => setAdding(false)} />}
      <p className="muted small">Next {days} days</p>
      {groups.length === 0 && <p className="muted">Nothing due 🎉</p>}
      {groups.map((g) => (
        <div key={g.label} className="day">
          <h3>{g.label}</h3>
          <ul>{g.items.map((it) => <Row key={it.ref} item={it} />)}</ul>
        </div>
      ))}
    </Module>
  );
}

function Row({ item }) {
  const [menu, setMenu] = useState(false);
  const time = new Date(item.due).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const isEvent = item.type === 'event';
  return (
    <li className="item">
      {isEvent
        ? <span className="check-spacer" aria-hidden>{ICON.event}</span>
        : <input type="checkbox" aria-label={`Done: ${item.title}`} onChange={() => act(`/items/${enc(item.ref)}/done`)} />}
      <span className="item-text">
        <span className="title">{!isEvent && ICON[item.type] !== ICON.assignment && `${ICON[item.type]} `}{item.title}</span>
        <span className="muted small"> {time}{item.course ? ` · ${item.course}` : ''}{item.location ? ` · ${item.location}` : ''}</span>
      </span>
      <span className="menu">
        <button className="icon" onClick={() => setMenu((m) => !m)} aria-label={`More for ${item.title}`} aria-expanded={menu}>⋯</button>
        {menu && (
          <span className="menu-list" onMouseLeave={() => setMenu(false)}>
            {!isEvent && <button onClick={() => act(`/items/${enc(item.ref)}/abandon`)}>Abandon</button>}
            <button onClick={() => confirm(`Delete "${item.title}"?`) && act(`/items/${enc(item.ref)}`, 'DELETE')}>Delete</button>
          </span>
        )}
      </span>
    </li>
  );
}

function AddItem({ onDone }) {
  const [f, setF] = useState({ type: 'assignment', title: '', date: '', time: '', course: '', location: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    const body = { type: f.type, title: f.title, date: f.date, time: f.time || undefined };
    if (f.type === 'event') body.location = f.location || undefined;
    else body.course = f.course || undefined;
    if (await act('/items', 'POST', body)) onDone();
  }
  return (
    <form className="form" onSubmit={submit}>
      <select value={f.type} onChange={set('type')} aria-label="Type">{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
      <input required placeholder="Title" aria-label="Title" value={f.title} onChange={set('title')} />
      <input required placeholder="Date: 12/4" aria-label="Date" value={f.date} onChange={set('date')} />
      <input placeholder={f.type === 'event' ? 'Time: 3pm' : 'Time: 11:59pm'} aria-label="Time" value={f.time} onChange={set('time')} />
      {f.type === 'event'
        ? <input placeholder="Location" aria-label="Location" value={f.location} onChange={set('location')} />
        : <input placeholder="Course" aria-label="Course" value={f.course} onChange={set('course')} />}
      <button>Add</button>
    </form>
  );
}
