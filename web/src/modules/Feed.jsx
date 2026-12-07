// What the #usg / #coursework Discord channel received: digests, mention alerts, asks, /summary recaps. Newest first.
import { useEffect, useState } from 'react';
import { api, useData } from '../api.js';
import Module from '../Module.jsx';
import { renderMarkdown } from '../text.js';

function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function Feed({ channel, pending, ...props }) {
  const { data, offline } = useData(`/feed/${channel}`);
  const [older, setOlder] = useState({ items: [], more: null, loading: false });
  // Drop loaded older pages only when a new post arrives (not on every 60 s reload), so scrolling back keeps your place
  const newest = data?.items[0]?.id;
  useEffect(() => setOlder({ items: [], more: null, loading: false }), [newest]);

  const items = [...(data?.items ?? []), ...older.items];
  const more = older.more ?? data?.more;

  async function loadMore() {
    if (!more || older.loading || !items.length) return;
    setOlder((o) => ({ ...o, loading: true }));
    try {
      const page = await api(`/feed/${channel}?before=${items.at(-1).id}`);
      setOlder((o) => ({ items: [...o.items, ...page.items], more: page.more, loading: false }));
    } catch {
      setOlder((o) => ({ ...o, loading: false }));
    }
  }
  const onScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) loadMore();
  };

  return (
    <Module {...props} className="feed" offline={offline && !data} loading={!data}>
      <div className="feed-list" onScroll={onScroll}>
        {pending?.status === 'running' && (
          <article className="post pending">
            <p className="question">❓ {pending.question}</p>
            <p className="muted small"><span className="spinner" /> Thinking…</p>
          </article>
        )}
        {items.length === 0 && !pending && <p className="muted">Nothing yet.</p>}
        {items.map((it) => (
          <article key={it.id} className="post">
            {/* renderMarkdown escapes all HTML first: WhatsApp text can't inject markup */}
            <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(it.text) }} />
            <time className="muted small" dateTime={it.created_at}>{ago(it.created_at)}</time>
          </article>
        ))}
        {more && <button className="small more" onClick={loadMore} disabled={older.loading}>{older.loading ? 'Loading…' : 'Load older'}</button>}
      </div>
    </Module>
  );
}
