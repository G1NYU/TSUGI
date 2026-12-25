/*
 * Advisory toast presentation ported from RE-Harbor (MIT).
 * Source: src/components/player/content-advisory-toast.tsx at 02593b5572595970cc9420582a9e13c607c64e52.
 */
import { msg, t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useEffect, useState } from 'react';
import type { WatchCertification } from '@/lib/hosts/shell/stremio';
import { readWatchHomeLayout } from '@/lib/hosts/shell/watch-home-layout';
import { watchCountryFromLocales } from '@/lib/hosts/shell/watch-presentation';
import './content-advisory.css';

const SEVERITY = [
  { value: 'severe', label: msg`Severe` },
  { value: 'moderate', label: msg`Moderate` },
  { value: 'mild', label: msg`Mild` },
] as const;
const CATEGORIES = [
  { match: /^adult content$/i, code: 'AC' },
  { match: /^adult language$/i, code: 'AL' },
  { match: /^nudity$/i, code: 'N' },
  { match: /^strong sexual content$/i, code: 'SC' },
  { match: /^violence$/i, code: 'V' },
  { match: /sex.*nudity|nudity.*sex/i, code: 'SN' },
  { match: /sex/i, code: 'S' },
  { match: /nudity/i, code: 'N' },
  { match: /violen|gore/i, code: 'V' },
  { match: /profanity|language/i, code: 'L' },
  { match: /alcohol|drug|smoking/i, code: 'ADS' },
  { match: /frighten|intense/i, code: 'FI' },
];
const HOLD_MS = 8000;
const EXIT_MS = 160;
const LINE_STAGGER_MS = 76;

function advisoryRows(descriptors: string[]) {
  return descriptors.flatMap(descriptor => {
    const [, qualifier, name] = descriptor.match(/^(None|Mild|Moderate|Severe)\s+(.+)$/i) ?? [];
    if (qualifier?.toLowerCase() === 'none') return [];
    const rank = SEVERITY.findIndex(entry => entry.value === qualifier?.toLowerCase());
    const category = CATEGORIES.find(entry => entry.match.test(name ?? descriptor));
    return [{ descriptor, label: name ?? descriptor, category, rank }];
  }).sort((a, b) => (a.rank < 0 ? SEVERITY.length : a.rank) - (b.rank < 0 ? SEVERITY.length : b.rank));
}

export function WatchContentAdvisory({certifications,profileId,started}: {
  certifications: WatchCertification[]; profileId: number; started: boolean;
}) {
  const region = readWatchHomeLayout(profileId).region ?? watchCountryFromLocales(navigator.languages);
  const rating = certifications.find(entry => entry.region === region) ?? certifications.find(entry => entry.region === 'US');
  return <ContentAdvisory rating={rating?.rating} descriptors={rating?.descriptors} started={started}/>;
}

/** Both video routes use the same transparent advisory. AIO supplies its
 * own server-rated metadata plus optional configured editorial TMDB data. */
export function ContentAdvisory({rating,descriptors,started,hidden=false}: {
  rating?: string | null; descriptors?: string[]; started: boolean; hidden?: boolean;
}) {
  const { _ } = useLingui();
  const label = typeof rating === 'string' ? rating.trim().slice(0, 80) : '';
  const [phase,setPhase] = useState<'holding' | 'collapsing' | 'done'>('holding');
  const show = started && !!label;
  useEffect(() => {
    if (!show || phase === 'done') return;
    const id = window.setTimeout(
      () => setPhase(phase === 'holding' ? 'collapsing' : 'done'),
      phase === 'holding' ? HOLD_MS : EXIT_MS,
    );
    return () => window.clearTimeout(id);
  }, [show,phase]);
  if (!show || hidden || phase === 'done') return null;

  const rows = advisoryRows(descriptors ?? []);
  return <aside
    className="tsugi-watch-content-advisory"
    data-phase={phase}
    aria-label={t`Content advisory`} role="status"
  >
    <div className="tsugi-watch-advisory-title" data-short-rating={/^[A-Za-z0-9+/-]{1,8}$/.test(label) || undefined}>
      <strong>{label}</strong>
    </div>
    {!!rows.length && <><div className="tsugi-watch-advisory-divider" aria-hidden="true"/><ul>
      {rows.map(({descriptor,label:descriptorLabel,category,rank}, index) => {
        const severity = SEVERITY[rank];
        return <li key={descriptor} style={{animationDelay: (index + 1) * LINE_STAGGER_MS + 'ms'}}>
          <span className="tsugi-watch-advisory-code" aria-hidden="true">{category?.code ?? "•"}</span>
          <span className="tsugi-watch-advisory-copy">
            <span>{descriptorLabel}</span>
            {severity && <span className="tsugi-watch-advisory-severity">{_(severity.label)}</span>}
          </span>
        </li>;
      })}
    </ul></>}
  </aside>;
}
