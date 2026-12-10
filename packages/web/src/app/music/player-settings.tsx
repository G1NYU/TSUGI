import type { PlayerPalette } from '@/lib/music/player-theme';
import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { FiChevronRight, FiX } from 'react-icons/fi';
import type { MatrixMode } from './pixel-matrix';
import { isArtVisualMode, paintArtVisual } from '@/lib/music/art-visuals';
import { isReactiveMatrix, paintDotWave, paintReactiveMatrix, paintTransportSpectrum } from '@/lib/music/pixel-patterns';
import { visualInk } from '@/lib/music/visual-ink';
import { CLASSIC_PREVIEWS, RADIAL_PREVIEWS, WAVE_PREVIEWS, VisualizerOptions, visualizerLabel } from './visualizer-options';
import './art-visuals.css';
import './player-settings.css';
import type { ArtVisualPalette } from '@/lib/music/art-visual-palette';
import type { PlayerStageId } from '@/lib/music/player-layout';
import { AUDIO_PROFILES, type AudioProfile } from '@/lib/music/audio-profiles';
import { GlobalAppearanceSettings } from '@/components/shell/global-settings';
import type { AudioBadgePreferences } from '@/lib/music/audio-badge-pack';
import { AudioBadgeSettings } from './audio-badge-settings';
import { ListeningMascotSettings, SeekBarSettings, type VisualSettingsState } from './player-visuals';
import { TransportThemeSettings } from './transport-settings';
import { nativeCrossfadeSeconds, type NativeCrossfadeSeconds } from '@/lib/music/youtube-music';

function VisualizerPreview({mode,colors,accent}: {mode: MatrixMode;colors?:readonly string[];accent:string}) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const node=ref.current, ctx = node?.getContext('2d');
    if (!node || !ctx) return;
    // Static illustrative preview only; the live canvas uses measured audio.
    const history=Float32Array.from([.02,.08,.23,.49,.21,.12,.17,.73,.92,.59,.22,.07,.63,.24,.14,.12,.38,.15,.04]);
    const wave=Float32Array.from([.05,-.2,.12,-.3,.24,-.58,.2,-.44,.67,-.51,.13,-.39,.24,.01,.46,.32,.61,.41,.78]);
    const pcm=mode==='wave'||mode.startsWith('wave-')?Uint8Array.from({length:256},(_,i)=>{
      const sample=i/255*(wave.length-1),lo=Math.floor(sample),hi=Math.min(wave.length-1,lo+1);
      return Math.round(128+118*(wave[lo]*(1-(sample-lo))+wave[hi]*(sample-lo)));
    }):undefined;
    const {width,height}=node,signal={level:.8,history,pcm};
    ctx.clearRect(0,0,width,height);
    ctx.fillStyle=colors?.length?visualInk(ctx,width,colors,mode==='rings'?[width/2,height*.48]:undefined):accent;
    if(isArtVisualMode(mode))paintArtVisual(ctx,mode,width,height,signal,colors);
    else if(mode==='frequency')paintTransportSpectrum(ctx,width,height,signal);
    else if(mode==='wave')paintDotWave(ctx,width,height,signal,true);
    else if(isReactiveMatrix(mode))paintReactiveMatrix(ctx,mode,width,height,signal,colors);
  },[mode,colors,accent]);
  return <canvas ref={ref} width={176} height={88} aria-hidden="true" />;
}
export function PlayerSettings({
  onClose, stage, onStage, importedName, importError,
  showHeader, onShowHeader, studioContained, onStudioContained, onImport, matrixMode, onMatrixMode,
  audioProfile, onAudioProfile, eqEnabled, eqAvailable, onEqEnabled, eqError, visualSettings,
  artworkAccentEnabled, onArtworkAccentEnabled, visualizerPrefs, visualizerColors, visualizerAccent, onVisualizerPrefs, seekPalette, transportPalette,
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
  visualizerAccent:string;
  seekPalette:PlayerPalette;
  transportPalette:PlayerPalette;
  onVisualizerPrefs(value:ArtVisualPalette):void;
  artworkAccentEnabled: boolean;
  onArtworkAccentEnabled(value: boolean): void;
}) {
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const [showVisualPreviews,setShowVisualPreviews] = React.useState(false);
  const previewColors=visualizerPrefs.mode==='default'?undefined:visualizerColors;
  const previews=(modes:readonly MatrixMode[])=><div className="oto-visualizer-previews">
    {modes.map(mode=><button key={mode} type="button" className="oto-visualizer-choice" data-visualizer={mode} aria-pressed={matrixMode===mode} onClick={()=>onMatrixMode(mode)}>
      <VisualizerPreview mode={mode} colors={previewColors} accent={visualizerAccent}/><span>{visualizerLabel(mode)}</span>
    </button>)}
  </div>;

  React.useEffect(() => {
    closeRef.current?.focus({preventScroll:true});
    const sheet=closeRef.current?.closest<HTMLElement>('[role="dialog"]');
    const containFocus=(event:KeyboardEvent)=>{
      if(!sheet||event.defaultPrevented||event.isComposing||event.key!=='Tab'||document.querySelector('dialog[open]'))return;
      const controls=Array.from(sheet.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,summary,[tabindex]')).filter(node=>
        (node.tagName==='SUMMARY'||node.tabIndex>=0)&&!node.matches(':disabled')&&node.getClientRects().length>0&&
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
        className="tsugi-settings-sheet h-full w-full max-w-[440px] tsugi-player-preferences overflow-y-auto">
        <div className="tsugi-player-settings-head flex items-center justify-between gap-4">
          <h2><Trans>Player settings</Trans></h2>
          <button ref={closeRef} type="button" className="tsugi-icon-action"
            onClick={onClose} aria-label={t`Close`}>
            <FiX aria-hidden className="text-xl" />
          </button>
        </div>

        <section className="tsugi-player-setting-group" aria-label={t`Layout`}>
          <h3><Trans>Layout</Trans></h3>
          <div className="tsugi-player-setting-fields">
            <label className="tsugi-player-setting-field">
              <span className="sr-only"><Trans>Player layout</Trans></span>
              <select aria-label={t`Player layout`} value={stage}
                onChange={(event) => onStage(event.target.value as PlayerStageId)}
                className="tsugi-menu-select w-full">
                <option value="default">{t`Gallery`}</option>
                <option value="junction">{t`Junction`}</option>
                <option value="nocturne">{t`Nocturne`}</option>
                <option value="offcut">{t`Offcut`}</option>
                {importedName && <option value="imported">{importedName}</option>}
              </select>
            </label>
            <p className="tsugi-player-setting-help">
              {stage === 'default' ? <Trans>Large artwork and full-window listening controls.</Trans> : stage === 'junction' ? <Trans>Split workspace for artwork, lyrics and queue.</Trans> : stage === 'nocturne' ? <Trans>Full-bleed album backdrop and large cover.</Trans> : stage === 'offcut' ? <Trans>Record sleeve, running order and a full-width timeline.</Trans> : <Trans>Custom imported Studio layout.</Trans>}
            </p>
            <label className="flex items-center justify-between gap-4 text-sm">
              <Trans>Show player header</Trans>
              <input type="checkbox" checked={showHeader} onChange={(event) => onShowHeader(event.target.checked)} />
            </label>
            {stage === 'imported' && <label className="flex items-center justify-between gap-4 text-sm">
              <Trans>Fit Studio layout inside window</Trans>
              <input type="checkbox" checked={studioContained} onChange={(event) => onStudioContained(event.target.checked)} />
            </label>}
          </div>
        </section>

        <TransportThemeSettings state={visualSettings} palette={transportPalette} imported={stage === 'imported'} />
        <SeekBarSettings state={visualSettings} palette={seekPalette} imported={stage === 'imported'} />

        {stage !== 'imported' && <section className="tsugi-player-setting-group tsugi-player-visualizer" aria-label={t`Audio-reactive visuals`}>
          <h3><Trans>Audio-reactive visuals</Trans></h3>
          <select id="tsugi-visualizer-mode" aria-label={t`Pixel matrix`} className="tsugi-menu-select w-full" value={matrixMode} onChange={event => onMatrixMode(event.target.value as MatrixMode)}>
            <VisualizerOptions />
          </select>
          <div className="oto-visualizer-colors" data-ui="visualizer-colors">
            <label className="block"><span className="mb-2 block text-[--tsugi-muted]"><Trans>Visualizer colors</Trans></span>
              <select className="tsugi-menu-select w-full" aria-label={t`Visualizer colors`} value={visualizerPrefs.mode} onChange={event=>onVisualizerPrefs({...visualizerPrefs,mode:event.target.value as ArtVisualPalette['mode']})}>
                <option value="default">{t`Preset colors`}</option><option value="artwork">{t`Artwork-derived`}</option><option value="custom">{t`Custom`}</option>
              </select>
            </label>
            {visualizerPrefs.mode==='custom'&&<div className="oto-visualizer-custom">
              <label className="oto-color-row"><span><Trans>Primary color</Trans></span><code>{visualizerPrefs.primary}</code><input type="color" aria-label={t`Primary visualizer color`} value={visualizerPrefs.primary} onChange={event=>onVisualizerPrefs({...visualizerPrefs,primary:event.target.value})}/></label>
              <label className="flex items-center justify-between gap-4"><Trans>Two-color gradient</Trans><input type="checkbox" checked={visualizerPrefs.gradient} onChange={event=>onVisualizerPrefs({...visualizerPrefs,gradient:event.target.checked})} className="size-4" style={{accentColor:'var(--tsugi-accent)'}}/></label>
              {visualizerPrefs.gradient&&<label className="oto-color-row"><span><Trans>Secondary color</Trans></span><code>{visualizerPrefs.secondary}</code><input type="color" aria-label={t`Secondary visualizer color`} value={visualizerPrefs.secondary} onChange={event=>onVisualizerPrefs({...visualizerPrefs,secondary:event.target.value})}/></label>}
            </div>}
            {visualizerPrefs.mode === 'artwork' && <p className="tsugi-player-setting-help"><Trans>Falls back to theme colors when the cover cannot be sampled.</Trans></p>}
          </div>
          <details className="oto-visualizer-gallery" onToggle={event=>{
            if(event.target===event.currentTarget)setShowVisualPreviews(event.currentTarget.open);
          }}>
            <summary><FiChevronRight aria-hidden /><Trans>Browse visualizer previews</Trans></summary>
            {showVisualPreviews && <>
            <h4><Trans>Waveforms and spectra</Trans></h4>
            {previews(WAVE_PREVIEWS)}
            <h4><Trans>Radial</Trans></h4>
            {previews(RADIAL_PREVIEWS)}
            <details className="oto-visualizer-classic" open={CLASSIC_PREVIEWS.some(mode=>mode===matrixMode)||undefined}>
              <summary><Trans>Classic visuals</Trans></summary>
              {previews(CLASSIC_PREVIEWS)}
            </details>
            <p className="tsugi-player-setting-help"><Trans>Static previews. During playback, unsupported streams and reduced motion stay still.</Trans></p>
            </>}
          </details>
        </section>}
        <ListeningMascotSettings state={visualSettings} />
        <section className="tsugi-player-setting-group tsugi-player-appearance" aria-label={t`Appearance`}>
          <GlobalAppearanceSettings />
          {stage !== 'imported' && <>
            <label className="flex items-center justify-between gap-4 text-sm">
              <Trans>Artwork accent</Trans>
              <input type="checkbox" checked={artworkAccentEnabled} onChange={event => onArtworkAccentEnabled(event.target.checked)} />
            </label>
            <p className="tsugi-player-setting-help"><Trans>Uses the current cover to tint Music. Other workspaces keep the app accent.</Trans></p>
          </>}
        </section>
        <AudioBadgeSettings preferences={badgePreferences} onChange={onBadgePreferences} lightSurface={badgeLightSurface}/>

        <section className="tsugi-player-setting-group" aria-label={t`Audio profiles`}>
          <h3><Trans>Audio profiles</Trans></h3>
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

        {crossfadeAvailable && <section className="tsugi-player-setting-group" aria-label={t`Playback transitions`}>
          <h3><Trans>Playback transitions</Trans></h3>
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

        <details className="tsugi-player-setting-group tsugi-player-keyboard">
          <summary><FiChevronRight aria-hidden /><Trans>Keyboard shortcuts</Trans></summary>
          <dl className="space-y-3 text-sm">
            <div className="flex items-center justify-between gap-4"><dt><Trans>Play or pause</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>Space</Trans></kbd></dd></div>
            <div className="flex items-center justify-between gap-4"><dt><Trans>Seek by ten seconds</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>← / →</Trans></kbd></dd></div>
            <div className="flex items-center justify-between gap-4"><dt><Trans>Adjust volume</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>↓ / ↑</Trans></kbd></dd></div>
            <div className="flex items-center justify-between gap-4"><dt><Trans>Previous or next track</Trans></dt><dd><kbd className="text-[--tsugi-muted]"><Trans>Shift + ← / →</Trans></kbd></dd></div>
          </dl>
          <p className="mt-4 text-xs leading-5 text-[--tsugi-muted]"><Trans>Available in the expanded player when you are not editing a field.</Trans></p>
        </details>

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
