import { buildSupportSummary } from '../support-summary';

export type PlaybackDiagnosticCategory =
  | 'channel-unavailable' | 'online-video-unavailable' | 'version-unavailable'
  | 'server-request-failed' | 'before-load' | 'before-first-frame' | 'during-playback';
export type PlaybackDiagnosticEngine = 'not-started' | 'mpv' | 'external-mpv' | 'native' | 'browser';
export type PlaybackDiagnosticSource = 'not-selected' | 'server' | 'local-file' | 'online-video' | 'live';
export type PlaybackDiagnosticFacts = {
  category: PlaybackDiagnosticCategory;
  engine: PlaybackDiagnosticEngine;
  source: PlaybackDiagnosticSource;
  loaded?: boolean;
  firstFrame?: boolean;
  waiting?: boolean;
  retryAvailable?: boolean;
  converting?: boolean;
  directPlaySupported?: boolean;
  conversionSupported?: boolean;
};
const categories: readonly PlaybackDiagnosticCategory[] = ['channel-unavailable','online-video-unavailable','version-unavailable','server-request-failed','before-load','before-first-frame','during-playback'];
const engines: readonly PlaybackDiagnosticEngine[] = ['not-started','mpv','external-mpv','native','browser'];
const sources: readonly PlaybackDiagnosticSource[] = ['not-selected','server','local-file','online-video','live'];
const known = <T extends string>(value: T, allowed: readonly T[]): T | null => allowed.includes(value) ? value : null;
const flag = (value: unknown) => typeof value === 'boolean' ? value : null;

/** Explicit technical-only allowlist. Do not provide raw error messages,
 * selected items, source objects, URLs, tokens, headers, logs or account data. */
export function playbackDiagnosticsText(input: {
  webVersion: unknown; webBuild: unknown; bridge?: unknown;
  facts: PlaybackDiagnosticFacts;
}): string {
  const support=buildSupportSummary({webVersion:input.webVersion,webBuild:input.webBuild,bridge:input.bridge,infoStatus:'unavailable'});
  const facts=input.facts;
  return JSON.stringify({
    format:'tsugi-playback-diagnostics',version:1,
    app:{version:support.web.version??support.native.bridgeVersion,build:support.web.build,platform:support.native.platform},
    playback:{
      category:known(facts.category,categories),
      engine:known(facts.engine,engines),
      source:known(facts.source,sources),
      loaded:flag(facts.loaded),firstFrame:flag(facts.firstFrame),waiting:flag(facts.waiting),
      retryAvailable:flag(facts.retryAvailable),converting:flag(facts.converting),
      directPlaySupported:flag(facts.directPlaySupported),conversionSupported:flag(facts.conversionSupported),
    },
  },null,2);
}
