import { useEffect, useState } from 'react';
import { api, getToken, toast, useData } from './api.js';
import { parseAsk, renderMarkdown, stripMarkdown } from './text.js';
import Login from './Login.jsx';
import Digest from './modules/Digest.jsx';
import Habits from './modules/Habits.jsx';
import Spending from './modules/Spending.jsx';
import Feed from './modules/Feed.jsx';
import Grid, { FullPane, loadOrder } from './Grid.jsx';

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
  const [full, setFull] = useState(null); // id of the module open full screen
  const [side, setSide] = useState(() => (localStorage.getItem('side') === 'left' ? 'left' : 'right'));

  // One place that knows every module. gripProps come from the grid (drag) or the full pane (swap sides).
  function renderModule(id, gripProps, isFull = false) {
    const p = { gripProps, full: isFull, onFull: () => setFull(id), onMin: () => setFull(null) };
    if (id === 'digest') return <Digest {...p} />;
    if (id === 'habits') return <Habits {...p} />;
    if (id === 'spending') return <Spending {...p} />;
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
        <Clock />
        <WhatsAppStatus />
        <AskBar onAsk={runAsk} answer={asks.everything} onClose={() => setAsk('everything', null)} />
      </header>
      <div className={full ? `split module-${side}` : undefined}>
        <Grid order={order} hidden={full} onOrder={setOrder} render={renderModule} compact={!!full} />
        {full && <FullPane side={side} onSide={setSide}>{(grip) => renderModule(full, grip, true)}</FullPane>}
      </div>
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
    <div className="clock">
      <div className="time">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</div>
      <div className="date">{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div>
    </div>
  );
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
        <button aria-label="Ask">🔍</button>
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
