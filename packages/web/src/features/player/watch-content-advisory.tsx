/*
 * Advisory toast presentation ported from RE-Harbor (MIT).
 * Source: src/components/player/content-advisory-toast.tsx at 02593b5572595970cc9420582a9e13c607c64e52.
 */
import { msg, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useLingui } from '@lingui/react';
import { useEffect, useRef, useState } from 'react';
import { LuEyeOff, LuGhost, LuHeart, LuInfo, LuMessageSquareWarning, LuSwords, LuWine, LuX } from 'react-icons/lu';
import type { WatchCertification } from '@/lib/hosts/shell/stremio';
import { readWatchHomeLayout } from '@/lib/hosts/shell/watch-home-layout';
import { watchCountryFromLocales } from '@/lib/hosts/shell/watch-presentation';

const SEVERITY = [
  { value: 'severe', label: msg`Severe`, className: 'text-[oklch(0.55_0.18_25)]' },
  { value: 'moderate', label: msg`Moderate`, className: 'text-[oklch(0.78_0.13_60)]' },
  { value: 'mild', label: msg`Mild`, className: 'text-white/60' },
] as const;
const CATEGORIES = [
  { match: /sex|nudity/i, label: msg`Sex & Nudity`, Icon: LuHeart },
  { match: /violen|gore/i, label: msg`Violence & Gore`, Icon: LuSwords },
  { match: /profanity|language/i, label: msg`Profanity`, Icon: LuMessageSquareWarning },
  { match: /alcohol|drug|smoking/i, label: msg`Alcohol, Drugs & Smoking`, Icon: LuWine },
  { match: /frighten|intense/i, label: msg`Frightening & Intense Scenes`, Icon: LuGhost },
];
const ignoredTitles = new Set<string>();

function advisoryRows(descriptors: string[]) {
  return descriptors.flatMap(descriptor => {
    const [, qualifier, name] = descriptor.match(/^(None|Mild|Moderate|Severe)\s+(.+)$/i) ?? [];
    if (qualifier?.toLowerCase() === 'none') return [];
    const rank = SEVERITY.findIndex(entry => entry.value === qualifier?.toLowerCase());
    const category = CATEGORIES.find(entry => entry.match.test(name ?? descriptor));
    return [{ descriptor, category, rank }];
  }).sort((a, b) => (a.rank < 0 ? SEVERITY.length : a.rank) - (b.rank < 0 ? SEVERITY.length : b.rank));
}

export function WatchContentAdvisory({certifications,profileId,titleKey,started}: {
  certifications: WatchCertification[]; profileId: number; titleKey: string; started: boolean;
}) {
  const { _ } = useLingui();
  const ignoreKey = JSON.stringify([profileId,titleKey]);
  const region = readWatchHomeLayout(profileId).region ?? watchCountryFromLocales(navigator.languages);
  const rating = certifications.find(entry => entry.region === region) ?? certifications.find(entry => entry.region === 'US');
  const [phase,setPhase] = useState<'holding' | 'collapsing' | 'done'>('holding');
  const [paused,setPaused] = useState(false);
  const duration = useRef(8000);
  const show = started && !!rating && (!ignoredTitles.has(ignoreKey) || phase === 'collapsing');
  useEffect(() => {
    if (!show || phase === 'done' || (phase === 'holding' && paused)) return;
    const id = window.setTimeout(
      () => setPhase(phase === 'holding' ? 'collapsing' : 'done'),
      phase === 'holding' ? duration.current : 160,
    );
    return () => window.clearTimeout(id);
  }, [show,phase,paused]);
  if (!show || !rating || phase === 'done') return null;

  const rows = advisoryRows(rating.descriptors ?? []);
  const dismiss = () => setPhase('collapsing');
  const endInteraction = (stillInteracting: boolean) => {
    duration.current = 2500;
    setPaused(stillInteracting);
  };
  return <aside
    className="tsugi-watch-content-advisory absolute start-6 top-20 z-30 w-[280px] max-w-[calc(100vw-3rem)] rounded-[4px] bg-black/70 px-3 py-2.5"
    data-phase={phase}
    aria-label={t`Content advisory`} role="status"
    onMouseEnter={() => setPaused(true)}
    onMouseLeave={event => endInteraction(event.currentTarget.contains(document.activeElement))}
    onFocus={() => setPaused(true)}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) endInteraction(event.currentTarget.matches(':hover'));
    }}
  >
    <div className={rows.length ? 'mb-2 flex min-h-5 items-center justify-between gap-2' : 'flex min-h-5 items-center justify-between gap-2'}>
      <span className="min-w-0 text-white/60"><span className="text-[11px] font-medium"><Trans>Content advisory</Trans></span></span>
      <span className="flex shrink-0 items-center gap-1">
        <span className="text-[11px] font-medium tabular-nums text-white/75">{rating.rating}</span>
        <button type="button" aria-label={t`Dismiss`} onClick={dismiss}
          className="flex h-5 w-5 items-center justify-center rounded text-white/45 transition-[color,background-color,transform] duration-150 hover:bg-white/10 hover:text-white active:scale-[.96] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/60">
          <LuX aria-hidden size={12} strokeWidth={2}/>
        </button>
      </span>
    </div>
    {!!rows.length && <ul className="flex flex-col gap-1.5">
      {rows.map(({descriptor,category,rank}) => {
        const severity = SEVERITY[rank];
        const Icon = category?.Icon ?? LuInfo;
        return <li key={descriptor} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
          <span className="flex min-w-0 items-start gap-2">
            <Icon aria-hidden size={13} strokeWidth={1.8} className="mt-0.5 shrink-0 text-white/55"/>
            <span className="min-w-0 break-words text-[12px] leading-[18px] text-white/[.85]">{severity && category ? _(category.label) : descriptor}</span>
          </span>
          {severity && <span className={`text-end text-[11px] leading-[18px] ${severity.className}`}>{_(severity.label)}</span>}
        </li>;
      })}
    </ul>}
    <div className="mt-2 text-start">
      <button type="button" onClick={() => {ignoredTitles.add(ignoreKey); dismiss();}}
        title={t`Hide this title’s advisory until TSUGI closes`}
        className="inline-flex min-h-6 items-center gap-1.5 rounded-[6px] bg-transparent text-[11px] text-white/60 transition-colors duration-150 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70">
        <LuEyeOff aria-hidden size={11} strokeWidth={2.2} className="shrink-0"/>
        <Trans>Ignore this title</Trans>
      </button>
    </div>
  </aside>;
}
