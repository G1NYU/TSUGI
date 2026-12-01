import React from 'react';
import { storage } from '@/lib/storage';
import { resolveGlobalPalette } from '@/components/shell/global-settings';
import { deriveArtworkAccent, sampleArtworkHue } from '@/lib/music/artwork-accent';

const KEY = 'tsugi-music-artwork-accent-v1';

export function useMusicArtworkAccent(root: React.RefObject<HTMLElement | null>, active: boolean, source: string | undefined, expanded: boolean) {
  const [enabled, setEnabled] = React.useState(() => storage.get<boolean>(KEY) === true);
  const [palette, setPalette] = React.useState(resolveGlobalPalette);
  const [sample, setSample] = React.useState<{ source: string; hue: number | null } | null>(null);
  const changeEnabled = React.useCallback((next: boolean) => {
    storage.set(KEY, next);
    setEnabled(next);
    if (!next) setSample(null);
  }, []);
  React.useEffect(() => {
    const sync = () => setPalette(resolveGlobalPalette());
    window.addEventListener('tsugi-theme-change', sync);
    window.addEventListener('tsugi-eclipse-appearance-change', sync);
    return () => {
      window.removeEventListener('tsugi-theme-change', sync);
      window.removeEventListener('tsugi-eclipse-appearance-change', sync);
    };
  }, []);
  React.useEffect(() => {
    const element = root.current;
    if (!enabled || !active || !source || !element) { setSample(null); return; }
    const selector = expanded ? '[data-ui="tsugi-album-backdrop"] img' : '[data-ui="music-workspace-backdrop"] img';
    const read = () => {
      const image = element.querySelector<HTMLImageElement>(selector);
      const hue = image ? sampleArtworkHue(image) : null;
      setSample(previous => previous?.source === source && previous.hue === hue ? previous : { source, hue });
    };
    const artworkEvent = (event: Event) => {
      if (event.target instanceof HTMLImageElement && event.target.matches(selector)) read();
    };
    element.addEventListener('load', artworkEvent, true);
    element.addEventListener('error', artworkEvent, true);
    read();
    return () => {
      element.removeEventListener('load', artworkEvent, true);
      element.removeEventListener('error', artworkEvent, true);
    };
  }, [root, active, source, expanded, enabled]);
  const hue = enabled && active && sample?.source === source ? sample?.hue ?? null : null;
  const accent = React.useMemo(() => deriveArtworkAccent(palette, hue), [palette, hue]);
  return { enabled, changeEnabled, accent };
}
