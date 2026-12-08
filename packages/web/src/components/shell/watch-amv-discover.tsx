import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { RailGlyph } from '@/components/movie-icons';
import { youtubeAmvUrl } from '@/lib/amv-collection';
import { amvStarterPicks } from '@/lib/amv-starter-picks';
import { searchYouTubeAmvs, validYouTubeAmvKey, youtubeAmvEmbedUrl, type AmvQueryKind, type YouTubeAmv } from '@/lib/amv-youtube-catalogue';
import './watch-amv-discover.css';

const thumbnail = (id: string) => 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';

export function WatchAmvDiscover({ active, save, savedIds }: {
  active: boolean; save?: (video: YouTubeAmv) => boolean; savedIds: ReadonlySet<string>;
}) {
  const titleId = React.useId();
  const keyId = React.useId();
  const apiKey = React.useRef<HTMLInputElement>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const playerHeading = React.useRef<HTMLHeadingElement>(null);
  const openButton = React.useRef<HTMLElement | null>(null);
  const request = React.useRef<AbortController | null>(null);
  const [anime, setAnime] = React.useState('');
  const [kind, setKind] = React.useState<AmvQueryKind>('amv');
  const [results, setResults] = React.useState<{ name: string; kind: AmvQueryKind; videos: YouTubeAmv[] } | null>(null);
  const [playing, setPlaying] = React.useState<YouTubeAmv | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const [showKey, setShowKey] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState('');

  React.useEffect(() => {
    if (!active) {
      request.current?.abort();
      request.current = null;
      if (apiKey.current) apiKey.current.value = '';
      setPending(false);
      setPlaying(null);
    }
    return () => request.current?.abort();
  }, [active]);
  React.useEffect(() => {
    if (showKey) apiKey.current?.focus();
  }, [showKey]);
  React.useEffect(() => {
    if (playing && active) {
      playerHeading.current?.focus({ preventScroll: true });
      playerHeading.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [active, playing]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!active || pending) return;
    const name = anime.trim();
    if (name.length < 2) {
      setError(t`Enter an anime title to search YouTube.`);
      return;
    }
    const key = apiKey.current?.value.trim();
    if (!key || !validYouTubeAmvKey(key)) {
      setShowKey(true);
      apiKey.current?.focus();
      setError(t`Add a valid YouTube Data API key to run a live search.`);
      return;
    }
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setError('');
    setPending(true);
    setSavedNotice('');
    setPlaying(null);
    try {
      const videos = await searchYouTubeAmvs({ key, anime: name, kind, signal: controller.signal });
      if (!controller.signal.aborted) {
        setResults({ name, kind, videos });
        requestAnimationFrame(() => { if (!controller.signal.aborted) heading.current?.focus({ preventScroll: true }); });
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        const code = reason instanceof Error ? reason.message : '';
        setError(code === 'amv-youtube-quota' ? t`This key has reached its YouTube search limit. Try again later.` :
          code === 'amv-youtube-key' || code === 'amv-youtube-permission' ? t`YouTube rejected the key. Check that YouTube Data API v3 is enabled and permitted for this app.` :
          t`YouTube search is unavailable right now. The starter selection is still available.`);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  function closePlayer() {
    setPlaying(null);
    requestAnimationFrame(() => openButton.current?.focus({ preventScroll: true }));
  }
  const videos = results?.videos ?? amvStarterPicks;
  const playingTitle = playing?.title ?? '';
  const resultName = results?.name ?? '';
  const headingLabel = results
    ? results.kind === 'amv' ? t`YouTube AMVs for ${resultName}` : t`YouTube edits for ${resultName}`
    : t`Starter selection`;
  return <section className="tsugi-amv-discover" aria-labelledby={titleId} data-ui="watch-amv-discover">
    <header className="tsugi-amv-discover-heading">
      <div>
        <h2 id={titleId}><Trans>Discover AMVs</Trans></h2>
        <p><Trans>Start with these edits, or search YouTube by anime title.</Trans></p>
      </div>
      <button type="button" className="tsugi-read-action" aria-expanded={showKey} aria-controls={keyId}
        onClick={() => setShowKey(value => !value)}><Trans>YouTube search setup</Trans></button>
    </header>
    <form className="tsugi-amv-discover-form" onSubmit={submit} aria-label={t`Search YouTube for anime edits`}>
      <div id={keyId} className="tsugi-amv-discover-key" hidden={!showKey}>
        <label><Trans>YouTube Data API key</Trans>
          <input ref={apiKey} type="password" maxLength={96} className="tsugi-read-input" autoComplete="new-password" spellCheck={false}/>
        </label>
        <p><Trans>The key is used only for this search panel. It is not saved or sent anywhere except YouTube’s API.</Trans></p>
        <a href="https://developers.google.com/youtube/v3/getting-started" target="_blank" rel="noopener noreferrer"><Trans>YouTube API setup guide</Trans></a>
      </div>
      <label className="tsugi-amv-discover-term"><Trans>Anime title</Trans>
        <input type="search" className="tsugi-read-input" placeholder={t`e.g. Frieren`} value={anime} maxLength={100}
          onChange={event => setAnime(event.currentTarget.value)}/>
      </label>
      <label><Trans>Search for</Trans>
        <select className="tsugi-menu-select" value={kind} onChange={event => setKind(event.currentTarget.value === 'edit' ? 'edit' : 'amv')}>
          <option value="amv"><Trans>AMVs</Trans></option>
          <option value="edit"><Trans>Edits</Trans></option>
        </select>
      </label>
      <button className="tsugi-read-action tsugi-series-primary" type="submit" disabled={!active || pending}>
        <RailGlyph name="search"/><Trans>Search YouTube</Trans>
      </button>
    </form>
    {error && <p className="tsugi-amv-discover-feedback" role="alert">{error}</p>}
    {pending && <p className="tsugi-amv-discover-feedback" role="status"><Trans>Searching YouTube…</Trans></p>}
    {!!savedNotice && <p className="tsugi-amv-discover-feedback" role="status">{savedNotice}</p>}
    {playing && active && <section className="tsugi-amv-discover-player" aria-label={t`YouTube player`}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePlayer(); } }}>
      <header>
        <h3 ref={playerHeading} tabIndex={-1}>{playing.title}</h3>
        <button type="button" className="tsugi-read-action" onClick={closePlayer}><Trans>Close player</Trans></button>
      </header>
      <iframe key={playing.id} src={youtubeAmvEmbedUrl(playing.id)} title={t`YouTube player: ${playingTitle}`}
        allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation"/>
      <p><Trans>If playback is restricted here, <a href={youtubeAmvUrl(playing.id)} target="_blank" rel="noopener noreferrer">open the original on YouTube</a>.</Trans></p>
    </section>}
    <div className="tsugi-amv-discover-heading">
      <h3 ref={heading} tabIndex={-1}>{headingLabel}</h3>
      {results && <button className="tsugi-watch-text-action" type="button" onClick={() => { setResults(null); setError(''); setPlaying(null); heading.current?.focus(); }}>
        <Trans>Back to starter selection</Trans>
      </button>}
    </div>
    {!videos.length ? <p className="tsugi-amv-discover-feedback"><Trans>No embeddable videos matched. Try a different title or switch between AMVs and edits.</Trans></p>
      : <ul className="tsugi-amv-discover-grid" aria-label={headingLabel}>
        {videos.map(video => {
          const { title } = video;
          const saved = savedIds.has(video.id);
          return <li key={video.id} className="tsugi-amv-discover-item">
            <button type="button" className="tsugi-amv-discover-thumb" aria-label={t`Watch ${title}`}
              aria-pressed={playing?.id === video.id} onClick={event => { openButton.current = event.currentTarget; setPlaying(video); }}>
              <img src={video.thumbnail ?? thumbnail(video.id)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                onError={event => { event.currentTarget.style.visibility = 'hidden'; }}/>
              <RailGlyph name="tv"/>
            </button>
            <h4 title={title}><bdi>{title}</bdi></h4>
            <p><bdi>{video.creator}</bdi> · <Trans>YouTube</Trans></p>
            <div className="tsugi-amv-discover-item-controls">
              <a className="tsugi-watch-text-action" href={youtubeAmvUrl(video.id)} target="_blank" rel="noopener noreferrer"
                aria-label={t`Open on YouTube: ${title}`}><Trans>Open on YouTube</Trans></a>
              {save && !results && <button className="tsugi-watch-text-action" type="button" disabled={saved}
                aria-label={saved ? t`${title} is saved` : t`Save ${title}`} onClick={() => { if (save(video)) setSavedNotice(t`Saved ${title} to your AMVs.`); }}>
                  {saved ? <Trans>Saved</Trans> : <Trans>Save</Trans>}
              </button>}
            </div>
          </li>;
        })}
      </ul>}
  </section>;
}
