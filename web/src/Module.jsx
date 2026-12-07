// Frame every module shares: grip (drag), title, actions, full-screen toggle, "PC offline" body.
import { Grip, Maximize, Minimize } from 'kubai-icons-react/line';
import { IconButton } from '@/components/base/buttons/icon-button';
import { SegmentedControl, SegmentedControlItem } from '@/components/base/segmented-control/segmented-control';
import { SkeletonText } from '@/components/base/skeleton/skeleton';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { cx } from '@/utils/cx';

// controls: an optional row under the title (left-aligned), for switches too wide to share the title row
export default function Module({ title, actions, controls, full, onFull, onMin, gripProps, offline, loading, children, className, scroll = true }) {
  const fade = useScrollFade();
  return (
    <section className={cx('module', className, full && 'full')} aria-label={title}>
      <div className="module-head">
        <h2 className="text-title-3-semibold text-text-primary">{title}</h2>
        <div className="actions">
          {actions}
          {full
            ? <IconButton icon={Minimize} onClick={onMin} aria-label={`Close full screen ${title}`} title="Minimize" />
            : <IconButton icon={Maximize} onClick={onFull} aria-label={`Open ${title} full screen`} title="Full screen" />}
          {!full && <button type="button" className="grip" aria-label={`Move ${title}`} {...gripProps}><Grip aria-hidden className="size-4" /></button>}
        </div>
        {controls && <div className="controls">{controls}</div>}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {scroll && <ScrollFade progress={fade.progress} />}
        <div className="module-body" onScroll={scroll ? fade.onScroll : undefined}>
          {offline ? <p className="text-body-regular text-text-secondary">PC offline</p>
            : loading ? <SkeletonText lines={4} className="pt-2" /> : children}
        </div>
      </div>
    </section>
  );
}

// Segmented switch: week · month · year
export function Range({ value, options, onChange }) {
  return (
    <SegmentedControl aria-label="Range" selectedKeys={[value]} onSelectionChange={(k) => onChange([...k][0])}>
      {options.map((o) => <SegmentedControlItem key={o} id={o} className="capitalize">{o}</SegmentedControlItem>)}
    </SegmentedControl>
  );
}

// Local date 'YYYY-MM-DD', same as the bot's dayKey
export const dayKey = (d) => d.toLocaleDateString('en-CA');
