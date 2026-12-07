// Frame every module shares: grip (drag), title, actions, full-screen toggle, "PC offline" body.
export default function Module({ title, actions, full, onFull, onMin, gripProps, offline, loading, children, className = '' }) {
  return (
    <section className={`module ${className}${full ? ' full' : ''}`} aria-label={title}>
      <div className="module-head">
        {!full && <button className="grip" aria-label={`Move ${title}`} {...gripProps}>⠿</button>}
        <h2>{title}</h2>
        <div className="actions">
          {actions}
          {full
            ? <button className="icon" onClick={onMin} aria-label={`Close full screen ${title}`} title="Minimize">⤡</button>
            : <button className="icon" onClick={onFull} aria-label={`Open ${title} full screen`} title="Full screen">⤢</button>}
        </div>
      </div>
      <div className="module-body">
        {offline ? <p className="muted">PC offline</p> : loading ? <p className="muted">Loading…</p> : children}
      </div>
    </section>
  );
}

// Small segmented switch: week · month · year
export function Range({ value, options, onChange }) {
  return (
    <div className="range" role="group" aria-label="Range">
      {options.map((o) => (
        <button key={o} className={o === value ? 'on' : ''} aria-pressed={o === value} onClick={() => onChange(o)}>{o}</button>
      ))}
    </div>
  );
}

// Local date 'YYYY-MM-DD', same as the bot's dayKey
export const dayKey = (d) => d.toLocaleDateString('en-CA');
