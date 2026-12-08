import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { EPUB_CUSTOM_WIDTH, EPUB_DEFAULTS, PDF_DEFAULTS, type BookReaderPreferences, type EbookTone } from './book-reader-preferences';

function PaperOptions() {
  return <>
    <option value="dark"><Trans>Dark</Trans></option>
    <option value="paper"><Trans>Sepia</Trans></option>
    <option value="light"><Trans>Light</Trans></option>
  </>;
}

export function BookReaderSettings({ format, value, onChange, onResetToDefaults }: {
  format: 'epub' | 'pdf';
  value: BookReaderPreferences;
  onChange(next: BookReaderPreferences): void;
  onResetToDefaults?: () => void;
}) {
  const { epub, pdf } = value;
  const { customWidth } = epub;
  const setEpub = (patch: Partial<typeof epub>) => onChange({ ...value, epub: { ...epub, ...patch } });
  const setPdf = (patch: Partial<typeof pdf>) => onChange({ ...value, pdf: { ...pdf, ...patch } });
  return format === 'epub' ? <>
    <h3 className="tsugi-book-settings-group"><Trans>Text</Trans></h3>
    <label><span><Trans>Font size</Trans></span><input type="range" min={12} max={42} value={epub.font} onChange={event => setEpub({ font: Number(event.target.value) })}/><span className="tsugi-book-value" aria-hidden="true">{epub.font} px</span></label>
    <label><span><Trans>Typeface</Trans></span><select className="tsugi-read-input" value={epub.family} onChange={event => setEpub({ family: event.target.value as typeof epub.family })}><option value="serif"><Trans>Serif</Trans></option><option value="sans"><Trans>Sans-serif</Trans></option><option value="publisher"><Trans>Publisher font</Trans></option></select></label>
    <label><span><Trans>Line spacing</Trans></span><input type="range" min={1.35} max={2.15} step={0.05} value={epub.line} onChange={event => setEpub({ line: Number(event.target.value) })}/><span className="tsugi-book-value" aria-hidden="true">{epub.line.toFixed(2)}</span></label>
    <label><span><Trans>Paragraph spacing</Trans></span><select className="tsugi-read-input" value={epub.paragraphSpacing ?? ''} onChange={event => setEpub({ paragraphSpacing: event.target.value === '' ? null : Number(event.target.value) })}>
      <option value=""><Trans>Publisher default</Trans></option>
      <option value="0"><Trans>None</Trans></option>
      <option value="0.35"><Trans>Compact</Trans></option>
      <option value="0.6"><Trans>Balanced</Trans></option>
      <option value="0.9"><Trans>Roomy</Trans></option>
      <option value="1.2"><Trans>Extra room</Trans></option>
    </select></label>
    <label><span><Trans>Text alignment</Trans></span><select className="tsugi-read-input" value={epub.alignment} onChange={event => setEpub({ alignment: event.target.value as typeof epub.alignment })}><option value="publisher"><Trans>Publisher default</Trans></option><option value="start"><Trans>Align to start</Trans></option><option value="justify"><Trans>Justified</Trans></option></select></label>
    <h3 className="tsugi-book-settings-group"><Trans>Page</Trans></h3>
    <label><span><Trans>Reading width</Trans></span><select className="tsugi-read-input" value={epub.measure} onChange={event => setEpub({ measure: event.target.value as typeof epub.measure })}><option value="narrow"><Trans>Narrow</Trans></option><option value="balanced"><Trans>Balanced</Trans></option><option value="wide"><Trans>Wide</Trans></option><option value="custom"><Trans>Custom</Trans></option></select></label>
    {epub.measure === 'custom' && <label>
      <span><Trans>Maximum width</Trans></span>
      <input type="range" min={EPUB_CUSTOM_WIDTH.min} max={EPUB_CUSTOM_WIDTH.max} step={EPUB_CUSTOM_WIDTH.step} value={customWidth}
        aria-valuetext={t`${customWidth} pixels`} onChange={event => setEpub({ customWidth: Number(event.target.value) })}/>
      <span className="tsugi-book-value tsugi-book-width-value" aria-hidden="true">{customWidth} px</span>
    </label>}
    <label><span><Trans>Page margins</Trans></span><select className="tsugi-read-input" value={epub.pageMargin ?? ''} onChange={event => setEpub({ pageMargin: event.target.value === '' ? null : Number(event.target.value) })}>
      <option value=""><Trans>Default</Trans></option>
      {[8,16,24,32,48,64].map(value => <option key={value} value={value}>{value} px</option>)}
    </select></label>
    <label><span><Trans>Page layout</Trans></span><select className="tsugi-read-input" value={epub.flow} onChange={event => setEpub({ flow: event.target.value as typeof epub.flow })}><option value="paginated"><Trans>Paginated</Trans></option><option value="scrolled"><Trans>Continuous scroll</Trans></option></select></label>
    <label><span><Trans>Paper</Trans></span><select className="tsugi-read-input" value={epub.tone} onChange={event => setEpub({ tone: event.target.value as EbookTone })}><PaperOptions/></select></label>
    <button type="button" className="tsugi-read-action tsugi-book-reset" onClick={onResetToDefaults ?? (() => onChange({ ...value, epub: { ...EPUB_DEFAULTS } }))}>{onResetToDefaults ? <Trans>Use reading defaults</Trans> : <Trans>Reset text and layout</Trans>}</button>
  </> : <>
    <label><span><Trans>Page fit</Trans></span><select className="tsugi-read-input" value={pdf.fit} onChange={event => setPdf({ fit: event.target.value as typeof pdf.fit })}>
      <option value="width"><Trans>Fit width</Trans></option>
      <option value="page"><Trans>Fit page</Trans></option>
      <option value="actual"><Trans>Actual size</Trans></option>
      <option value="custom"><Trans>Custom zoom</Trans></option>
    </select></label>
    {pdf.fit === 'custom' && <label><span><Trans>Zoom</Trans></span><input type="range" min={50} max={200} step={5} value={pdf.zoom} onChange={event => setPdf({ zoom: Number(event.target.value) })}/><span className="tsugi-book-value" aria-hidden="true">{pdf.zoom}%</span></label>}
    <label><span><Trans>Rotation</Trans></span><select className="tsugi-read-input" value={pdf.rotation} onChange={event => setPdf({ rotation: Number(event.target.value) as typeof pdf.rotation })}>
      <option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option>
    </select></label>
    <label><span><Trans>Background</Trans></span><select className="tsugi-read-input" value={pdf.tone} onChange={event => setPdf({ tone: event.target.value as EbookTone })}><PaperOptions/></select></label>
    <button type="button" className="tsugi-read-action tsugi-book-reset" onClick={onResetToDefaults ?? (() => onChange({ ...value, pdf: { ...PDF_DEFAULTS } }))}>{onResetToDefaults ? <Trans>Use reading defaults</Trans> : <Trans>Reset PDF display</Trans>}</button>
  </>;
}
