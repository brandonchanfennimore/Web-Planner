import { useEffect, useState } from 'react';
import { api, getToken, toast, useData } from './api.js';
import { RiWifiOffLine } from '@remixicon/react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from 'kubai-icons-react/line';
import { CloseButton } from '@/components/base/buttons/close-button';
import { StatusDot } from '@/components/base/badges/status-dot';
import { SearchField } from '@/components/base/search-field/search-field';
import { Spinner } from '@/components/base/spinner/spinner';
import { Toaster } from '@/components/base/toast/toast';
import { parseAsk, renderMarkdown } from './text.js';
import Login from './Login.jsx';
import Digest from './modules/Digest.jsx';
import Calendar from './modules/Calendar.jsx';
import Habits from './modules/Habits.jsx';
import Spending from './modules/Spending.jsx';
import Sleep from './modules/Sleep.jsx';
import Feed from './modules/Feed.jsx';
import Grid, { Split } from './Grid.jsx';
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
  const [full, setFull] = useState(null); // id of the module open full screen (right half of a split)

  // One place that knows every module. gripProps come from the grid (drag); the full-screen one has none.
  function renderModule(id, gripProps, isFull = false) {
    const p = { gripProps, full: isFull, onFull: () => setFull(id), onMin: () => setFull(null) };
    if (id === 'digest') return <Digest {...p} />;
    if (id === 'calendar') return <Calendar {...p} />;
    if (id === 'habits') return <Habits {...p} />;
    if (id === 'spending') return <Spending {...p} />;
    if (id === 'sleep') return <Sleep {...p} />;
    if (id === 'usg') return <Feed channel="usg" title="USG chat" pending={asks.usg} {...p} />;
    return <Feed channel="coursework" title="Coursework" pending={asks.coursework} {...p} />;
  }
  const setAsk = (channel, value) => setAsks((a) => ({ ...a, [channel]: value }));

  async function runAsk(input) {
    // Only /ask and /credits exist; anything else stays in the pop-up and is never sent
    const cmd = input.trim().match(/^\/(\S+)/)?.[1].toLowerCase();
    if (cmd && cmd !== 'ask' && cmd !== 'credits') {
      setAsk('everything', { question: input.trim(), answer: `Unknown command \`/${cmd}\`. Try \`/ask\` or \`/credits\`.` });
      return;
    }
    if (cmd === 'credits') {
      setAsk('everything', { question: '/credits', status: 'running' });
      try {
        const { text } = await api('/credits');
        setAsk('everything', { question: '/credits', answer: text });
      } catch (err) {
        setAsk('everything', null);
        toast(err.message === 'offline' ? 'PC offline. Try again when it is on.' : `Credits failed: ${err.message}`, true);
      }
      return;
    }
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
    <div className={asks.everything ? 'page dimmed' : 'page'}>
      <header>
        <div className="now"><Clock /><Weather /></div>
        <AskBar onAsk={runAsk} answer={asks.everything} onClose={() => setAsk('everything', null)} />
        <WhatsAppStatus />
        <Settings />
      </header>
      {full
        ? <Split left={<Grid hidden={full} render={renderModule} compact />} right={renderModule(full, undefined, true)} />
        : <div className="board"><Grid render={renderModule} /></div>}
      <Toaster />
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
      <span className="text-title-2-semibold text-text-primary">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
      <span>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</span>
    </>
  );
}

// Current weather at the browser's location (asked once, then remembered), from Open-Meteo: free, no key.
// Location refused: says so. Unavailable: shows nothing.
function sky(code) {
  if (code === 0) return [Sun, 'Clear'];
  if (code <= 2) return [CloudSun, 'Partly cloudy'];
  if (code === 3) return [Cloud, 'Cloudy'];
  if (code <= 48) return [CloudFog, 'Fog'];
  if (code <= 57) return [CloudDrizzle, 'Drizzle'];
  if (code <= 67 || (code >= 80 && code <= 82)) return [CloudRain, 'Rain'];
  if (code <= 86) return [CloudSnow, 'Snow'];
  return [CloudLightning, 'Thunderstorm'];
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
  const [Icon, label] = sky(w.code);
  const deg = (n) => `${Math.round(n)}°`;
  return <span title={`${label} · high ${deg(w.hi)} · low ${deg(w.lo)}`}><Icon className="ico" /> {deg(w.temp)}F</span>;
}

function WhatsAppStatus() {
  const { data, offline } = useData('/status');
  if (offline) return <span className="pill text-text-error-primary"><RiWifiOffLine aria-hidden className="size-4" />PC offline</span>;
  if (!data || data.whatsapp === 'ready') return null;
  return <span className="pill"><StatusDot color="yellow" />WhatsApp {data.whatsapp}</span>;
}

function AskBar({ onAsk, answer, onClose }) {
  const [input, setInput] = useState('');
  function submit() {
    if (!input.trim()) return;
    onAsk(input);
    setInput('');
  }
  return (
    <div className="askbar">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} role="search">
        <SearchField value={input} onChange={setInput} onSubmit={submit} placeholder="/ask #usg when is the meeting?"
          aria-label="Ask a question. Start with #usg or #coursework to ask that channel." />
      </form>
      {answer && (
        <div className="panel" role="status">
          <CloseButton onClick={onClose} aria-label="Close answer" className="float-right" />
          <p className="question">{answer.question}</p>
          {answer.status === 'running'
            ? <p className="flex items-center gap-2 text-body-regular text-text-secondary"><Spinner size="sm" aria-hidden /> Thinking…</p>
            : <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(answer.answer) }} />}
        </div>
      )}
    </div>
  );
}
