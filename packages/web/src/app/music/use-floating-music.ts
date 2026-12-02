import React from 'react';
import { appBridge } from '@/lib/hosts/shell/bridge';
import { finiteRange, floatingArtwork, floatingPalette, floatingCommandAllowed, type FloatingSnapshot } from '@/lib/music/floating-player';
import type { PlayerPalette } from '@/lib/music/player-theme';
import type { MusicPlayerProps } from './player';

/** The second window never owns playback. Its controls are checked against the current main-player epoch. */
export function useFloatingMusic(p: MusicPlayerProps, palette: PlayerPalette) {
  const available = !!appBridge()?.musicFloating;
  const [open, setOpen] = React.useState(false);
  const duration = finiteRange(p.duration, 864000);
  const active = !!p.track && p.playbackAllowed === true && !p.error;
  const snapshot: FloatingSnapshot = {
    epoch: p.playbackEpoch ?? 0, available: active, title: active ? p.track!.title.slice(0, 512) : '',
    artist: active ? (p.track!.artist ?? '').slice(0, 512) : '', artwork: active ? floatingArtwork(p.track!.artworkURL) : null,
    paused: p.paused, loading: p.loading, duration, position: finiteRange(p.position, duration),
    volume: finiteRange(p.volume, 1), shuffle: p.shuffle, repeat: p.repeat, palette: floatingPalette(palette),
  };
  const current = React.useRef({ p, snapshot });
  current.current = { p, snapshot };
  const sent = React.useRef('');
  React.useEffect(() => {
    const bridge = appBridge();
    if (!bridge?.musicFloating) return;
    return bridge.subscribe(message => {
      if (message.type === 'music-floating') {
        sent.current = '';
        setOpen(message.value);
      }
      if (message.type !== 'music-floating-command') return;
      const { p: player, snapshot: now } = current.current;
      if (!floatingCommandAllowed(message.epoch, message.command, now)) return;
      const command = message.command;
      switch (command.action) {
        case 'toggle': player.onToggle(); break;
        case 'previous': player.onPrevious(); break;
        case 'next': player.onNext(); break;
        case 'seek': player.onSeek(command.value); break;
        case 'volume': player.onVolume(command.value); break;
        case 'shuffle': player.onShuffle(!player.shuffle); break;
        case 'repeat': player.onRepeat(player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off'); break;
      }
    });
  }, []);
  React.useEffect(() => {
    if (!open || !available) return;
    const serialized = JSON.stringify(snapshot);
    if (serialized === sent.current) return;
    sent.current = serialized;
    appBridge()?.send({ type: 'music-floating-state', snapshot });
  }, [open, available, snapshot]);
  return { available, open, toggle: () => appBridge()?.send({ type: 'music-floating', value: !open }) };
}
