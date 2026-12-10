// Range total, need vs want, per type, per-day heat, purchases (edit / delete / undo), add form.
import { useState } from 'react';
import { RiAddLine } from '@remixicon/react';
import { BookOpen, Burger, Car, Gamepad, Gift, Home, Laptop, Lightbulb, Package, Pencil, Pill, Plane, Repeat, Shirt, ShoppingCart, SprayCan, Trash, Undo } from 'kubai-icons-react/line';

// Website marks for the bot's spending types (the bot keeps its emojis in Discord)
const TYPE_ICON = { grocery: ShoppingCart, dining: Burger, transport: Car, rent: Home, utility: Lightbulb, subscription: Repeat, tech: Laptop,
  school: BookOpen, health: Pill, clothing: Shirt, entertainment: Gamepad, personal: SprayCan, gift: Gift, travel: Plane, other: Package };
const TypeIcon = ({ type }) => { const I = TYPE_ICON[type] ?? Package; return <I className="ico" />; };
import { Button } from '@/components/base/buttons/button';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Input } from '@/components/base/input/input';
import { NumberField } from '@/components/base/number-field/number-field';
import { Select, SelectItem } from '@/components/base/select/select';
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
  const all = props.full || range !== 'year'; // day/week/month list every purchase; year only the latest 5 unless full screen
  const shown = all ? data?.purchases : data?.purchases.slice(0, 5);
  const biggest = Math.max(0, ...Object.values(data?.perDay ?? {}));

  return (
    <Module title="Spending" {...props} offline={offline && !data} loading={!data}
      controls={<Range value={range} options={['day', 'week', 'month', 'year']} onChange={setRange} />}
      actions={<>
        <IconButton icon={RiAddLine} onClick={() => setAdding((a) => !a)} aria-label="Add a purchase" aria-expanded={adding} />
      </>}>
      {data && <>
        {adding && <SpendForm types={data.types} onDone={() => setAdding(false)} />}
        <p className="total">{$(data.total)} <span className="text-body-regular text-text-tertiary">{data.label}</span></p>
        <p className="text-body-2-regular text-text-secondary">need <b className="text-text-primary">{$(data.need)}</b> · want <b className="text-text-primary">{$(data.want)}</b></p>
        {range !== 'day' && data.total > 0 && <Heat range={range} perDay={data.perDay} full={biggest} />}
        <p className="types text-body-2-regular text-text-secondary">
          {Object.entries(data.perType).sort((a, b) => b[1] - a[1]).map(([t, c]) => (
            <span key={t}><TypeIcon type={t} /> {t} {$(c)}</span>
          ))}
        </p>
        <div className="row-between">
          <h3 className="text-caption-1-semibold text-text-tertiary">{all ? `All purchases (${shown.length})` : 'Recent'}</h3>
          <Button variant="secondary" size="xs" leadingIcon={Undo} onClick={() => act('/spending/undo')}>Undo last</Button>
        </div>
        {shown.length === 0 && <p className="text-body-regular text-text-secondary">Nothing logged.</p>}
        <ul className="purchases">
          {shown.map((p, i) => editing === p.id
            ? <li key={p.id}><SpendForm types={data.types} edit={p} onDone={() => setEditing(null)} /></li>
            : (
              <li key={p.id} className="purchase" style={{ '--i': i }}>
                <span className="text-body-regular text-text-primary"><TypeIcon type={p.type} /> {p.item}</span>
                <span className="text-caption-1-regular text-text-tertiary">{p.day.slice(5).replace('-', '/')} · {p.need ? 'need' : 'want'}</span>
                <b className="text-body-medium text-text-primary tabular-nums">{$(p.cents)}</b>
                <button type="button" className="row-action" onClick={() => setEditing(p.id)} aria-label={`Edit ${p.item}`}><Pencil aria-hidden className="size-4" /></button>
                <button type="button" className="row-action" onClick={() => confirm(`Delete ${p.item} ${$(p.cents)}?`) && act(`/spending/${p.id}`, 'DELETE')} aria-label={`Delete ${p.item}`}><Trash aria-hidden className="size-4" /></button>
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
    <div className={`squares heat ${range === 'year' ? 'year' : ''}`} role="img" aria-label={`Biggest day ${$(full)}`}
      ref={range === 'year' ? (el) => { if (el) el.scrollLeft = el.scrollWidth; } : undefined}>
      {range === 'year' && Array.from({ length: first.getDay() }, (_, i) => <span key={`pad${i}`} className="sq empty" />)}
      {days.map((k) => <span key={k} className={`sq s${shade(perDay[k] ?? 0, full)}`} title={`${k}: ${$(perDay[k] ?? 0)}`} />)}
    </div>
  );
}

// Add (no edit) or change one purchase (edit = the purchase). Price in dollars, like /spend add.
function SpendForm({ types, edit, onDone }) {
  const [f, setF] = useState(edit
    ? { item: edit.item, price: edit.cents / 100, type: edit.type, need: edit.need ? 'need' : 'want', date: '' }
    : { item: '', price: NaN, type: 'other', need: 'need', date: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((f) => ({ ...f, [k]: v }));
  async function submit(e) {
    e.preventDefault();
    const body = { item: f.item, price: f.price, type: f.type, need: f.need, date: f.date || undefined };
    setBusy(true); // one save at a time
    if (await (edit ? act(`/spending/${edit.id}`, 'PATCH', body) : act('/spending', 'POST', body))) onDone();
    else setBusy(false);
  }
  return (
    <form className="form" onSubmit={submit}>
      <Input size="small" isRequired label="Item" placeholder="Coffee" value={f.item} onChange={set('item')} />
      <NumberField size="small" isRequired hideSteppers label="Price" placeholder="$0.00" minValue={0} value={f.price} onChange={set('price')}
        formatOptions={{ style: 'currency', currency: 'USD' }} />
      <Select size="sm" label="Type" selectedKey={f.type} onSelectionChange={set('type')}>
        {Object.keys(types).map((t) => <SelectItem key={t} id={t} textValue={t}><TypeIcon type={t} /> {t}</SelectItem>)}
      </Select>
      <Select size="sm" label="Need or want" selectedKey={f.need} onSelectionChange={set('need')}>
        <SelectItem id="need" textValue="need">need</SelectItem>
        <SelectItem id="want" textValue="want">want</SelectItem>
      </Select>
      <Input size="small" label="Date" placeholder={edit ? edit.day.slice(5).replace('-', '/') : 'Today'} value={f.date} onChange={set('date')} />
      <Button type="submit" size="small" disabled={busy}>{busy ? 'Saving…' : edit ? 'Save changes' : 'Add purchase'}</Button>
      {edit && <Button variant="secondary" size="small" onClick={onDone}>Cancel</Button>}
    </form>
  );
}
