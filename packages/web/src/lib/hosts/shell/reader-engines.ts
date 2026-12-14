// Decimal string IDs preserve signed 64-bit source identities over the bridge.
export type ReaderEngine = 'suwayomi' | 'kotatsu-redo' | 'kaisoku';
export type ReaderIdentity<K extends 'source' | 'manga' | 'chapter'> = {
  kind: K; engine: ReaderEngine; id: string;
};
export type ReaderEngineCapabilities = {
  engine: ReaderEngine; implemented: boolean; browse: boolean; read: boolean; library: boolean;
};
export type EngineReadRequest =
  | { kind: 'capabilities' }
  | { kind: 'sources' | 'source-inventory'; engine: ReaderEngine }
  | { kind: 'catalogue'; source: ReaderIdentity<'source'>; page: number; mode: 'popular' | 'latest' | 'search'; query?: string }
  | { kind: 'manga' | 'cover'; manga: ReaderIdentity<'manga'> }
  | { kind: 'set-library'; manga: ReaderIdentity<'manga'>; inLibrary: boolean }
  | { kind: 'chapter'; chapter: ReaderIdentity<'chapter'> }
  | { kind: 'close-chapter'; chapter: ReaderIdentity<'chapter'>; session: string }
  | { kind: 'page'; chapter: ReaderIdentity<'chapter'>; index: number }
  | { kind: 'progress'; chapter: ReaderIdentity<'chapter'>; session: string; index: number; finished: boolean };
