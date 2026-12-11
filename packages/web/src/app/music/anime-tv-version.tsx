import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { type AnimeThemeCredit } from '@/lib/music/anime-themes';
import { officialAnimeVideoUrl, officialVideoForCredit } from '@/lib/music/anime-official-videos';
import { resolveTvClip, TV_CLIP_SOURCES, TV_VIDEO_SOURCES, type TvClip, type TvClipSource } from '@/lib/music/anime-tv-clips';
import { useNativeMusicDialog } from './use-native-music-dialog';

type TvSourceChoice = TvClipSource | 'auto';
type Request = { sources: readonly TvClipSource[]; revision: number };

export function AnimeTvVersion({ credit, opener, videoOnly = false, openingsUid, onClose, onClipPlay, onFindFullSong }: {
  credit: AnimeThemeCredit; opener?: HTMLElement; videoOnly?: boolean; openingsUid?: string;
  onClose(): void; onClipPlay(): void; onFindFullSong?: () => void;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  useNativeMusicDialog(dialog, opener);
  const [choice, setChoice] = React.useState<TvSourceChoice>('auto');
  const preferredSources = videoOnly ? TV_VIDEO_SOURCES : TV_CLIP_SOURCES;
  const [request, setRequest] = React.useState<Request>({ sources: preferredSources, revision: 0 });
  const [clip, setClip] = React.useState<TvClip | null>(null);
  const [checking, setChecking] = React.useState<TvClipSource | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [readyUrl, setReadyUrl] = React.useState('');
  const names: Record<TvClipSource, string> = { animethemes: t`AnimeThemes`, 'openings-moe': t`Openings.moe` };
  React.useEffect(() => {
    const controller = new AbortController();
    setClip(null); setFailed(false);
    void (async () => {
      // Let effect cleanup cancel discarded mounts before contacting a provider.
      await Promise.resolve();
      for (const source of request.sources) {
        if (controller.signal.aborted) return;
        setChecking(source);
        const attempt = AbortSignal.any([controller.signal, AbortSignal.timeout(7_500)]);
        try {
          const result = await resolveTvClip(source, credit, attempt, { videoOnly, openingsUid });
          if (!attempt.aborted && result) { setChecking(null); setClip(result); return; }
        } catch { /* Report availability only after the requested sources are exhausted. */ }
      }
      if (!controller.signal.aborted) { setChecking(null); setFailed(true); }
    })();
    return () => controller.abort();
  }, [credit, request, videoOnly, openingsUid]);

  const choose = (next: TvSourceChoice) => {
    setChoice(next);
    setClip(null);
    setReadyUrl('');
    setRequest(current => ({ sources: next === 'auto' ? preferredSources : [next], revision: current.revision + 1 }));
  };
  const failedMedia = React.useCallback((source: TvClipSource) => {
    // A media element can fail after a successful metadata lookup.
    const remain = request.sources.slice(request.sources.indexOf(source) + 1);
    setClip(null);
    if (choice === 'auto' && remain.length) setRequest(current => ({ sources: remain, revision: current.revision + 1 }));
    else setFailed(true);
  }, [choice, request]);
  React.useEffect(() => {
    if (!clip || readyUrl === clip.url) return;
    const timer = window.setTimeout(() => failedMedia(clip.source), 12_000);
    return () => window.clearTimeout(timer);
  }, [clip, readyUrl, failedMedia]);
  const label = checking ? names[checking] : '';
  const clipName = clip ? names[clip.source] : '';
  const official = failed ? officialVideoForCredit(credit) : undefined;
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-track-download oto-anime-tv-dialog" aria-label={videoOnly ? t`Watch theme video` : t`Play TV version`}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2>{videoOnly ? <Trans>Theme video</Trans> : <Trans>TV version</Trans>}</h2>
      <button type="button" className="tsugi-read-action" onClick={onClose}><Trans>Close</Trans></button>
    </header>
    <p className="tsugi-track-download-title">{credit.theme.title}</p>
    <p className="oto-anime-tv-credit">{[credit.anime, credit.theme.kind + (credit.theme.number ?? ''), credit.theme.artists.join(', ')].filter(Boolean).join(' · ')}</p>
    <label className="oto-anime-tv-source">
      <span><Trans>TV source</Trans></span>
      <select value={choice} onChange={event => choose(event.currentTarget.value as TvSourceChoice)}>
        <option value="auto"><Trans>Auto · try both sources</Trans></option>
        {preferredSources.map(source => <option key={source} value={source}>{names[source]}</option>)}
      </select>
    </label>
    {checking && <p role="status"><Trans>Checking {label}…</Trans></p>}
    {clip && <div className="oto-anime-tv-media">
      {clip.media === 'audio'
        ? <audio key={clip.url} src={clip.url} controls autoPlay preload="metadata" onPlay={onClipPlay}
          onCanPlay={() => setReadyUrl(clip.url)} onError={() => failedMedia(clip.source)} aria-label={t`TV version audio`}/>
        : <video key={clip.url} src={clip.url} controls autoPlay playsInline preload="metadata" onPlay={onClipPlay}
          onCanPlay={() => setReadyUrl(clip.url)} onError={() => failedMedia(clip.source)} aria-label={t`TV version video`}/>}
      <a href={clip.pageUrl} target="_blank" rel="noopener noreferrer"><Trans>Open on {clipName}</Trans></a>
      {clip.untagged && <p className="oto-anime-note"><Trans>Matched by series and theme number. Openings.moe does not list the song credit.</Trans></p>}
    </div>}
    {failed && <p role="status"><Trans>No matching TV version is playable from the selected sources right now.</Trans></p>}
    {official && <a className="oto-anime-link" href={officialAnimeVideoUrl(official)} target="_blank" rel="noopener noreferrer">
      <Trans>Open the official video on YouTube</Trans>
    </a>}
    {onFindFullSong && <button type="button" className="tsugi-read-action oto-anime-tv-find" onClick={onFindFullSong}><Trans>Find full song</Trans></button>}
  </dialog>;
}
