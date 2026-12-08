// What the 8 AM #everything digest shows, live: unfinished tasks and events, grouped by day.
import { useState } from 'react';
import { RiAddLine } from '@remixicon/react';
import { Calendar, Hammer, MoreHorizontal, NotebookPen } from 'kubai-icons-react/line';
import { Button } from '@/components/base/buttons/button';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Dropdown, DropdownItem, DropdownPopover, DropdownTrigger } from '@/components/base/dropdown/dropdown';
import { Input } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { act, useData } from '../api.js';
import Module from '../Module.jsx';

const TYPES = ['assignment', 'exam', 'quiz', 'project', 'task', 'event'];
// Type marks before a title; assignments (the usual case) and events (calendar in the check column) get none
const ICON = { exam: NotebookPen, project: Hammer, quiz: '❓', task: '✅' }; // quiz and task keep their emojis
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
      actions={<IconButton icon={RiAddLine} onClick={() => setAdding((a) => !a)} aria-label="Add a task or event" aria-expanded={adding} />}>
      {adding && <AddItem onDone={() => setAdding(false)} />}
      <p className="text-caption-1-regular text-text-tertiary">Next {days} days</p>
      {groups.length === 0 && <p className="text-body-regular text-text-secondary">Nothing due</p>}
      {groups.map((g) => (
        <div key={g.label} className="day">
          <h3>{g.label}</h3>
          <ul>{g.items.map((it, i) => <Row key={it.ref} item={it} i={i} />)}</ul>
        </div>
      ))}
    </Module>
  );
}

export function Row({ item, i }) {
  const time = new Date(item.due).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const isEvent = item.type === 'event';
  const Mark = ICON[item.type];
  const [editing, setEditing] = useState(false);
  return (
    <>
    <li className="item" style={{ '--i': i }}>
      {isEvent
        ? <Calendar className="mt-0.5 size-4 shrink-0 text-foreground-icon-tertiary" />
        : <Checkbox size="sm" className="mt-0.5" aria-label={`Done: ${item.title}`} onChange={(on) => on && act(`/items/${enc(item.ref)}/done`)} />}
      <span className="item-text">
        <span className="text-body-medium text-text-primary">{typeof Mark === 'string' ? `${Mark} ` : Mark && <><Mark className="ico" /> </>}{item.title}</span>
        <span className="text-caption-1-regular text-text-tertiary"> {time}{item.course ? ` · ${item.course}` : ''}{item.location ? ` · ${item.location}` : ''}</span>
      </span>
      <Dropdown>
        <DropdownTrigger aria-label={`More for ${item.title}`} className="row-menu">
          <MoreHorizontal aria-hidden className="size-4" />
        </DropdownTrigger>
        <DropdownPopover aria-label={`Actions for ${item.title}`} placement="bottom end" variant="compact" className="w-40">
          <DropdownItem onSelect={() => setEditing(true)}>Edit</DropdownItem>
          {!isEvent && <DropdownItem onSelect={() => act(`/items/${enc(item.ref)}/abandon`)}>Abandon</DropdownItem>}
          <DropdownItem onSelect={() => confirm(`Delete "${item.title}"?`) && act(`/items/${enc(item.ref)}`, 'DELETE')}>Delete</DropdownItem>
        </DropdownPopover>
      </Dropdown>
    </li>
    {editing && <li><EditItem item={item} onDone={() => setEditing(false)} /></li>}
    </>
  );
}

// Same fields as AddItem, filled in. Date/time go as M/D/YYYY and H:MM, the forms the bot's parseWhen reads.
function EditItem({ item, onDone }) {
  const d = new Date(item.due);
  const isEvent = item.type === 'event';
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    title: item.title, date: `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`,
    time: `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`, course: item.course ?? '', location: item.location ?? '',
  });
  const set = (k) => (v) => setF((f) => ({ ...f, [k]: v }));
  async function submit(e) {
    e.preventDefault();
    const { course, location, ...body } = f;
    setBusy(true); // one save at a time
    if (await act(`/items/${enc(item.ref)}`, 'PATCH', isEvent ? { ...body, location } : { ...body, course })) onDone();
    else setBusy(false);
  }
  return (
    <form className="form" onSubmit={submit}>
      <Input size="small" isRequired label="Title" value={f.title} onChange={set('title')} />
      <Input size="small" isRequired label="Date" placeholder="12/4" value={f.date} onChange={set('date')} />
      <Input size="small" label="Time" placeholder="11:59pm" value={f.time} onChange={set('time')} />
      {isEvent
        ? <Input size="small" label="Location" placeholder="Optional" value={f.location} onChange={set('location')} />
        : <Input size="small" label="Course" placeholder="Optional" value={f.course} onChange={set('course')} />}
      <Button type="submit" size="small" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
      <Button type="button" size="small" variant="secondary" onClick={onDone}>Cancel</Button>
    </form>
  );
}

function AddItem({ onDone }) {
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ type: 'assignment', title: '', date: '', time: '', course: '', location: '' });
  const set = (k) => (v) => setF((f) => ({ ...f, [k]: v }));
  async function submit(e) {
    e.preventDefault();
    const body = { type: f.type, title: f.title, date: f.date, time: f.time || undefined };
    if (f.type === 'event') body.location = f.location || undefined;
    else body.course = f.course || undefined;
    setBusy(true); // one add at a time: a double click must not add twice
    if (await act('/items', 'POST', body)) onDone();
    else setBusy(false);
  }
  return (
    <form className="form" onSubmit={submit}>
      <Select size="sm" label="Type" selectedKey={f.type} onSelectionChange={set('type')} className="capitalize">
        {TYPES.map((t) => <SelectItem key={t} id={t} textValue={t}><span className="capitalize">{t}</span></SelectItem>)}
      </Select>
      <Input size="small" isRequired label="Title" placeholder="Read chapter 4" value={f.title} onChange={set('title')} />
      <Input size="small" isRequired label="Date" placeholder="12/4" value={f.date} onChange={set('date')} />
      <Input size="small" label="Time" placeholder={f.type === 'event' ? '3pm' : '11:59pm'} value={f.time} onChange={set('time')} />
      {f.type === 'event'
        ? <Input size="small" label="Location" placeholder="Optional" value={f.location} onChange={set('location')} />
        : <Input size="small" label="Course" placeholder="Optional" value={f.course} onChange={set('course')} />}
      <Button type="submit" size="small" disabled={busy}>{busy ? 'Adding…' : `Add ${f.type}`}</Button>
    </form>
  );
}
