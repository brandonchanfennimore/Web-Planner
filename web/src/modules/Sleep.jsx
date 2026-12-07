// Hours slept per night (stored on the day you woke up), drawn as a line over the range. Gaps = nights not logged.
import { useEffect, useRef, useState } from 'react';
import { act, useData } from '../api.js';
import Module, { dayKey, Range } from '../Module.jsx';
import { rangeDays } from './Habits.jsx';

const fmt = (h) => `${Math.round(h * 10) / 10}h`;

export default function Sleep(props) {
  const [range, setRange] = useState('week');
  const [hours, setHours] = useState('');
  const [date, setDate] = useState('');
  const { data, offline } = useData(`/sleep?range=${range}`);
  const days = rangeDays(range).map(dayKey);
  const logged = days.map((k) => data?.days[k]).filter((h) => h != null);
  const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : null;
  const lastNight = data?.days[dayKey(new Date())];

  async function submit(e) {
    e.preventDefault();
    if (await act('/sleep', 'POST', { hours: Number(hours), date: date || undefined })) { setHours(''); setDate(''); }
  }

  return (
    <Module title="Sleep" className="sleep" {...props} offline={offline && !data} loading={!data}
      actions={<Range value={range} options={['week', 'month', 'year']} onChange={setRange} />}>
      {data && <>
        <p className="total">{lastNight != null ? fmt(lastNight) : '–'} <span className="muted small">last night{avg != null && ` · avg ${fmt(avg)}`}</span></p>
        <Chart days={days} values={data.days} />
        <form className="form" onSubmit={submit}>
          <input required type="number" inputMode="decimal" step="0.25" min="0" max="24" placeholder="Hours slept" aria-label="Hours slept" value={hours} onChange={(e) => setHours(e.target.value)} />
          <input placeholder="Woke up (today)" aria-label="Date you woke up" value={date} onChange={(e) => setDate(e.target.value)} />
          <button>Log</button>
        </form>
      </>}
    </Module>
  );
}

// Line over days, y from 0 to at least 10h, dashed guide at 8h. Drawn at the box's real pixel size,
// so it fills the module and the labels keep their size however the module is stretched.
const L = 26, R = 4, T = 6, B = 16;
function Chart({ days, values }) {
  const box = useRef(null);
  const [size, setSize] = useState(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ W: e.contentRect.width, H: e.contentRect.height }));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  return <div ref={box} className="sleep-chart-box">{size && size.W > 0 && size.H > 0 && <Lines {...size} days={days} values={values} />}</div>;
}

function Lines({ W, H, days, values }) {
  const top = Math.max(10, ...days.map((k) => values[k] ?? 0));
  const x = (i) => L + (days.length > 1 ? (i / (days.length - 1)) * (W - L - R) : 0);
  const y = (h) => T + (1 - h / top) * (H - T - B);
  let path = '';
  let pen = false;
  days.forEach((k, i) => {
    if (values[k] == null) { pen = false; return; }
    path += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(values[k]).toFixed(1)}`;
    pen = true;
  });
  const dots = days.length <= 31;
  const label = (k) => k.slice(5).replace('-', '/');
  return (
    <svg className="sleep-chart" width={W} height={H} role="img" aria-label={`Hours slept per night, ${days.filter((k) => values[k] != null).length} of ${days.length} nights logged`}>
      {[0, 4, 8].map((h) => (
        <g key={h}>
          <line x1={L} x2={W - R} y1={y(h)} y2={y(h)} className={h === 8 ? 'guide' : 'grid'} />
          <text x={L - 4} y={y(h) + 3} textAnchor="end">{h}h</text>
        </g>
      ))}
      <text x={L} y={H - 3}>{label(days[0])}</text>
      <text x={W - R} y={H - 3} textAnchor="end">{label(days.at(-1))}</text>
      <path d={path} className="line" />
      {days.map((k, i) => values[k] != null && (
        <circle key={k} cx={x(i)} cy={y(values[k])} r={dots ? 2.5 : 1.2}><title>{`${label(k)}: ${fmt(values[k])}`}</title></circle>
      ))}
    </svg>
  );
}
