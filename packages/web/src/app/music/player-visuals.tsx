import React from 'react';
import { InkCat } from '@/components/ink-cat';
import { paintInkCat } from '@/lib/ink-cat-motion';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { nativeMotionLevel, pcmMotionLevel, prepareMascot, readMascots, readPlayerVisuals, savePlayerVisuals, DEFAULT_SEEK_THEME, parseSeekTheme,
  CUSTOM_MASCOT_SLOTS, isCustomMascot, writeMascots, type CustomMascotSlot, type MascotLibrary, type MascotRecord, type NativeMotionSample, type PlayerVisuals } from '@/lib/music/player-visuals';

type MascotUrls = {image:string;poster:string};
const VisualsContext = React.createContext<{prefs:PlayerVisuals;urls:MascotUrls|null}>({
  prefs:{seekMotion:true,seekTheme:DEFAULT_SEEK_THEME,mascot:'off'},urls:null,
});
export const PlayerVisualsProvider = VisualsContext.Provider;
export function useVisuals() { return React.useContext(VisualsContext); }

export function useMotionAllowed() {
  const [allowed,setAllowed] = React.useState(() => !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  React.useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setAllowed(!document.hidden && !media.matches);
    sync();
    document.addEventListener('visibilitychange',sync);
    media.addEventListener('change',sync);
    return () => {
      document.removeEventListener('visibilitychange',sync);
      media.removeEventListener('change',sync);
    };
  },[]);
  return allowed;
}

/** One sampler per visible player; never attach another audio graph or
 * animate an invented signal. Update the decorative elements, not React's
 * playback tree or the accessible range input. */
export function usePlayerMotion(ref: React.RefObject<HTMLElement|null>, enabled: boolean, identity: string,
  expanded: boolean, analyser?: AnalyserNode|null, nativeMeter?: React.RefObject<NativeMotionSample|null>) {
  React.useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const samples = analyser ? new Uint8Array(analyser.fftSize) : null;
    let frame = 0, last = -Infinity;
    const paint = (level: number) => {
      const moving = level > .012;
      root.style.setProperty('--tsugi-audio-energy',moving ? level.toFixed(4) : '0');
      root.dataset.audioMotion = moving ? 'reactive' : 'still';
      for (const cat of root.querySelectorAll<SVGSVGElement>('svg.tsugi-ink-cat')) {
        paintInkCat(cat, moving ? level : 0, performance.now());
      }
      for (const image of root.querySelectorAll<HTMLImageElement>('img[data-motion-art]')) {
        const next = moving ? image.dataset.motionArt : image.dataset.staticArt;
        if (next && image.getAttribute('src') !== next) image.setAttribute('src',next);
      }
    };
    paint(0);
    const tick = (now: number) => {
      if (!root.isConnected) return;
      if (now-last >= 1000/24) {
        let level = 0;
        if (!document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && root.getClientRects().length) {
          if (analyser && samples && analyser.context.state === 'running') {
            analyser.getByteTimeDomainData(samples);
            level = pcmMotionLevel(samples);
          } else if (nativeMeter) level = nativeMotionLevel(nativeMeter.current,performance.now());
        }
        paint(level);
        last = now;
      }
      frame = requestAnimationFrame(tick);
    };
    if (enabled && (analyser || nativeMeter)) frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); paint(0); };
  },[ref,enabled,identity,expanded,analyser,nativeMeter]);
}

export function usePlayerVisualSettings() {
  const [prefs,setPrefs] = React.useState(readPlayerVisuals);
  const [library,setLibrary] = React.useState<MascotLibrary>({});
  const [unavailable,setUnavailable] = React.useState<CustomMascotSlot[]>([]);
  const selectedSlot = isCustomMascot(prefs.mascot) ? prefs.mascot : undefined;
  const record = selectedSlot ? library[selectedSlot] : undefined;
  const [urls,setUrls] = React.useState<MascotUrls|null>(null);
  const [busy,setBusy] = React.useState(true);
  const [error,setError] = React.useState('');
  const pending = React.useRef(true);
  const mounted = React.useRef(false);

  React.useEffect(() => {
    mounted.current = true;
    let active = true;
    void readMascots().then(value => {
      if (active) { setLibrary(value.library); setUnavailable(value.unavailable); }
    }).catch(() => {
      if (active) setError(t`Could not read the saved listening mascot.`);
    }).finally(() => { if (active) { pending.current = false; setBusy(false); } });
    return () => { active = false; mounted.current = false; };
  },[]);
  React.useEffect(() => {
    if (!record) { setUrls(null); return; }
    const image = URL.createObjectURL(record.image), poster = URL.createObjectURL(record.poster);
    setUrls({image,poster});
    return () => { URL.revokeObjectURL(image); URL.revokeObjectURL(poster); };
  },[record]);

  function change(value: PlayerVisuals) {
    if (savePlayerVisuals(value)) { setPrefs(value); setError(''); }
    else setError(t`Could not save the player visual preferences.`);
  }
  async function importImages(files: File[]) {
    if (pending.current || !files.length) return;
    const free = CUSTOM_MASCOT_SLOTS.filter(slot => !library[slot] && !unavailable.includes(slot));
    if (files.length > free.length) {
      setError(t`There is not enough room. Remove a custom mascot before importing more.`);
      return;
    }
    pending.current = true; setBusy(true); setError('');
    try {
      const entries = new Map<CustomMascotSlot, MascotRecord>();
      // Validate the entire selection before storing any of it.
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        entries.set(free[index], await prepareMascot(file, file.name.replace(/\.[^.]+$/, '')));
      }
      if (!mounted.current) return;
      await writeMascots(entries);
      if (!mounted.current) return;
      setLibrary(current => ({...current, ...Object.fromEntries(entries)}));
      change({...readPlayerVisuals(),mascot:free[0]});
    } catch { if (mounted.current) setError(t`Could not import the mascot. Choose a valid PNG, WebP or GIF within 4 MB and 1024 × 1024 pixels.`); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  async function removeImage(slot: CustomMascotSlot) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      await writeMascots(new Map([[slot, null]]));
      if (!mounted.current) return;
      setLibrary(current => {
        const next = {...current};
        delete next[slot];
        return next;
      });
      setUnavailable(current => current.filter(value => value !== slot));
      const saved = readPlayerVisuals();
      if (saved.mascot === slot) change({...saved,mascot:'off'});
    } catch { if (mounted.current) setError(t`Could not remove the saved mascot.`); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  return {prefs,urls,library,unavailable,busy,error,change,importImages,removeImage};

}
export type VisualSettingsState = ReturnType<typeof usePlayerVisualSettings>;

export function ListeningSpirit() {
  const {prefs,urls} = useVisuals();
  if (prefs.mascot === 'off' || (isCustomMascot(prefs.mascot) && !urls)) return null;
  return <span className="tsugi-listening-spirit" data-ui="listening-mascot" data-mascot={prefs.mascot} aria-hidden="true">
    {isCustomMascot(prefs.mascot) && urls
      ? <img alt="" src={urls.poster} data-static-art={urls.poster} data-motion-art={urls.image} />
      : <InkCat />}
  </span>;
}

export function PlayerVisualSettings({state}: {state:VisualSettingsState}) {
  const {prefs,urls,library,unavailable,busy,error,change,importImages,removeImage} = state;
  const selected = isCustomMascot(prefs.mascot) ? prefs.mascot : null;
  const count = Object.keys(library).length + unavailable.length;
  return <section className="mb-8 border-t border-[--tsugi-line] pt-8 space-y-4" aria-label={t`Seekbar and mascot`}>
    <h3 className="text-lg font-semibold"><Trans>Seekbar and mascot</Trans></h3>
    <label className="block text-sm">
      <span className="mb-2 block"><Trans>Seek bar theme</Trans></span>
      <select className="tsugi-menu-select w-full" value={prefs.seekTheme}
        onChange={e=>change({...prefs,seekTheme:parseSeekTheme(e.target.value)})}>
        <option value="pixel">{t`Pixel`}</option>
        <option value="wave">{t`Wave`}</option>
        <option value="phantom">{t`Ethereal Phantom`}</option>
        <option value="regular">{t`Regular`}</option>
        <option value="dots">{t`Dots`}</option>
        <option value="ferric">{t`Ferric`}</option>
        <option value="glass">{t`Glass`}</option>
        <option value="splice">{t`Splice`}</option>
      </select>
    </label>
    <label className="flex items-center justify-between gap-4 text-sm">
      <Trans>Reactive seek bar</Trans>
      <input type="checkbox" checked={prefs.seekMotion} onChange={e=>change({...prefs,seekMotion:e.target.checked})}
        style={{accentColor:'var(--tsugi-accent)'}} />
    </label>
    <label className="block text-sm">
      <span className="mb-2 block"><Trans>Listening mascot</Trans></span>
      <select className="tsugi-menu-select w-full" value={prefs.mascot}
        onChange={e=>change({...prefs,mascot:e.target.value as PlayerVisuals['mascot']})}>
        <option value="off">{t`Off`}</option>
        <option value="builtin">{t`Listening cat`}</option>
        {CUSTOM_MASCOT_SLOTS.map((slot, index) => {
          if (!library[slot] && slot !== selected) return null;
          const position = index + 1;
          return <option value={slot} key={slot} disabled={!library[slot]}>{library[slot]?.label || t`Custom mascot ${position}`}</option>;
        })}
      </select>
    </label>
    {urls && <img src={urls.poster} alt={t`Saved mascot preview`} className="h-16 w-16 object-contain" />}
    <label className="tsugi-primary-action inline-flex cursor-pointer items-center gap-2 text-sm">
      <Trans>Import mascot images</Trans>
      <input type="file" accept="image/png,image/webp,image/gif" className="sr-only" multiple disabled={busy || count >= CUSTOM_MASCOT_SLOTS.length}
        onChange={e=>{const files=Array.from(e.target.files ?? []);e.target.value='';void importImages(files);}} />
    </label>
    {selected && (library[selected] || unavailable.includes(selected)) && <button type="button" disabled={busy} className="tsugi-read-action text-sm" onClick={()=>void removeImage(selected)}><Trans>Remove custom image</Trans></button>}
    {unavailable.filter(slot => slot !== selected).map(slot => <button key={slot} type="button" disabled={busy} className="tsugi-read-action text-sm" onClick={()=>void removeImage(slot)}><Trans>Remove unreadable mascot</Trans></button>)}
    <p className="text-xs text-[--tsugi-muted]"><Trans>{count} of 4 custom mascot slots used</Trans></p>
    <p className="text-xs leading-5 text-[--tsugi-muted]"><Trans>Uses measured audio levels only. Custom images stay on this device; motion stops when paused, hidden, reduced motion is enabled, or audio analysis is unavailable. PNG, WebP and GIF up to 4 MB and 1024 × 1024 pixels.</Trans></p>
    {error && <p role="alert" className="text-xs text-amber-200">{error}</p>}
  </section>;
}
