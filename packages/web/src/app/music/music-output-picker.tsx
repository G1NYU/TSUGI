import React from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Popover } from '@aiostreams/ui/popover';
import { FiSpeaker } from 'react-icons/fi';
import { BrushCheck, BrushRefresh, BrushPlay } from '@/components/tsugi-icons';
import { useNativeMusicOutputs } from './native-music-output-settings';
import { useBrowserMusicOutputs } from './audio-output-settings';
import './music-output-picker.css';

export type QuickMusicOutput = {
  engine: 'native' | 'browser';
  /** null means the explicit route belongs to the other audio engine. */
  selected: string | null;
  select(id: string): void;
};

export function MusicOutputPicker({output,paused,loading,identity,onResume,className}: {
  output: QuickMusicOutput; paused: boolean; loading: boolean; identity: string;
  onResume(): void; className: string;
}) {
  const [open,setOpen]=React.useState(false);
  const [resumePending,setResumePending]=React.useState(false);
  const native=useNativeMusicOutputs(open&&output.engine==='native');
  const browser=useBrowserMusicOutputs(open&&output.engine==='browser');
  const isNative=output.engine==='native';
  const available=isNative?native.available:browser.supported;
  const running=isNative?native.running:browser.running;
  const error=isNative?native.error:browser.error;
  const reload=isNative?native.reload:browser.reload;
  const devices=isNative?native.devices:browser.devices.map((device,i)=>{
    const number=i+1;
    return {id:device.deviceId,label:device.label||t`Audio device ${number}`};
  });
  const selected=output.selected;
  const missing=!!selected&&selected!=='system'&&!devices.some(device=>device.id===selected);
  const close=()=>{setOpen(false);setResumePending(false);};
  React.useEffect(()=>{setOpen(false);setResumePending(false);},[identity,output.engine]);
  if(!available)return null;
  const select=(id:string)=>{
    if(id===selected)return;
    if(!paused)setResumePending(true);
    output.select(id);
  };
  return <Popover open={open} onOpenChange={next=>{if(next)setOpen(true);else close();}}
    modal={false} side="top" align="end" sideOffset={10} collisionPadding={12}
    aria-label={t`Audio output`} className="oto-output-picker"
    onOpenAutoFocus={undefined} onEscapeKeyDown={event=>{event.preventDefault();event.stopPropagation();close();}}
    trigger={<button type="button" className={className+" oto-output-trigger"} data-ui="music-output-trigger"
      disabled={loading} aria-label={t`Audio output`} title={t`Audio output`}><FiSpeaker aria-hidden /></button>}>
    <header className="oto-output-heading">
      <h3><Trans>Audio output</Trans></h3>
      <button type="button" className="oto-output-refresh" aria-label={t`Refresh devices`} title={t`Refresh devices`} disabled={running} onClick={reload}><BrushRefresh aria-hidden/></button>
    </header>
    <p className="oto-output-hint"><Trans>Choose a device paired with Windows. Switching outputs pauses playback.</Trans></p>
    {selected===null&&<p role="status" className="oto-output-hint"><Trans>The previous output uses a different audio engine. Choose an output for this track.</Trans></p>}
    <div className="oto-output-list" role="group" aria-label={t`Available audio devices`}>
      <button type="button" aria-pressed={selected==='system'} onClick={()=>select('system')}>
        <FiSpeaker aria-hidden/><span><Trans>System default</Trans></span>{selected==='system'&&<BrushCheck className="oto-output-check" aria-hidden/>}
      </button>
      {missing&&!running&&<button type="button" disabled aria-pressed="true"><FiSpeaker aria-hidden/><span><Trans>Selected device unavailable</Trans></span><BrushCheck className="oto-output-check" aria-hidden/></button>}
      {devices.map(device=><button type="button" key={device.id} title={device.label} disabled={running}
        aria-pressed={selected===device.id} onClick={()=>select(device.id)}>
        <FiSpeaker aria-hidden/><span>{device.label}</span>{selected===device.id&&<BrushCheck className="oto-output-check" aria-hidden/>}
      </button>)}
    </div>
    {running?<p role="status" className="oto-output-hint"><Trans>Checking audio devices…</Trans></p>:error?
      <p role="status" className="oto-output-hint"><Trans>Could not list devices. System default is still available.</Trans></p>:
      !devices.length&&<p className="oto-output-hint"><Trans>No other outputs found. Connect a speaker or headset in Windows and refresh.</Trans></p>}
    {resumePending&&paused&&<button type="button" className="oto-output-resume" disabled={loading} onClick={()=>{onResume();close();}}><BrushPlay aria-hidden/><Trans>Resume playback</Trans></button>}
  </Popover>;
}
