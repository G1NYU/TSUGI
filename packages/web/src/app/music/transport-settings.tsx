import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { DEFAULT_TRANSPORT_THEME, parseTransportTheme } from '@/lib/music/player-visuals';
import type { PlayerPalette } from '@/lib/music/player-theme';
import type { VisualSettingsState } from './player-visuals';
import { Transport } from './transport';

const noop = () => {};
const previewPlayer = { paused: false, loading: false, shuffle: false, repeat: 'off' as const,
  onShuffle: noop, onPrevious: noop, onToggle: noop, onNext: noop, onRepeat: noop };

export function TransportThemeSettings({ state, palette, imported }: { state: VisualSettingsState; palette: PlayerPalette; imported: boolean }) {
  const { prefs, change, transportError } = state;
  const theme = prefs.transportTheme ?? DEFAULT_TRANSPORT_THEME;
  return <section className="tsugi-player-setting-group" aria-label={t`Transport controls`}>
    <h3><Trans>Transport controls</Trans></h3>
    <div className="tsugi-player-setting-fields">
      <label className="tsugi-player-setting-field">
        <span><Trans>Transport theme</Trans></span>
        <select className="tsugi-menu-select w-full" value={theme}
          onChange={event => change({ ...prefs, transportTheme: parseTransportTheme(event.target.value) }, 'transport')}>
          <option value="classic">{t`Classic`}</option>
          <option value="trace">{t`Trace`}</option>
          <option value="mercury">{t`Mercury`}</option>
          <option value="keys">{t`Keys`}</option>
          <option value="halo">{t`Halo`}</option>
          <option value="split">{t`Split`}</option>
          <option value="rocker">{t`Rocker`}</option>
          <option value="clutch">{t`Clutch`}</option>
          <option value="float">{t`Float`}</option>
          <option value="prism">{t`Prism`}</option>
          <option value="inkline">{t`Inkline`}</option>
        </select>
      </label>
      <div className="tsugi-player-transport-preview" aria-hidden="true">
        <Transport p={previewPlayer} palette={palette} large previewTheme={theme} />
      </div>
      <p className="tsugi-player-setting-help">
        {imported ? <Trans>Imported Studio layouts keep their original controls. This theme still applies to your mini-player, dock, and floating player.</Trans>
          : <Trans>Follows your app accent. The seek bar and artwork colors are unchanged.</Trans>}
      </p>
      {transportError && <p role="alert" className="tsugi-player-setting-error">{transportError}</p>}
    </div>
  </section>;
}
