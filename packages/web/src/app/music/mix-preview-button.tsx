import React from 'react';
import { t } from '@lingui/core/macro';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import { FiMusic, FiSearch } from 'react-icons/fi';
import { useCinematicReducedMotion } from './cinematic-interaction';

// Interaction reference: https://www.dqnamo.com/lab/dynamic-button
const ease = [0.23, 1, 0.32, 1] as const;
const contents = 'flex min-w-0 items-center gap-1.5 [&>svg]:size-3.5 [&>svg]:shrink-0';

export function MixPreviewButton({ available, pending }: { available: boolean; pending: boolean }) {
  const reduce = useCinematicReducedMotion();
  const width = useMotionValue<number | string>('auto');
  const measure = React.useRef<HTMLSpanElement>(null);
  const label = pending ? t`Finding tracks…` : t`Preview mix`;
  const Icon = pending ? FiSearch : FiMusic;
  React.useLayoutEffect(() => {
    const node = measure.current;
    if (!node || reduce) return;
    let animation: ReturnType<typeof animate> | undefined;
    const fit = () => {
      const current = width.get();
      const next = Math.ceil(node.getBoundingClientRect().width);
      if (current === next) return;
      animation?.stop();
      if (typeof current === 'string') width.set(next);
      else animation = animate(width, next, { duration: .24, ease });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => { observer.disconnect(); animation?.stop(); };
  }, [label, reduce, width]);
  const content = <><Icon/><span className="min-w-0 truncate">{label}</span></>;

  return <button type="submit" className="tsugi-read-action relative max-w-full justify-self-start aria-disabled:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[--tsugi-accent]"
    data-ui="mix-preview-button" data-focus="own" aria-label={label} aria-busy={pending || undefined}
    aria-disabled={pending || undefined} disabled={!available}>
    {reduce ? <span className={contents} aria-hidden="true">{content}</span> : <>
      <motion.span className="relative grid min-w-0 max-w-full overflow-hidden whitespace-nowrap"
        aria-hidden="true" style={{ width }} data-ui="mix-preview-button-label">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span className={contents} key={pending ? 'pending' : 'idle'}
            initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
            transition={{ duration: .16, ease }}>{content}</motion.span>
        </AnimatePresence>
      </motion.span>
      <span ref={measure} className={contents + ' invisible pointer-events-none absolute w-max whitespace-nowrap'}
        aria-hidden="true">{content}</span>
    </>}
  </button>;
}
