import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { FiX } from 'react-icons/fi';
import type { MatrixMode } from './pixel-matrix';
import { ART_VISUAL_MODES, paintArtVisual, type ArtVisualMode } from '@/lib/music/art-visuals';
import './art-visuals.css';
import type { ArtVisualPalette } from '@/lib/music/art-visual-palette';
import type { PlayerStageId } from '@/lib/music/player-layout';
import { AUDIO_PROFILES, type AudioProfile } from '@/lib/music/audio-profiles';
import { GlobalAppearanceSettings } from '@/components/shell/global-settings';
import type { AudioBadgePreferences } from '@/lib/music/audio-badge-pack';
import { AudioBadgeSettings } from './audio-badge-settings';
import { PlayerVisualSettings, type VisualSettingsState } from './player-visuals';
import { nativeCrossfadeSeconds, type NativeCrossfadeSeconds } from '@/lib/music/youtube-music';

function artVisualLabel(mode: ArtVisualMode) {
  return mode === 'ribbon' ? t`Ribbon` : mode === 'spectrum-blocks' ? t`Spectrum blocks` : mode === 'flow' ? t`Flow` : t`Pulse field`;
}
function VisualizerPreview({mode,colors}: {mode: ArtVisualMode;colors:readonly string[]}) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    // Static illustrative preview only; live canvas always uses real audio.
    const history=Float32Array.from([.05,.15,.28,.62,.34,.12,.25,.7,.95,.48,.19,.3,.58,.22,.07,.17,.4,.12,.04]);
    ctx.clearRect(0,0,180,48);
    paintArtVisual(ctx,mode,180,48,{level:.8,history},colors);
  },[mode,colors]);
  return <canvas ref={ref} width={180} height={48} aria-hidden="true" />;
}
export function PlayerSettings({
  onClose, stage, onStage, importedName, importError,
  showHeader, onShowHeader, studioContained, onStudioContained, onImport, matrixMode, onMatrixMode,
  audioProfile, onAudioProfile, eqEnabled, eqAvailable, onEqEnabled, eqError, visualSettings,
  artworkAccentEnabled, onArtworkAccentEnabled, visualizerPrefs, visualizerColors, onVisualizerPrefs,
  crossfadeSeconds, crossfadeAvailable, onCrossfadeSeconds,
  badgePreferences, onBadgePreferences, badgeLightSurface,
}: {
  onClose(): void;
  badgePreferences: AudioBadgePreferences;
  onBadgePreferences(value:AudioBadgePreferences):void;
  badgeLightSurface:boolean;
  stage: PlayerStageId;
  onStage(value: PlayerStageId): void;
  importedName?: string;
  importError?: string;
  matrixMode: MatrixMode;
  onMatrixMode(value: MatrixMode): void;
  showHeader: boolean;
  onShowHeader(value: boolean): void;
  studioContained: boolean;
  onStudioContained(value: boolean): void;
  onImport(event: React.ChangeEvent<HTMLInputElement>): void;
  audioProfile: AudioProfile;
  onAudioProfile(profile: AudioProfile): void;
  eqEnabled: boolean;
  eqAvailable: boolean;
  onEqEnabled(value: boolean): void;
  eqError: string;
  crossfadeSeconds: NativeCrossfadeSeconds;
  crossfadeAvailable: boolean;
  onCrossfadeSeconds(value: NativeCrossfadeSeconds): void;
  visualSettings: VisualSettingsState;
  visualizerPrefs:ArtVisualPalette;
  visualizerColors:readonly string[];
  onVisualizerPrefs(value:ArtVisualPalette):void;
  artworkAccentEnabled: boolean;
  onArtworkAccentEnabled(value: boolean): void;
}) {
  const closeRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    closeRef.current?.focus({preventScroll:true});
    const sheet=closeRef.current?.closest<HTMLElement>('[role="dialog"]');
    const containFocus=(event:KeyboardEvent)=>{
      if(!sheet||event.defaultPrevented||event.isComposing||event.key!=='Tab'||document.querySelector('dialog[open]'))return;
      const controls=Array.from(sheet.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,[tabindex]')).filter(node=>
        node.tabIndex>=0&&!node.matches(':disabled')&&node.getClientRects().length>0&&
        !node.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(node).visibility==='visible');
      const first=controls[0],last=controls[controls.length-1],active=document.activeElement;
      if(!first||!last){event.preventDefault();return;}
      if(!sheet.contains(active)||(event.shiftKey?active===first:active===last)){
        event.preventDefault();(event.shiftKey?last:first).focus();
      }
    };
    document.addEventListener('keydown',containFocus);
    return ()=>document.removeEventListener('keydown',containFocus);
  }, []);

  return (
    <div className="tsugi-settings-backdrop fixed inset-0 z-[60] flex justify-end"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}>
      <aside role="dialog" aria-modal="true" aria-label={t`Player settings`}
        className="tsugi-settings-sheet h-full w-full max-w-[440px] overflow-y-auto px-7 pb-14 pt-14">
        <div className="tsugi-player-settings-head flex items-center justify-between gap-4">
          <h2 className="text-2xl font-semibold"><Trans>Player settings</Trans></h2>
          <button ref={closeRef} type="button" className="tsugi-icon-action"
            onClick={onClose} aria-label={t`Close`}>
            <FiX aria-hidden className="text-xl" />
          </button>
        </div>

        <label className="mb-9 flex items-center justify-between gap-4 text-sm">
          <Trans>Show player header</Trans>
          <input type="checkbox" checked={showHeader}
            onChange={(event) => onShowHeader(event.target.checked)}
            className="size-4" style={{accentColor:'var(--tsugi-accent)'}} />
        </label>

        {stage === 'imported' && <label className="mb-9 flex items-center justify-between gap-4 text-sm">
          <Trans>Fit Studio layout inside window</Trans>
          <input type="checkbox" checked={studioContained}
            onChange={(event) => onStudioContained(event.target.checked)}
            className="size-4" style={{accentColor:'var(--tsugi-accent)'}} />
        </label>}

        <label className="mb-8 block text-sm">
          <span className="mb-2 block text-[--tsugi-muted]"><Trans>Layout</Trans></span>
          <select aria-label={t`Player layout`} value={stage}
            onChange={(event) => onStage(event.target.value as PlayerStageId)}
            className="tsugi-menu-select w-full">
            <option value="default">{t`Gallery`}</option>
            <option value="junction">{t`Junction`}</option>
            <option value="nocturne">{t`Nocturne`}</option>
            <option value="offcut">{t`Offcut`}</option>
            {importedName && <option value="imported">{importedName}</option>}
          </select>
          <span className="mt-2 block text-xs leading-5 text-[--tsugi-muted]">
            {stage === 'default' ? <Trans>Large artwork and full-window listening controls.</Trans> : stage === 'junction' ? <Trans>Wide split workspace for artwork, lyrics and queue.</Trans> : stage === 'nocturne' ? <Trans>Full-bleed album backdrop, large cover and cinematic listening console.</Trans> : stage === 'offcut' ? <Trans>Record sleeve, editorial track title and running order, with a full-width pixel timeline.</Trans> : <Trans>Custom imported Studio composition.</Trans>}
          </span>
        </label>

        {stage !== 'imported' && <section className="mb-8 block text-sm" aria-label={t`Audio-reactive visuals`}>
          <label className="mb-2 block text-[--tsugi-muted]" htmlFor="tsugi-visualizer-mode"><Trans>Audio-reactive visuals</Trans></label>
          <select id="tsugi-visualizer-mode" aria-label={t`Pixel matrix`} className="tsugi-menu-select w-full" value={matrixMode} onChange={event => onMatrixMode(event.target.value as MatrixMode)}>
            <option value="immersive">{t`Immersive`}</option>
            <option value="minimal">{t`Minimal`}</option>
            <option value="wave">{t`Dot wave`}</option>
            <option value="columns">{t`Signal columns`}</option>
            <option value="rings">{t`Pulse rings`}</option>
            <option value="terrain">{t`Contour field`}</option>
            <option value="frequency">{t`Frequency bars`}</option>
            {ART_VISUAL_MODES.map(mode => <option key={mode} value={mode}>{artVisualLabel(mode)}</option>)}
            <option value="halo">{t`Pulsing halo`}</option>
            <option value="off">{t`Off`}</option>
          </select>
          <div className="oto-visualizer-previews" aria-label={t`Visualizer previews`}>
            {ART_VISUAL_MODES.map(mode => <button key={mode} type="button" className="oto-visualizer-choice" aria-pressed={matrixMode === mode} onClick={() => onMatrixMode(mode)}>
              <VisualizerPreview mode={mode} colors={visualizerColors}/><span>{artVisualLabel(mode)}</span>
            </button>)}
          </div>
          <div className="oto-visualizer-colors" data-ui="visualizer-colors">
            <label className="block"><span className="mb-2 block text-[--tsugi-muted]"><Trans>Visualizer colors</Trans></span>
              <select className="tsugi-menu-select w-full" aria-label={t`Visualizer colors`} value={visualizerPrefs.mode} onChange={event=>onVisualizerPrefs({...visualizerPrefs,mode:event.target.value as ArtVisualPalette['mode']})}>
                <option value="default">{t`Default spectrum`}</option><option value="artwork">{t`Artwork-derived`}</option><option value="custom">{t`Custom`}</option>
              </select>
            </label>
            {visualizerPrefs.mode==='custom'&&<div className="oto-visualizer-custom">
              <label className="oto-color-row"><span><Trans>Primary color</Trans></span><code>{visualizerPrefs.primary}</code><input type="color" aria-label={t`Primary visualizer color`} value={visualizerPrefs.primary} onChange={event=>onVisualizerPrefs({...visualizerPrefs,primary:event.target.value})}/></label>
              <label className="flex items-center justify-between gap-4"><Trans>Two-color gradient</Trans><input type="checkbox" checked={visualizerPrefs.gradient} onChange={event=>onVisualizerPrefs({...visualizerPrefs,gradient:event.target.checked})} className="size-4" style={{accentColor:'var(--tsugi-accent)'}}/></label>
              {visualizerPrefs.gradient&&<label className="oto-color-row"><span><Trans>Secondary color</Trans></span><code>{visualizerPrefs.secondary}</code><input type="color" aria-label={t`Secondary visualizer color`} value={visualizerPrefs.secondary} onChange={event=>onVisualizerPrefs({...visualizerPrefs,secondary:event.target.value})}/></label>}
            </div>}
            <p className="text-xs leading-5 text-[--tsugi-muted]"><Trans>Applies to Ribbon, Spectrum blocks, Flow and Pulse field. Artwork colors fall back to your theme when a cover cannot be sampled.</Trans></p>
          </div>
          <p className="mt-2 block text-xs leading-5 text-[--tsugi-muted]"><Trans>Static previews. Live visualizers use measured audio, or level history on native streams. Immersive and Minimal are ambient. Unsupported streams and reduced motion stay still.</Trans></p>
        </section>}
        {stage !== 'imported' && <label className="mb-8 flex items-start justify-between gap-4 text-sm">
          <span><Trans>Artwork accent</Trans><span className="mt-2 block text-xs leading-5 text-[--tsugi-muted]"><Trans>Use a readable accent from the current cover in Music only. Unavailable or restricted artwork keeps your selected theme.</Trans></span></span>
          <input type="checkbox" checked={artworkAccentEnabled} onChange={event => onArtworkAccentEnabled(event.target.checked)} className="size-4 shrink-0" />
        </label>}
        <PlayerVisualSettings state={visualSettings} />
        <div className="tsugi-player-appearance"><GlobalAppearanceSettings /></div>
        <AudioBadgeSettings preferences={badgePreferences} onChange={onBadgePreferences} lightSurface={badgeLightSurface}/>

        <section className="mb-9 border-t border-[--tsugi-line] pt-8" aria-label={t`Audio profiles`}>
          <h3 className="mb-5 text-lg font-semibold"><Trans>Audio profiles</Trans></h3>
          <label className="mb-6 block text-sm">
            <span className="mb-2 block text-[--tsugi-muted]"><Trans>Sound profile</Trans></span>
            <select className="tsugi-menu-select w-full" value={audioProfile}
              onChange={(event) => onAudioProfile(event.target.value as AudioProfile)}>
              {(Object.keys(AUDIO_PROFILES) as AudioProfile[]).map(id => (
                <option key={id} value={id}>
                  {id === 'flat' ? t`Flat` : id === 'warm' ? t`Warm`
                    : id === 'bass' ? t`Bass boost` : id === 'vocal' ? t`Vocal clarity`
                      : t`Bright`}
                </option>
              ))}
            </select>
          </label>
          <dl className="oto-eq-preview" aria-label={t`Three-band profile gains`}>
            {([
              { label:t`Low`, value:AUDIO_PROFILES[audioProfile].low },
              { label:t`Mid`, value:AUDIO_PROFILES[audioProfile].mid },
              { label:t`High`, value:AUDIO_PROFILES[audioProfile].high },
            ]).map(band => <div key={band.label}>
              <dt>{band.label}</dt>
              <dd>{band.value > 0 ? '+' : ''}{band.value} <Trans>dB</Trans></dd>
              <meter min={-6} max={6} value={band.value} aria-label={band.label} />
            </div>)}
          </dl>
          <label className="flex items-center justify-between gap-5 text-sm">
            <Trans>Enable equalizer</Trans>
            <input type="checkbox" className="size-4" disabled={!eqAvailable}
              checked={eqAvailable && eqEnabled}
              onChange={(event) => onEqEnabled(event.target.checked)}
              style={{accentColor:'var(--tsugi-accent)'}} />
          </label>
          <p className="mt-4 text-xs leading-5 text-[--tsugi-muted]">
            <Trans>The equalizer supports local audio and Windows native YouTube Music and SoundCloud. Other remote addon streams remain unmodified to avoid cross-origin audio interruptions.</Trans>
          </p>
          {eqError && <p role="alert" className="mt-3 text-xs text-amber-200">{eqError}</p>}
        </section>

        {crossfadeAvailable && <section className="mb-9 border-t border-[--tsugi-line] pt-8" aria-label={t`Playback transitions`}>
          <h3 className="mb-5 text-lg font-semibold"><Trans>Playback transitions</Trans></h3>
          <label className="block text-sm">
            <span className="mb-2 block text-[--tsugi-muted]"><Trans>Crossfade</Trans></span>
            <select className="tsugi-menu-select w-full" aria-label={t`Crossfade duration`} value={crossfadeSeconds}
              onChange={event => onCrossfadeSeconds(nativeCrossfadeSeconds(Number(event.target.value)))}>
              <option value="0">{t`Off`}</option>
              <option value="3">{t`3 seconds`}</option>
              <option value="5">{t`5 seconds`}</option>
              <option value="8">{t`8 seconds`}</option>
            </select>
          </label>
          <p className="mt-4 text-xs leading-5 text-[--tsugi-muted]"><Trans>Overlap consecutive YouTube Music tracks on Windows when the next track is ready. Applies to this session only. Shuffle and repeat-one use normal transitions.</Trans></p>
        </section>}

        <section className="mb-9 border-t border-[--tsugi-line] pt-8" aria-label={t`Keyboard shortcuts`}>
          <h3 className="mb-5 text-lg font-semibold"><Trans>Keyboard shortcuts</Trans></h3>
          <dl className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-4"><dt><Trans>Play or pause</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>Space</Trans></kbd></dd></div>
            <div className="flex items-center justify-between gap-4"><dt><Trans>Seek by ten seconds</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>← / →</Trans></kbd></dd></div>
            <div className="flex items-center justify-between gap-4"><dt><Trans>Adjust volume</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>↓ / ↑</Trans></kbd></dd></div>
            <div className="flex items-center justify-between gap-4"><dt><Trans>Previous or next track</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>Shift + ← / →</Trans></kbd></dd></div>
          </dl>
          <p className="mt-4 text-xs leading-5 text-[--tsugi-muted]"><Trans>Available in the expanded player. Focused fields, menus and buttons keep their normal keyboard controls.</Trans></p>
        </section>

        <label className="tsugi-primary-action inline-flex cursor-pointer items-center gap-2 text-sm">
          <Trans>Import Studio layout</Trans>
          <input type="file" accept=".eclipseplayer,application/json" className="sr-only"
            onChange={onImport} />
        </label>
        {importError && <p role="alert" className="mt-3 text-xs text-amber-200">{importError}</p>}
      </aside>
    </div>
  );
}
