import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { importNovelFont, listNovelFonts, novelFontId, novelFontStack, prepareNovelFont, removeNovelFont, type NovelFont } from './novel-reader-fonts';
import { NOVEL_READER_DEFAULTS, type NovelReaderPreferences } from './novel-reader-preferences';

export function novelReadingStyle(value: NovelReaderPreferences): CSSProperties {
  return {
    fontFamily: novelFontStack(value.font),
    fontSize: value.fontSize,
    maxWidth: value.lineWidth + 'ch',
    lineHeight: value.lineHeight,
    textAlign: value.align,
    letterSpacing: value.letterSpacing ? value.letterSpacing + 'em' : undefined,
    wordSpacing: value.wordSpacing ? value.wordSpacing + 'em' : undefined,
    '--novel-paragraph-gap': value.paragraphGap + 'em',
    '--novel-first-line': value.indent + 'em',
    '--novel-extra-inset': value.inset + 'px',
  } as CSSProperties;
}

type Slider = 'fontSize' | 'lineWidth' | 'lineHeight' | 'paragraphGap' | 'letterSpacing' | 'wordSpacing' | 'indent' | 'inset';
type Toggle = 'chapterKeys' | 'showProgress';
export function NovelReaderSettings({ value, onChange, preview = false, active = true }: {
  value: NovelReaderPreferences; onChange(value: NovelReaderPreferences): void; preview?: boolean; active?: boolean;
}) {
  const [fonts, setFonts] = useState<NovelFont[]>([]);
  const [fontsReady, setFontsReady] = useState(false);
  const [fontBusy, setFontBusy] = useState(false);
  const [fontError, setFontError] = useState('');
  const typeface = useRef<HTMLSelectElement>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const customId = novelFontId(value.font);
  const currentFont = fonts.find(font => font.id === customId);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    void listNovelFonts().then(list => {
      if (alive) { setFonts(list); setFontsReady(true); }
    }, () => {
      if (alive) { setFontError(t`Could not open fonts stored on this device.`); setFontsReady(true); }
    });
    return () => { alive = false; };
  }, [active]);
  function selectFont(font: NovelReaderPreferences['font']) {
    latest.current.onChange({ ...latest.current.value, font });
  }
  async function changeFont(font: NovelReaderPreferences['font']) {
    if (!novelFontId(font)) { selectFont(font); setFontError(''); return; }
    setFontBusy(true);
    setFontError('');
    try {
      await prepareNovelFont(font);
      selectFont(font);
    } catch { setFontError(t`Could not load this font. Try importing it again.`); }
    finally { setFontBusy(false); }
  }
  async function importFont(file: File) {
    setFontBusy(true);
    setFontError('');
    try {
      const font = await importNovelFont(file);
      setFonts(old => old.some(item => item.id === font.id) ? old : [...old, font].sort((a, b) => a.label.localeCompare(b.label)));
      selectFont(`upload-${font.id}`);
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : '';
      setFontError(code === 'font-size' ? t`Choose a font file up to 24 MB.` :
        code === 'font-format' ? t`Choose a valid TTF, OTF, or WOFF2 font.` :
        code === 'font-limit' ? t`The font library is full. Remove an uploaded font first.` :
        t`Could not store this font on the device.`);
    } finally { setFontBusy(false); }
  }
  async function removeFont(font: NovelFont) {
    setFontBusy(true);
    setFontError('');
    try {
      await removeNovelFont(font.id);
      setFonts(old => old.filter(entry => entry.id !== font.id));
      if (novelFontId(latest.current.value.font) === font.id) selectFont('app');
    } catch { setFontError(t`Could not remove this font.`); }
    finally {
      setFontBusy(false);
      requestAnimationFrame(() => { if (document.activeElement === document.body) typeface.current?.focus({ preventScroll: true }); });
    }
  }
  function range(key: Slider, label: string, min: number, max: number, step: number, unit: string) {
    const digits = step === 1 ? 0 : step >= 0.1 ? 1 : 2;
    return <label className="tsugi-novel-setting-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value[key]} aria-label={label}
        onChange={event => onChange({ ...value, [key]: Number(event.target.value) })}/>
      <output aria-hidden="true">{value[key].toFixed(digits)}{unit}</output>
    </label>;
  }
  function toggle(key: Toggle, label: string) {
    return <label className="tsugi-novel-setting-row tsugi-novel-setting-toggle">
      <span>{label}</span>
      <input type="checkbox" checked={value[key]} onChange={event => onChange({ ...value, [key]: event.target.checked })}/>
    </label>;
  }
  return <div className="tsugi-novel-preferences" data-ui="novel-reader-settings">
    <p className="tsugi-novel-feedback"><Trans>Applies to chapters opened from Light Novel sources. Local EPUB and PDF files use Books settings.</Trans></p>
    <div className="tsugi-novel-setting-controls">
      <fieldset className="tsugi-novel-setting-rows">
        <legend><Trans>Type &amp; paper</Trans></legend>
        <label className="tsugi-novel-setting-row"><span><Trans>Paper</Trans></span>
          <select className="tsugi-read-input" aria-label={t`Paper`} value={value.paper} onChange={event => onChange({ ...value, paper: event.target.value as NovelReaderPreferences['paper'] })}>
            <option value="app"><Trans>Follow app</Trans></option>
            <option value="dark"><Trans>Dark</Trans></option><option value="paper"><Trans>Sepia</Trans></option>
            <option value="light"><Trans>Light</Trans></option><option value="mist"><Trans>Soft gray</Trans></option>
          </select>
        </label>
        <label className="tsugi-novel-setting-row"><span><Trans>Typeface</Trans></span>
          <select className="tsugi-read-input" aria-label={t`Typeface`} ref={typeface} value={value.font} disabled={fontBusy}
            onChange={event => void changeFont(event.target.value as NovelReaderPreferences['font'])}>
            <option value="app"><Trans>App font</Trans></option><option value="serif"><Trans>Serif</Trans></option>
            <option value="sans"><Trans>System sans</Trans></option><option value="mono"><Trans>Monospace</Trans></option>
            {customId&&!currentFont&&<option value={value.font} disabled>{fontsReady?t`Unavailable font`:t`Loading uploaded font…`}</option>}
            {fonts.length > 0 && <optgroup label={t`Uploaded fonts`}>
              {fonts.map(font => <option key={font.id} value={`upload-${font.id}`}>{font.label}</option>)}
            </optgroup>}
          </select>
        </label>
        <div className="tsugi-novel-font-upload">
          <label><span><Trans>Upload font</Trans></span>
            <input type="file" accept=".ttf,.otf,.woff2" disabled={fontBusy} onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void importFont(file);
            }}/>
          </label>
          <small><Trans>TTF, OTF or WOFF2, up to 24 MB. Fonts stay on this device.</Trans></small>
          {currentFont && <button className="tsugi-read-action" type="button" disabled={fontBusy}
            onClick={() => void removeFont(currentFont)}><Trans>Remove selected font</Trans></button>}
          {fontError && <p className="tsugi-read-error" role="alert">{fontError}</p>}
          {fontsReady && customId && !currentFont && !fontBusy && !fontError &&
            <small><Trans>The saved font is missing on this device. Choose another or upload it again.</Trans></small>}
        </div>
        {range('fontSize', t`Text size`, 14, 34, 1, ' px')}
      </fieldset>
      <fieldset className="tsugi-novel-setting-rows">
        <legend><Trans>Layout</Trans></legend>
        {range('lineWidth', t`Line width`, 36, 90, 1, ' ch')}
        {range('lineHeight', t`Line spacing`, 1.2, 2.2, 0.1, '')}
        {range('paragraphGap', t`Paragraph spacing`, 0, 1.8, 0.1, ' em')}
        <label className="tsugi-novel-setting-row"><span><Trans>Text alignment</Trans></span>
          <select className="tsugi-read-input" aria-label={t`Text alignment`} value={value.align} onChange={event => onChange({ ...value, align: event.target.value === 'justify' ? 'justify' : 'start' })}>
            <option value="start"><Trans>Start</Trans></option><option value="justify"><Trans>Justified</Trans></option>
          </select>
        </label>
        <details className="tsugi-novel-fine-type">
          <summary><Trans>Fine typography and margins</Trans></summary>
          {range('letterSpacing', t`Letter spacing`, 0, 0.12, 0.01, ' em')}
          {range('wordSpacing', t`Word spacing`, 0, 0.32, 0.02, ' em')}
          {range('indent', t`First-line indent`, 0, 3, 0.1, ' em')}
          {range('inset', t`Extra side margins`, 0, 48, 1, ' px')}
        </details>
      </fieldset>
      <fieldset className="tsugi-novel-setting-rows">
        <legend><Trans>Reading controls</Trans></legend>
        {toggle('showProgress', t`Show chapter progress`)}
        {toggle('chapterKeys', t`Use left and right arrows to change chapters`)}
      </fieldset>
      <button className="tsugi-read-action tsugi-novel-reset" type="button" disabled={fontBusy}
        onClick={() => { setFontError(''); onChange({ ...NOVEL_READER_DEFAULTS }); }}><Trans>Reset Light Novel settings</Trans></button>
    </div>
    {preview && <div className="tsugi-novel-setting-preview">
      <h3><Trans>Preview</Trans></h3>
      <div className="tsugi-lnreader-copy" data-novel-paper={value.paper} data-novel-font={value.font} style={novelReadingStyle(value)}>
        <p><Trans>The last light lingered in the window. She turned the page and let the quiet settle in.</Trans></p>
        <p><Trans>By the time the rain began, the house was still.</Trans></p>
      </div>
    </div>}
  </div>;
}
