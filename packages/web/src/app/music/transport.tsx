import React from 'react';
import { t } from '@lingui/core/macro';
import type { PlayerPalette } from '@/lib/music/player-theme';
import { parseTransportTheme, type TransportTheme } from '@/lib/music/player-visuals';
import type { MusicPlayerProps } from './player';
import { PixelMatrix } from './pixel-matrix';
import { TransportGlyph } from './transport-glyph';
import { useVisuals } from './player-visuals';
import './transport-themes.css';

type TransportState = Pick<MusicPlayerProps, 'live' | 'shuffle' | 'onShuffle' | 'onPrevious' | 'onToggle' | 'paused'
  | 'loading' | 'onNext' | 'repeat' | 'onRepeat'> & Partial<Pick<MusicPlayerProps, 'track' | 'sourceId' | 'visible'
  | 'error' | 'analyser' | 'nativeMeter' | 'visualizerUnavailable'>>;
type Action = 'shuffle' | 'previous' | 'toggle' | 'next' | 'repeat';

type Props = {
  p: TransportState;
  palette: PlayerPalette;
  large?: boolean;
  spectrum?: boolean;
  visualColors?: readonly string[];
  primaryOnly?: boolean;
  previewTheme?: TransportTheme;
};

export function Transport({ p, palette, large = false, spectrum = false, visualColors, primaryOnly = false, previewTheme }: Props) {
  const visual = useVisuals();
  const preview = previewTheme !== undefined;
  const theme = previewTheme ?? parseTransportTheme(visual.prefs.transportTheme);
  const classic = theme === 'classic';
  const baseAccent = (preview ? palette : visual.transportAccent) ?? palette;
  const playText = p.live ? (p.paused && !p.loading ? t`Tune in` : t`Stop broadcast`) : p.paused ? t`Play` : t`Pause`;
  const modeText = p.repeat === 'one' ? t`Repeat one` : p.repeat === 'all' ? t`Repeat all` : t`Repeat off`;
  const full = !primaryOnly && !p.live;
  const actions: Action[] = large && full && theme === 'halo' ? ['previous', 'toggle', 'next', 'shuffle', 'repeat']
    : theme === 'split' ? ['toggle', 'previous', 'next', 'shuffle', 'repeat']
    : ['shuffle', 'previous', 'toggle', 'next', 'repeat'];
  const labels = { shuffle: t`Shuffle`, previous: t`Previous track`, toggle: playText, next: t`Next track`, repeat: t`Repeat` };
  const brief = { shuffle: labels.shuffle, previous: t`Back`, toggle: playText, next: t`Next`, repeat: labels.repeat };
  const callbacks = {
    shuffle: () => p.onShuffle(!p.shuffle), previous: p.onPrevious, toggle: p.onToggle, next: () => p.onNext(),
    repeat: () => p.onRepeat(p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off'),
  };

  const controls = actions.filter(action => !primaryOnly || action !== 'shuffle' && action !== 'repeat').map(action => {
    const play = action === 'toggle';
    const pressed = action === 'shuffle' ? p.shuffle : action === 'repeat' ? p.repeat !== 'off' : undefined;
    const className = classic
      ? play ? 'tsugi-transport-button tsugi-play-toggle inline-flex ' + (large ? 'size-[66px]' : 'size-11') + ' items-center justify-center disabled:opacity-50'
        : 'tsugi-control inline-flex size-10 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 tsugi-transport-button'
      : 'tsugi-transport-button tsugi-themed-transport-key';
    const glyph = <><TransportGlyph action={action} repeatOne={p.repeat === 'one'}
      paused={p.paused && !(p.live && p.loading)} className={play ? (large ? 'text-4xl' : 'text-3xl') : (large ? 'text-2xl' : 'text-xl')} />
      {!classic && large && (theme === 'keys' || theme === 'split' && play) &&
        <span className="tsugi-transport-key-label" aria-hidden="true">{brief[action]}</span>}</>;
    if (preview) return <span key={action} className={className} data-transport-action={action} data-preview-pressed={pressed || undefined}>{glyph}</span>;
    return <button key={action} type="button" className={className} aria-label={labels[action]} data-transport-action={action}
      aria-pressed={pressed} aria-description={action === 'repeat' ? modeText : undefined}
      disabled={play ? p.loading && !p.live : p.live} title={action === 'repeat' ? modeText : labels[action]}
      onClick={callbacks[action]}>{glyph}</button>;
  });
  return <div className={`oto-transport flex items-center justify-center ${large ? 'gap-3' : 'gap-1'}`}
    data-transport-theme={theme} data-transport-density={large ? 'large' : 'compact'} data-transport-primary={primaryOnly || undefined}
    data-transport-live={p.live || undefined} data-transport-preview={preview || undefined}
    data-transport-spectrum={!preview && spectrum && !p.live ? 'on' : undefined}
    style={{'--transport-ink':palette.foreground,'--transport-muted':palette.muted,'--transport-accent':palette.accent,
      '--transport-theme-accent':baseAccent.accent,'--transport-theme-on-accent':baseAccent.accentText} as React.CSSProperties}>
    {!preview && spectrum && !p.live && <PixelMatrix key={JSON.stringify([p.sourceId,p.track?.id])} mode="frequency" placement="transport"
      accent={palette.accent} visualColors={visualColors} paused={p.paused || p.loading || p.visible === false || !!p.error || !!p.visualizerUnavailable}
      analyser={p.analyser} nativeMeter={p.nativeMeter} />}
    {classic ? controls : <div className="tsugi-themed-transport-bank">{controls}</div>}
  </div>;
}
