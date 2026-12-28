import { compileQuery, versionResolution, versionText, type QuickFilter, type ResolutionFilter } from './versions';
import type { SourceInfo } from './jellyfin/types';

export type VersionFilterPurpose = 'playback' | 'download';
export type VersionFilterState = {
  filter: string;
  quickName: string | null;
  resolution: ResolutionFilter | null;
};
type Entry = { itemId: string; purpose: VersionFilterPurpose; state: VersionFilterState };
let sequence = 0;
const empty = (): VersionFilterState => ({filter:'',quickName:null,resolution:null});

/**
 * One ephemeral selection per authenticated client/profile session.
 * The owning SessionProvider is recreated on identity changes; no account
 * credentials, source rows, server addresses or stream URLs are copied here.
 */
export class VersionFilterMemory {
  readonly epoch = ++sequence;
  private entry: Entry | null = null;

  selection(itemId: string | undefined, purpose: VersionFilterPurpose): VersionFilterState | undefined {
    const saved=this.entry;
    return itemId && saved?.itemId===itemId && saved.purpose===purpose ? {...saved.state} : undefined;
  }

  restore(itemId: string | undefined, purpose: VersionFilterPurpose): VersionFilterState {
    return this.selection(itemId,purpose) ?? empty();
  }

  remember(itemId: string | undefined, purpose: VersionFilterPurpose, state: VersionFilterState) {
    // Limit memory without truncating the actual filter or changing the
    // interactive query. An exceptionally long query simply isn't retained.
    if(!itemId || itemId.length>1024 || state.filter.length>2048 || (state.quickName?.length??0)>256) {
      this.entry=null;
      return;
    }
    this.entry={itemId,purpose,state:{...state}};
  }
}

/** Automatic recovery must not escape the user's last explicit playback filters. */
export function playbackFilterMatcher(state: VersionFilterState, quickFilters: QuickFilter[]): (source: SourceInfo) => boolean {
  const typed = compileQuery(state.filter);
  const quick = state.quickName ? quickFilters.find(q=>q.name===state.quickName) : undefined;
  const matchQuick = quick ? compileQuery(quick.query, quick.fields) : null;
  return source => {
    if (state.resolution && versionResolution(source)!==state.resolution) return false;
    if (state.quickName && !matchQuick) return false;
    const text = versionText(source);
    return !!typed?.(text) && (!matchQuick || matchQuick(text));
  };
}
