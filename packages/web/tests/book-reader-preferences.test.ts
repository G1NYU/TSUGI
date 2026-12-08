import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookEngineAppearance, clearSpecificBookPreferences, EPUB_DEFAULTS, normalizeBookReaderPreferences, PDF_DEFAULTS, readEffectiveBookPreferences, saveBookReaderPreferences, saveSpecificBookPreferences } from '../src/app/read/book-reader-preferences';

afterEach(() => vi.unstubAllGlobals());

describe('ebook reading defaults', () => {
  it('keeps preferences from an older EPUB-only installation', () => {
    const saved = { font: 22, tone:'paper', flow:'scrolled', family:'sans', line: 1.8, measure:'wide' };
    const preferences = normalizeBookReaderPreferences(saved);
    expect(preferences.epub).toEqual({ ...EPUB_DEFAULTS, ...saved });
    expect(preferences.pdf).toEqual(PDF_DEFAULTS);
  });
  it('restricts malformed values and does not send EPUB formatting to the PDF renderer', () => {
    const preferences = normalizeBookReaderPreferences({font:-100,family:'<style>',alignment:'unset',pageMargin:10000,paragraphSpacing:-5,pdf:{zoom:Infinity,rotation:13,tone:'<script>'}});
    expect(preferences).toEqual({epub:EPUB_DEFAULTS,pdf:PDF_DEFAULTS});
    expect(bookEngineAppearance('pdf', preferences)).toEqual({tone:'dark',pdfFit:'width',pdfZoom:100,pdfRotation:0});
    expect(bookEngineAppearance('epub', preferences)).toEqual(EPUB_DEFAULTS);
  });
  it('retains mode-specific display values', () => {
    const preferences = normalizeBookReaderPreferences({
      tone:'paper',family:'publisher',alignment:'justify',
      pdf:{fit:'custom',zoom:175,rotation:270,tone:'light'},
    });
    expect(bookEngineAppearance('pdf', preferences)).toEqual({tone:'light',pdfFit:'custom',pdfZoom:175,pdfRotation:270});
    expect(bookEngineAppearance('epub', preferences)).toMatchObject({tone:'paper',family:'publisher',alignment:'justify'});
  });
  it('keeps book-only changes private to that copy and inherits the latest defaults when reset', () => {
    const saved = new Map<string,string>();
    vi.stubGlobal('localStorage', {
      getItem: (key:string) => saved.get(key) ?? null,
      setItem: (key:string, value:string) => { saved.set(key,value); },
    });
    const first = normalizeBookReaderPreferences({font:20, pageMargin:24, paragraphSpacing:0.6, pdf:{rotation:90}});
    saveBookReaderPreferences(first);
    saveSpecificBookPreferences('a','pdf',{...first,pdf:{...first.pdf,rotation:270}});
    expect(readEffectiveBookPreferences('a','pdf')).toMatchObject({override:true,value:{pdf:{rotation:270}}});
    expect(readEffectiveBookPreferences('b','pdf')).toMatchObject({override:false,value:{pdf:{rotation:90}}});
    expect(readEffectiveBookPreferences('a','epub')).toMatchObject({override:false,value:{epub:{pageMargin:24}}});
    saveBookReaderPreferences({...first,pdf:{...first.pdf,rotation:180}});
    clearSpecificBookPreferences('a');
    expect(readEffectiveBookPreferences('a','pdf')).toMatchObject({override:false,value:{pdf:{rotation:180}}});
  });

});
