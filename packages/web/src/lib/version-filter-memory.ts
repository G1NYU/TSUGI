import type { ResolutionFilter } from './versions';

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

  restore(itemId: string | undefined, purpose: VersionFilterPurpose): VersionFilterState {
    const saved=this.entry;
    return itemId && saved?.itemId===itemId && saved.purpose===purpose
      ? {...saved.state}
      : empty();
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
