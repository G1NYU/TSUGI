import { useId, useState, type ReactNode } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { BrushCheck } from '@/components/tsugi-icons';
import type { BookEntry } from './book-guards';
import './book-filter-panels.css';

type Choice = { id: string; label: string; active: boolean; select(): void };
type Panel = { id: string; label: string; art?: BookEntry; choices: Choice[] };

export function BookFilterPanels({ books, filter, format, sort, onFilter, onFormat, onSort, artwork }: {
  books: BookEntry[];
  filter: 'all' | 'reading';
  format: 'all' | 'epub' | 'pdf';
  sort: 'recent' | 'title';
  onFilter(value: 'all' | 'reading'): void;
  onFormat(value: 'all' | 'epub' | 'pdf'): void;
  onSort(value: 'recent' | 'title'): void;
  artwork(book: BookEntry): ReactNode;
}) {
  const [expanded, setExpanded] = useState('status');
  const id = useId();
  // These are actual local-library facets. Do not invent genres or fetch
  // metadata simply to decorate an empty collection.
  const statusArt = books.find(book => book.position !== undefined && (book.fraction || 0) < 1) ?? books[0];
  const formatCandidates = books.filter(book => book.id !== statusArt?.id && (format === 'all' || book.format === format));
  const formatArt = formatCandidates.find(book => book.format === 'epub') ?? formatCandidates[0];
  const sortArt = books.find(book => book.id !== statusArt?.id && book.id !== formatArt?.id);
  const panels: Panel[] = [
    { id: 'status', label: t`Reading status`, art: statusArt, choices: [
      { id: 'all', label: t`All saved books`, active: filter === 'all', select: () => onFilter('all') },
      { id: 'reading', label: t`Currently reading`, active: filter === 'reading', select: () => onFilter('reading') },
    ] },
    { id: 'format', label: t`Formats`, art: formatArt, choices: [
      { id: 'all', label: t`Every format`, active: format === 'all', select: () => onFormat('all') },
      { id: 'epub', label: t`EPUB books`, active: format === 'epub', select: () => onFormat('epub') },
      { id: 'pdf', label: t`PDF books`, active: format === 'pdf', select: () => onFormat('pdf') },
    ] },
    { id: 'sort', label: t`Sort collection`, art: sortArt, choices: [
      { id: 'recent', label: t`Recently opened`, active: sort === 'recent', select: () => onSort('recent') },
      { id: 'title', label: t`By title`, active: sort === 'title', select: () => onSort('title') },
    ] },
  ];
  return <section className="book-filter-panels" aria-label={t`Explore your books`} data-ui="book-filter-panels">
    <div className="yomi-section-heading"><h2><Trans>Explore your books</Trans></h2></div>
    <div className="book-filter-strip">
      {panels.map(panel => {
        const open = expanded === panel.id;
        const heading = id + '-' + panel.id;
        return <section key={panel.id} className="book-filter-panel" data-expanded={open}>
          {panel.art && <div className="book-filter-art" aria-hidden="true">{artwork(panel.art)}</div>}
          <h3><button type="button" className="book-filter-heading" id={heading}
            aria-expanded={open} aria-controls={heading + '-choices'} onClick={() => setExpanded(panel.id)}>
            <span>{panel.label}</span>
          </button></h3>
          <div className="book-filter-choices" id={heading + '-choices'} aria-labelledby={heading} role="group" hidden={!open}>
            {panel.choices.map(choice => <button key={choice.id} type="button" aria-pressed={choice.active} onClick={choice.select}>
              <span>{choice.label}</span>{choice.active && <BrushCheck aria-hidden/>}
            </button>)}
          </div>
        </section>;
      })}
    </div>
  </section>;
}
