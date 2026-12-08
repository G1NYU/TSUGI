import type { CSSProperties } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { NOVEL_READER_DEFAULTS, type NovelReaderPreferences } from './novel-reader-preferences';

export function novelReadingStyle(value: NovelReaderPreferences): CSSProperties {
  return {
    fontSize: value.fontSize,
    maxWidth: value.lineWidth + 'ch',
    lineHeight: value.lineHeight,
    textAlign: value.align,
    '--novel-paragraph-gap': value.paragraphGap + 'em',
  } as CSSProperties;
}

type Slider = 'fontSize' | 'lineWidth' | 'lineHeight' | 'paragraphGap';
export function NovelReaderSettings({ value, onChange, preview = false }: {
  value: NovelReaderPreferences; onChange(value: NovelReaderPreferences): void; preview?: boolean;
}) {
  function range(key: Slider, label: string, min: number, max: number, step: number, unit: string) {
    return <label className="tsugi-novel-setting-row">
      <span>{label}</span>
      <input aria-label={label} type="range" min={min} max={max} step={step} value={value[key]}
        onChange={event => onChange({ ...value, [key]: Number(event.target.value) })}/>
      <output aria-hidden="true">{value[key].toFixed(step === 1 ? 0 : 1)}{unit}</output>
    </label>;
  }
  return <div className="tsugi-novel-preferences" data-ui="novel-reader-settings">
    <p className="tsugi-novel-feedback"><Trans>Applies to chapters opened from Light Novel sources. Local EPUB and PDF files use Books settings.</Trans></p>
    <div className="tsugi-novel-setting-rows">
      <label className="tsugi-novel-setting-row"><span><Trans>Paper</Trans></span>
        <select className="tsugi-read-input" aria-label={t`Paper`} value={value.paper} onChange={event => onChange({ ...value, paper: event.target.value as NovelReaderPreferences['paper'] })}>
          <option value="app"><Trans>Follow app</Trans></option>
          <option value="dark"><Trans>Dark</Trans></option><option value="paper"><Trans>Sepia</Trans></option><option value="light"><Trans>Light</Trans></option>
        </select>
      </label>
      <label className="tsugi-novel-setting-row"><span><Trans>Typeface</Trans></span>
        <select className="tsugi-read-input" aria-label={t`Typeface`} value={value.font} onChange={event => onChange({ ...value, font: event.target.value as NovelReaderPreferences['font'] })}>
          <option value="app"><Trans>App font</Trans></option><option value="serif"><Trans>Serif</Trans></option>
        </select>
      </label>
      {range('fontSize', t`Text size`, 14, 34, 1, ' px')}
      {range('lineWidth', t`Line width`, 36, 90, 1, '')}
      {range('lineHeight', t`Line spacing`, 1.2, 2.2, 0.1, '')}
      {range('paragraphGap', t`Paragraph spacing`, 0.5, 1.8, 0.1, '')}
      <label className="tsugi-novel-setting-row"><span><Trans>Text alignment</Trans></span>
        <select className="tsugi-read-input" aria-label={t`Text alignment`} value={value.align} onChange={event => onChange({ ...value, align: event.target.value === 'justify' ? 'justify' : 'start' })}>
          <option value="start"><Trans>Start</Trans></option><option value="justify"><Trans>Justified</Trans></option>
        </select>
      </label>
      <label className="tsugi-novel-setting-row tsugi-novel-setting-toggle">
        <span><Trans>Use left and right arrows to change chapters</Trans></span>
        <input type="checkbox" checked={value.chapterKeys} onChange={event => onChange({ ...value, chapterKeys: event.target.checked })}/>
      </label>
    </div>
    {preview && <div className="tsugi-novel-setting-preview">
      <h3><Trans>Preview</Trans></h3>
      <div className="tsugi-lnreader-copy" data-novel-paper={value.paper} data-novel-font={value.font} style={novelReadingStyle(value)}>
        <p><Trans>The last light lingered in the window. She turned the page and let the quiet settle in.</Trans></p>
        <p><Trans>By the time the rain began, the house was still.</Trans></p>
      </div>
    </div>}
    <button className="tsugi-read-action tsugi-novel-reset" type="button" onClick={() => onChange({ ...NOVEL_READER_DEFAULTS })}><Trans>Reset Light Novel settings</Trans></button>
  </div>;
}
