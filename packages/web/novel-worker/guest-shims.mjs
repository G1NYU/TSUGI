// Bundle these pure parsing dependencies into the guest, never expose host JS
// objects to a plugin. No browser, filesystem, cookies or challenge helpers.
import { load } from 'cheerio/slim';
import { Parser, parseDocument } from 'htmlparser2';
import dayjs from 'dayjs';

const rawRequest = globalThis.__tsugiFetchText;
delete globalThis.__tsugiFetchText;
const parseURL = globalThis.__tsugiParseURL;
delete globalThis.__tsugiParseURL;
const decodeBase64 = globalThis.__tsugiDecodeBase64;
delete globalThis.__tsugiDecodeBase64;
globalThis.atob = value => {
  const decoded = decodeBase64(String(value));
  if (decoded === undefined) throw new TypeError('Invalid base64 text');
  return decoded;
};

// URL and form helpers operate on text only. Resolving a URL does not
// authorize it; the same-origin guards still validate every request.
const formEncode=value=>encodeURIComponent(value).replace(/%20/g,'+').replace(/[!'()~]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const formDecode=value=>decodeURIComponent(value.replace(/\+/g,' '));
class FormParams {
  #values=[];
  constructor(init='') {
    if(typeof init==='string') {
      for(const field of init.replace(/^\?/,'').split('&')) {
        if(!field)continue;
        const sep=field.indexOf('=');
        this.append(formDecode(sep<0?field:field.slice(0,sep)),formDecode(sep<0?'':field.slice(sep+1)));
      }
    } else if(Array.isArray(init)) {
      for(const [key,value] of init)this.append(key,value);
    } else if(init&&typeof init==='object') {
      for(const [key,value] of Object.entries(init))this.append(key,value);
    }
  }
  append(key,value){this.#values.push([String(key),String(value)]);}
  set(key,value){this.delete(key);this.append(key,value);}
  get(key){return this.#values.find(row=>row[0]===String(key))?.[1]??null;}
  has(key){return this.get(key)!==null;}
  delete(key){this.#values=this.#values.filter(row=>row[0]!==String(key));}
  toString(){return this.#values.map(([k,v])=>formEncode(k)+'='+formEncode(v)).join('&');}
  [Symbol.iterator](){return this.#values[Symbol.iterator]();}
}
globalThis.URLSearchParams=FormParams;
class SourceURL {
  constructor(input,base) {
    const fields = parseURL(String(input),base===undefined?undefined:String(base));
    if (!fields) throw new TypeError('Invalid URL');
    Object.assign(this,JSON.parse(fields));
    this.searchParams = new FormParams(this.search);
  }
  toString(){return this.href;}
  toJSON(){return this.href;}
}
globalThis.URL=SourceURL;
// Public pages may reference CDN scripts in an inert response. Reject an
// actual challenge document, never run the scripts or request their paths.
const challenge=/(?:<title>\s*Just a moment[.!]*\s*<\/title>|id=["']challenge-form["']|_cf_chl_opt|id=["']anubis_challenge["'])/i;

const fetchApi = async (value, init) => {
  const url = value instanceof SourceURL ? value.href : value;
  if (typeof url !== 'string' || (init?.method && String(init.method).toUpperCase() !== 'GET') || init?.body) throw new Error('Unsupported request');
  // Site cookies and custom agent/header spoofing are not supported.
  const raw = JSON.parse(await rawRequest(url));
  const { text, status } = raw;
  if (challenge.test(text.slice(0,144000))) throw new Error('Source blocked this request');
  return Object.freeze({ok:status>=200&&status<300,status,url:raw.url??url,headers:Object.freeze({get:()=>null}),
    text:async()=>text,json:async()=>JSON.parse(text)});
};
async function fetchText(url,init) {
  const response = await fetchApi(url,init);
  if (!response.ok) throw new Error('Source page not found');
  return response.text();
}
const modules = Object.freeze({
  'cheerio': Object.freeze({ load }),
  'htmlparser2': Object.freeze({ Parser, parseDocument }),
  'dayjs': dayjs,
  '@libs/fetch': Object.freeze({ fetchText, fetchApi }),
  '@libs/isAbsoluteUrl': Object.freeze({ isUrlAbsolute: value => typeof value === 'string' && /^https:\/\//i.test(value) }),
  '@libs/novelStatus': Object.freeze({ NovelStatus: Object.freeze(Object.fromEntries(
    ['Unknown','Ongoing','Completed','Licensed','PublishingFinished','Cancelled','OnHiatus','STUB','Inactive'].map(x=>[x,x]))) }),
  '@libs/filterInputs': Object.freeze({ FilterTypes: Object.freeze({
    TextInput:'Text',Picker:'Picker',CheckboxGroup:'Checkbox',Switch:'Switch',ExcludableCheckboxGroup:'XCheckbox',MultiText:'MultiText',
  }) }),
  '@libs/storage': (() => {
    const values = new Map();
    const memory = Object.freeze({ get: key=>values.get(key), set:(key,value)=>values.set(key,value), remove:key=>values.delete(key),
      getItem:key=>values.get(key)??null, setItem:(key,value)=>values.set(key,value), removeItem:key=>values.delete(key) });
    return Object.freeze({ storage:memory, localStorage:memory, sessionStorage:memory });
  })(),
  '@libs/pluginError': Object.freeze({ isChallengeHtml: text => challenge.test(String(text).slice(0,144000)), checkResponse: (response,options) => {
      if(response.ok||(response.status===404&&options?.search))return response;
      throw new Error(response.status===404?'Source page not found':'Source unavailable');
    },
    assertNoChallenge: text => { if (challenge.test(String(text).slice(0,144000))) throw new Error('Source blocked this request'); }, PluginError: Object.freeze({ InvalidResponse:'Invalid response', NetworkError:'Source unavailable' }),
    createPluginError: message => new Error(String(message)), isPluginError: error => error instanceof Error,
    httpError: () => new Error('Source unavailable') }),
});
const require = name => {
  if (!Object.hasOwn(modules,name)) throw new Error('TSUGI_UNSUPPORTED_MODULE');
  return modules[name];
};
const stringify = JSON.stringify.bind(JSON);
const parse = JSON.parse.bind(JSON);
const done = Promise.resolve.bind(Promise);

globalThis.__tsugiRunPlugin = (script, operation, input) => {
  delete globalThis.__tsugiRunPlugin;
  const module = { exports: {} };
  const init = Function('require','module','exports','"use strict";\n'+script);
  init(require,module,module.exports);
  const plugin = module.exports.default;
  if (!plugin || !['popularNovels','searchNovels','parseNovel','parseChapter'].every(op=>typeof plugin[op]==='function'))
    throw new Error('TSUGI_UNSUPPORTED_PLUGIN');
  if (operation === 'describe') return done(stringify({
    id:plugin.id, site:plugin.site, version:plugin.version,
  }));
  if (typeof plugin[operation] !== 'function') throw new Error('TSUGI_UNSUPPORTED_OPERATION');
  const args = parse(input);
  if (operation === 'popularNovels') {
    // LNReader passes the source's own defaults even with no filter edits.
    args[1] = { showLatestNovels:false, filters:plugin.filters ?? {} };
  }
  return done(plugin[operation](...args)).then(result => {
    if (operation !== 'parseChapter') return stringify(result);
    if (typeof result !== 'string' || result.length > 768 * 1024) throw new Error('Invalid chapter');
    if (challenge.test(result.slice(0,144000))) throw new Error('Source blocked this request');
    const doc = load(result,{},false);
    doc('script,style,svg,iframe,canvas,object,embed,form,head,video,audio,template,button,nav').remove();
    doc('br').replaceWith('\n');
    doc('p,blockquote,h1,h2,h3,h4,h5,h6,li,hr,section,div').each((_, node) => {
      doc(node).before('\n\n').after('\n\n');
    });
    const blocks = doc.root().text().split(/\n[\t ]*\n+/).map(value=>value.replace(/[\t ]+/g,' ').trim()).filter(Boolean);
    return stringify(blocks.slice(0, 3200));
  });
};
