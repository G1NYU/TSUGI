import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { PlayerSettingChoice } from './player-setting-choice';
import { supportsBrowserMusicOutput } from '@/lib/music/browser-output';

export function useBrowserMusicOutputs(enabled = true) {
  const [devices,setDevices] = React.useState<MediaDeviceInfo[]>([]);
  const [error,setError] = React.useState(false);
  const [running,setRunning] = React.useState(true);
  const [version,reload] = React.useReducer(n=>n+1,0);
  const supported = supportsBrowserMusicOutput();
  React.useEffect(() => {
    if (!supported || !enabled) return;
    let active=true;
    const refresh = () => {
      setRunning(true);
      void navigator.mediaDevices.enumerateDevices().then(items => {
        if (!active) return;
        setDevices(items.filter(item => item.kind === 'audiooutput' && item.deviceId && item.deviceId !== 'default' && item.deviceId !== 'communications'));
        setError(false);
      }, () => { if (active) {setDevices([]);setError(true);} }).finally(()=>{if(active)setRunning(false);});
    };
    refresh();
    navigator.mediaDevices.addEventListener('devicechange',refresh);
    return () => {active=false;navigator.mediaDevices.removeEventListener('devicechange',refresh);};
  }, [supported,enabled,version]);
  return {supported,devices,error,running:enabled&&supported&&running,reload};
}

export function BrowserMusicOutputSettings({ value, onChange }: { value: string; onChange(deviceId: string): void }) {
  const {supported,devices,error}=useBrowserMusicOutputs();
  if (!supported) return null;
  return <section className="tsugi-source-section" aria-label={t`Browser audio output`}>
    <h3 className="tsugi-settings-section-header"><Trans>Browser audio output</Trans></h3>
    <PlayerSettingChoice name={t`Output device`} label={t`Output device`} value={value || 'system'}
      onValueChange={device => onChange(device === 'system' ? '' : device)}>
      <option value="system">{t`System default`}</option>
      {value && !devices.some(device=>device.deviceId===value) && <option value={value}>{t`Selected device unavailable`}</option>}
      {devices.map((device,i) => {
        const number = i + 1;
        return <option key={device.deviceId} value={device.deviceId}>{device.label || t`Audio device ${number}`}</option>;
      })}
    </PlayerSettingChoice>
    <p className="text-sm text-[--tsugi-muted]"><Trans>Applies to local files and streams played by the browser engine. Selecting a device pauses playback so you can resume on the new output. If it disconnects, TSUGI won’t switch to your speakers. Device choice lasts until TSUGI closes.</Trans></p>
    {error && <p role="status"><Trans>TSUGI couldn’t list audio devices. The system default is still available.</Trans></p>}
  </section>;
}
