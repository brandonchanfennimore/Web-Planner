// Settings popover (top right): light / dark / system theme and one accent color. Saved in localStorage.
import { useState } from 'react';
import { Settings as SettingsIcon } from 'kubai-icons-react/line';
import { IconButton } from '@/components/base/buttons/icon-button';
import { Popover, PopoverHeader, PopoverTrigger } from '@/components/base/popover/popover';
import { SegmentedControl, SegmentedControlItem } from '@/components/base/segmented-control/segmented-control';

// Accent = an OKLCH hue; applyPrefs builds BoardUI's 11-step accent ramp from it
const ACCENTS = { blue: 255, teal: 195, green: 150, orange: 55, red: 25, pink: 350 };
const THEMES = ['system', 'light', 'dark'];
// [step, lightness, chroma]. Literal oklch, not var(): BoardUI's rule for runtime accents
const RAMP = [[50, 0.97, 0.02], [100, 0.93, 0.045], [200, 0.88, 0.08], [300, 0.81, 0.12], [400, 0.71, 0.16], [500, 0.62, 0.19],
  [600, 0.55, 0.19], [700, 0.49, 0.17], [800, 0.42, 0.14], [900, 0.37, 0.11], [950, 0.28, 0.08]];
const osDark = matchMedia('(prefers-color-scheme: dark)');

const pref = (key, allowed, fallback) => (allowed.includes(localStorage.getItem(key)) ? localStorage.getItem(key) : fallback);

// Runs before the first render (main.jsx), on every change, and when the OS theme flips
export function applyPrefs() {
  const root = document.documentElement;
  root.classList.add('theme-transitioning'); // switch themes instantly, no color fades on components
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-transitioning')));
  const theme = pref('theme', THEMES, 'system');
  root.classList.toggle('dark', theme === 'dark' || (theme === 'system' && osDark.matches));
  const h = ACCENTS[pref('accent', Object.keys(ACCENTS), 'blue')];
  for (const [step, l, c] of RAMP) root.style.setProperty(`--color-accent-${step}`, `oklch(${l} ${c} ${h})`);
}
osDark.addEventListener('change', applyPrefs);

export default function Settings() {
  const [theme, setTheme] = useState(() => pref('theme', THEMES, 'system'));
  const [accent, setAccent] = useState(() => pref('accent', Object.keys(ACCENTS), 'blue'));
  const set = (key, value, setter) => { localStorage.setItem(key, value); setter(value); applyPrefs(); };

  return (
    <PopoverTrigger>
      <IconButton icon={SettingsIcon} aria-label="Settings" />
      <Popover placement="bottom end" className="w-64">
        <PopoverHeader title="Settings" />
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-caption-1-medium text-text-secondary">Theme</p>
            <SegmentedControl aria-label="Theme" selectedKeys={[theme]} onSelectionChange={(k) => set('theme', [...k][0], setTheme)}>
              {THEMES.map((t) => <SegmentedControlItem key={t} id={t} className="flex-1 capitalize">{t}</SegmentedControlItem>)}
            </SegmentedControl>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-caption-1-medium text-text-secondary">Accent</p>
            <div className="flex gap-2.5" role="group" aria-label="Accent color">
              {Object.entries(ACCENTS).map(([name, h]) => (
                <button key={name} type="button" aria-label={name} title={name} aria-pressed={name === accent}
                  onClick={() => set('accent', name, setAccent)} style={{ background: `oklch(0.62 0.19 ${h})` }}
                  className="size-6 cursor-pointer rounded-full ring-offset-2 ring-offset-background-secondary-default outline-none aria-pressed:ring-2 aria-pressed:ring-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring" />
              ))}
            </div>
          </div>
        </div>
      </Popover>
    </PopoverTrigger>
  );
}
