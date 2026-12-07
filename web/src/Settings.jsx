// Settings popover (top right): light / dark / system theme and one accent color. Saved in localStorage.
import { useEffect, useRef, useState } from 'react';
import { Range } from './Module.jsx';

// Accent = an OKLCH hue; styles.css builds every accent shade from it at the same lightness
const ACCENTS = { blue: 255, teal: 195, green: 150, orange: 55, red: 25, pink: 350 };
const THEMES = ['system', 'light', 'dark'];

const pref = (key, allowed, fallback) => (allowed.includes(localStorage.getItem(key)) ? localStorage.getItem(key) : fallback);

// Runs before the first render (main.jsx) and on every change
export function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = pref('theme', THEMES, 'system');
  root.style.setProperty('--accent-h', ACCENTS[pref('accent', Object.keys(ACCENTS), 'blue')]);
}

export default function Settings() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(() => pref('theme', THEMES, 'system'));
  const [accent, setAccent] = useState(() => pref('accent', Object.keys(ACCENTS), 'blue'));
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e) => { if (!ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', esc); };
  }, [open]);

  const set = (key, value, setter) => { localStorage.setItem(key, value); setter(value); applyPrefs(); };

  return (
    <div className="settings" ref={ref}>
      <button className="icon" aria-label="Settings" aria-expanded={open} onClick={() => setOpen(!open)}>⚙</button>
      {open && (
        <div className="settings-menu" role="dialog" aria-label="Settings">
          <p className="small muted">Theme</p>
          <Range value={theme} options={THEMES} onChange={(t) => set('theme', t, setTheme)} />
          <p className="small muted">Accent</p>
          <div className="swatches" role="group" aria-label="Accent color">
            {Object.entries(ACCENTS).map(([name, h]) => (
              <button key={name} className="swatch" style={{ background: `oklch(0.6 0.17 ${h})` }} aria-label={name} title={name}
                aria-pressed={name === accent} onClick={() => set('accent', name, setAccent)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
