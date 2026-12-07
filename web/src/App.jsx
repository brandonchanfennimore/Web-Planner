import { useEffect, useState } from 'react';
import { api, getToken, toast, useData } from './api.js';
import { parseAsk, renderMarkdown, stripMarkdown } from './text.js';
import Login from './Login.jsx';
import Digest from './modules/Digest.jsx';
import Habits from './modules/Habits.jsx';
import Spending from './modules/Spending.jsx';
import Sleep from './modules/Sleep.jsx';
import Feed from './modules/Feed.jsx';
import Grid, { Split, loadOrder } from './Grid.jsx';
import Settings from './Settings.jsx';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default function App() {
  const [loggedIn, setLoggedIn] = useState(!!getToken());
  useEffect(() => {
    const out = () => setLoggedIn(false);
    window.addEventListener('logout', out);
    return () => window.removeEventListener('logout', out);
  }, []);
  return loggedIn ? <Dashboard /> : <Login onLogin={() => setLoggedIn(true)} />;
}

function Dashboard() {
  // One question per place: usg / coursework show in their feed module, everything in the panel under the bar
  const [asks, setAsks] = useState({});
  const [order, setOrder] = useState(loadOrder);
  const [full, setFull] = useState(null); // id of the module open full screen (right half of a split)

  // One place that knows every module. gripProps come from the grid (drag); the full-screen one has none.
  function renderModule(id, gripProps, isFull = false) {
    const p = { gripProps, full: isFull, onFull: () => setFull(id), onMin: () => setFull(null) };
    if (id === 'digest') return <Digest {...p} />;
    if (id === 'habits') return <Habits {...p} />;
    if (id === 'spending') return <Spending {...p} />;
    if (id === 'sleep') return <Sleep {...p} />;
    if (id === 'usg') return <Feed channel="usg" title="USG chat" pending={asks.usg} {...p} />;
    return <Feed channel="coursework" title="Coursework" pending={asks.coursework} {...p} />;
  }
  const setAsk = (channel, value) => setAsks((a) => ({ ...a, [channel]: value }));

  async function runAsk(input) {
    const { channel, question } = parseAsk(input);
    if (!question) return toast('Type a question.', true);
    setAsk(channel, { question, status: 'running' });
    try {
      const { job } = await api('/ask', { method: 'POST', body: { channel, question } });
      for (;;) {
        await sleep(2000);
        const j = await api(`/ask/${job}`);
        if (j.status === 'running') continue;
        if (j.status === 'error') throw new Error(j.error);
        // The answer is saved in the channel's feed; that module shows it after this reload
        setAsk(channel, channel === 'everything' ? j : null);
        window.dispatchEvent(new Event('refresh'));
        return;
      }
    } catch (err) {
      setAsk(channel, null);
      toast(err.message === 'offline' ? 'PC offline. Ask again when it is on.' : `Ask failed: ${err.message}`, true);
    }
  }

  return (
    <div className="page">
      <header>
        <div className="now"><Clock /><Weather /></div>
        <AskBar onAsk={runAsk} answer={asks.everything} onClose={() => setAsk('everything', null)} />
        <WhatsAppStatus />
        <Settings />
      </header>
      {full
        ? <Split left={<Grid order={order} hidden={full} onOrder={setOrder} render={renderModule} compact />} right={renderModule(full, undefined, true)} />
        : <div className="board"><Grid order={order} onOrder={setOrder} render={renderModule} /></div>}
      <Toasts />
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 5000); // shows minutes, so a few seconds late at most
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <span className="time">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
      <span>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</span>
    </>
  );
}

// Current weather at the browser's location (asked once, then remembered), from Open-Meteo: free, no key.
// Location refused: says so. Unavailable: shows nothing.
function sky(code) {
  if (code === 0) return ['☀️', 'Clear'];
  if (code <= 2) return ['⛅', 'Partly cloudy'];
  if (code === 3) return ['☁️', 'Cloudy'];
  if (code <= 48) return ['🌫️', 'Fog'];
  if (code <= 57) return ['🌦️', 'Drizzle'];
  if (code <= 67 || (code >= 80 && code <= 82)) return ['🌧️', 'Rain'];
  if (code <= 86) return ['🌨️', 'Snow'];
  return ['⛈️', 'Thunderstorm'];
}
function Weather() {
  const [w, setW] = useState(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    let timer;
    const load = async ({ lat, lon }) => {
      try {
        const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&temperature_unit=fahrenheit&timezone=auto&forecast_days=1`);
        const d = await res.json();
        setW({ temp: d.current.temperature_2m, code: d.current.weather_code, hi: d.daily.temperature_2m_max[0], lo: d.daily.temperature_2m_min[0] });
      } catch { /* offline or service down: keep the last reading */ }
    };
    const start = (loc) => { load(loc); timer = setInterval(() => load(loc), 15 * 60 * 1000); };
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('loc')); } catch { /* bad JSON: ask again */ }
    if (Number.isFinite(saved?.lat) && Number.isFinite(saved?.lon)) start(saved);
    else navigator.geolocation?.getCurrentPosition((p) => {
      // ~1 km precision is plenty for weather
      const loc = { lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2) };
      localStorage.setItem('loc', JSON.stringify(loc));
      start(loc);
    }, () => setBlocked(true));
    return () => clearInterval(timer);
  }, []);
  if (blocked) return <span title="Allow location for this site in the browser, then reload">Weather: location blocked</span>;
  if (!w) return null;
  const [icon, label] = sky(w.code);
  const deg = (n) => `${Math.round(n)}°`;
  return <span title={`${label} · high ${deg(w.hi)} · low ${deg(w.lo)}`}>{icon} {deg(w.temp)}F</span>;
}

function WhatsAppStatus() {
  const { data, offline } = useData('/status');
  if (offline) return <span className="pill bad">PC offline</span>;
  if (!data || data.whatsapp === 'ready') return null;
  return <span className="pill">WhatsApp {data.whatsapp}</span>;
}

function AskBar({ onAsk, answer, onClose }) {
  const [input, setInput] = useState('');
  function submit(e) {
    e.preventDefault();
    if (!input.trim()) return;
    onAsk(input);
    setInput('');
  }
  return (
    <div className="askbar">
      <form onSubmit={submit} role="search">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="/ask #usg when is the meeting?"
          aria-label="Ask a question. Start with #usg or #coursework to ask that channel." />
      </form>
      {answer && (
        <div className="panel" role="status">
          <button className="close" onClick={onClose} aria-label="Close answer">×</button>
          <p className="question">❓ {answer.question}</p>
          {answer.status === 'running'
            ? <p className="muted"><span className="spinner" /> Thinking…</p>
            : <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(answer.answer) }} />}
        </div>
      )}
    </div>
  );
}

function Toasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    const add = (e) => {
      const id = Math.random();
      setList((l) => [...l, { id, ...e.detail, text: stripMarkdown(e.detail.text) }]);
      setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), 5000);
    };
    window.addEventListener('toast', add);
    return () => window.removeEventListener('toast', add);
  }, []);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => <div key={t.id} className={`toast${t.error ? ' error' : ''}`}>{t.text}</div>)}
    </div>
  );
}
