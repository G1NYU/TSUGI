// Standalone offline AdGuard request matcher. No provider scripts, response
// rewriting, credentials, network permissions, or extension background page.
import { Engine, Request, RequestType, NetworkRuleOption, TSURLFILTER_VERSION, CompatibilityTypes, setConfiguration } from '@adguard/tsurlfilter';

const PREFIX = 'TSUGI_FILTER ';
const VERSION = '6.1.0';
const MAX_INPUT = 16 * 1024 * 1024;
const MAX_URL = 32768;
const kinds = new Set(['Script', 'Stylesheet', 'Image', 'XmlHttpRequest', 'Font', 'Ping']);
const encoder = new TextEncoder();
let engine;
for (const name of ['log', 'info', 'warn', 'error', 'debug']) console[name] = () => {};

function reply(value) {
  let bytes = encoder.encode(PREFIX + JSON.stringify(value) + '\n');
  while (bytes.length) {
    const n = Deno.stdout.writeSync(bytes);
    if (!n) throw Error('Pipe closed');
    bytes = bytes.subarray(n);
  }
}

// Raw upstream source sections may contain platform preprocessor directives.
// Do not guess which conditional branches apply to this custom host.
function unconditional(text) {
  const lines = [];
  let depth = 0;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*!#if\b/.test(line)) { depth++; continue; }
    if (/^\s*!#endif\b/.test(line)) {
      if (!depth) throw Error('Unbalanced filter condition');
      depth--; continue;
    }
    if (depth || /^\s*!#/.test(line)) continue;
    lines.push(line);
  }
  if (depth) throw Error('Unbalanced filter condition');
  return lines.join('\n');
}

function httpUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_URL) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

const unsupported = [
  'Popup', 'Csp', 'Replace', 'Cookie', 'Redirect', 'RemoveParam', 'RemoveHeader',
  'JsonPrune', 'Hls', 'Network', 'Client', 'DnsRewrite', 'DnsType', 'Ctag',
  'Permissions', 'Header', 'Urltransform', 'Content', 'Stealth', 'Jsinject',
  'Elemhide', 'Generichide', 'Specifichide', 'Extension',
].map(name => NetworkRuleOption[name]).filter(Boolean);

function handle(message) {
  if (message.type === 'init') {
    if (engine || typeof message.rules !== 'string' || !message.rules.trim() ||
        message.rules.length > 8 * 1024 * 1024 || TSURLFILTER_VERSION !== VERSION) throw Error('Invalid engine initialization');
    setConfiguration({engine: 'extension', version: VERSION, compatibility: CompatibilityTypes.Extension, verbose: false});
    engine = Engine.createSync({filters: [{
      id: 1, content: unconditional(message.rules), ignoreCosmetic: true, ignoreJS: true, ignoreUnsafe: true,
    }]});
    const rules = engine.getRulesCount();
    if (!Number.isSafeInteger(rules) || rules <= 0) throw Error('No filter rules loaded');
    reply({type: 'ready', version: VERSION, rules});
    return;
  }
  if (!engine || message.type !== 'match' || !Number.isSafeInteger(message.id) ||
      message.id < 1 || !kinds.has(message.kind)) throw Error('Invalid request');
  const url = httpUrl(message.url);
  const source = httpUrl(message.source);
  let block = false;
  // No invented initiator context and no mutation of navigations, media, POSTs,
  // responses, cookies, or provider availability. Only ordinary subresources.
  if (url && source && ['GET', 'HEAD'].includes(message.method)) {
    const request = new Request(url, source, RequestType[message.kind], message.method);
    const rule = engine.matchRequest(request, engine.matchFrame(source)).getBasicResult();
    block = Boolean(rule && !rule.isAllowlist() && !rule.getAdvancedModifier() &&
      !rule.getHeaderModifierMatcher() && !unsupported.some(option => rule.isOptionEnabled(option)));
  }
  reply({type: 'decision', id: message.id, block});
}

try {
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let buffer = '';
  for await (const chunk of Deno.stdin.readable) {
    buffer += decoder.decode(chunk, {stream: true});
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      if (newline > MAX_INPUT) throw Error('Oversized request');
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      handle(JSON.parse(line));
    }
    if (buffer.length > MAX_INPUT) throw Error('Oversized request');
  }
  buffer += decoder.decode();
  if (buffer.trim()) throw Error('Truncated request');
} catch {
  // Never send request URLs or engine exceptions through app logs.
  try { reply({type: 'failed'}); } catch {}
  Deno.exit(1);
}
