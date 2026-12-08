import { type FormEvent, type ReactNode } from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { TsugiPictorialMark } from '@/components/tsugi-brand';
import { BrushBook, BrushCompass, BrushRight, BrushSearch } from '@/components/tsugi-icons';
import './reading-room.css';

export function ReadingRoomBrand() {
  return <span className="reader-room-brand" aria-hidden="true"><TsugiPictorialMark/><b>TSUGI</b></span>;
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- decorative lettering from the supplied design
const folioMark='特 集';

export type RoomFeature = {
  id: string;
  title: string;
  subtitle?: string | null;
  metadata: string;
  canResume?: boolean;
  description: string;
  artwork: ReactNode;
  thumbnail: ReactNode;
};

export function ReadingRoom({
  items, selected, onSelect, onOpen, onDetails, onLibrary, onBrowse, onExtensions, onSearch,
  term, onTerm, sourceCount, busy, resumeRows, shelfRows,
}: {
  items: RoomFeature[];
  selected?: RoomFeature;
  onSelect(id:string): void;
  onOpen(): void;
  onDetails(): void;
  onLibrary(): void;
  onBrowse(): void;
  onExtensions(): void;
  onSearch(): void;
  term: string;
  onTerm(value:string): void;
  sourceCount?: number;
  busy: boolean;
  resumeRows: ReactNode;
  shelfRows: ReactNode;
}) {
  const index = selected ? items.findIndex(item => item.id === selected.id) : -1;
  const order = String(Math.max(index + 1, 1)).padStart(2, '0');
  function search(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !term.trim()) return;
    onSearch();
  }
  return <div className="reader-room" data-ui="reader-room">
    <section className="reader-room-feature" aria-label={t`Featured reading`}>
      {selected?.artwork}
      <div className="reader-room-shade" aria-hidden="true" />
      <div className="reader-room-copy">
        <p className="reader-room-label"><Trans>Feature</Trans><span aria-hidden="true"> / {order}</span></p>
        {selected?.subtitle && <p className="reader-room-native"><bdi>{selected.subtitle}</bdi></p>}
        <h2><bdi>{selected?.title ?? t`Reading room`}</bdi></h2>
        <p className="reader-room-meta">{selected?.metadata ?? t`Manga, manhwa, manhua and light novels`}</p>
        <p className="reader-room-description">{selected?.description || t`Find a story across your sources or pick up where you left off.`}</p>
        <div className="reader-room-actions">
          <button type="button" className="reader-room-action" data-primary="" disabled={busy} onClick={selected ? onOpen : onBrowse}>
            {selected ? <><BrushBook aria-hidden />{selected.canResume===false?<Trans>Read title</Trans>:<Trans>Resume reading</Trans>}</> : <><BrushCompass aria-hidden /><Trans>Browse all</Trans></>}
          </button>
          <button type="button" className="reader-room-action" disabled={busy} onClick={selected ? onDetails : onLibrary}>
            {selected ? <Trans>Open title</Trans> : <Trans>My library</Trans>}
          </button>
        </div>
      </div>
      <span className="reader-room-folio" lang="ja" aria-hidden="true">{folioMark}</span>
      {items.length > 1 && <div className="reader-room-films" role="group" aria-label={t`Featured titles`}>
        {items.map((item, position) => {
          const {title}=item;
          return <button key={item.id} type="button" aria-pressed={selected?.id === item.id} aria-label={t`Feature ${title}`} disabled={busy} onClick={() => onSelect(item.id)}>
            {item.thumbnail}<span aria-hidden="true">{String(position+1).padStart(2,'0')}</span>
          </button>;
        })}
      </div>}
    </section>
    <div className="reader-room-inset">
      <div className="reader-room-workrow">
        <section>
          <div className="reader-room-shelf-head"><h2><Trans>Continue reading</Trans></h2><button type="button" onClick={onLibrary} disabled={busy}><Trans>My library</Trans><BrushRight aria-hidden /></button></div>
          {resumeRows || <p className="reader-room-muted"><Trans>Open a chapter to continue from here next time.</Trans></p>}
        </section>
        <section className="reader-room-dock">
          <div className="reader-room-shelf-head"><h2><Trans>Source search</Trans></h2><BrushSearch aria-hidden /></div>
          <form onSubmit={search} className="reader-room-dock-form" role="search" aria-label={t`Source search`}>
            <input type="search" value={term} maxLength={200} onChange={(event) => onTerm(event.target.value)} aria-label={t`Find a title across sources`} placeholder={t`Find a title across sources…`}/>
            <button type="submit" disabled={busy || !term.trim()} aria-label={t`Search installed sources`}><BrushRight aria-hidden /></button>
          </form>
          <div className="reader-room-dock-status">
            {sourceCount !== undefined && <span>{sourceCount > 0 && <i aria-hidden="true"/>}<Trans>{sourceCount} installed sources</Trans></span>}
            <button type="button" onClick={onExtensions} disabled={busy}><Trans>Manage extensions</Trans><BrushRight aria-hidden /></button>
          </div>
        </section>
      </div>
      <section>
        <div className="reader-room-shelf-head"><h2><Trans>On the shelves</Trans></h2><button type="button" onClick={onBrowse} disabled={busy}><Trans>Browse all</Trans><BrushRight aria-hidden /></button></div>
        {shelfRows || <p className="reader-room-muted"><Trans>Titles you save appear here.</Trans></p>}
      </section>
    </div>
  </div>;
}
