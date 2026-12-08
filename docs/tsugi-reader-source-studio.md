# Reader Source Studio / Reader Flow

The approved Source Studio and Reader Flow HTML are the visual references for
TSUGI's Reading room and edition flow. The application does not ship their
sample stories, providers, chapter text, or placeholder illustrations.

## Reader routes and data

- **Reading room** projects the selected saved Manga, Manhwa, Manhua or Light
  Novel into the feature. Real chapter progress powers Continue reading. The
  shelves and feature switches open the exact selected record. The original Book
  library, collection shelves, source search/repositories, extension manager and
  app media destinations remain available.
- **Chapter index** uses a full-width edition and compact chapter rows. Track,
  select, bookmark, and download manga chapters through existing reader
  commands. Each direct download uses the same bounded native queue and
  uncertainty handling as bulk selection. Linked novel editions add bookmarks,
  chapter ranges, and explicit local downloads for readable chapters.
- **Novel downloads** save inert paragraphs only (no source HTML, scripts or
  locked chapters). Copies are keyed to the exact source revision, novel URL and
  chapter URL. Up to 192 chapters and 512 KiB per chapter; the original
  installed extension revision is needed to reopen them. Reading a saved copy
  does not request the chapter from the extension. Marks are scoped to the
  source/title/chapter, with chapter number/order displayed separately.
- **History, chapter updates, Downloads, Categories, Feed, Migrate, Batch Add,
  and Browse all** lead to their actual TSUGI tools. Library and edition
  context menus keep real source and progress actions.
- **Artwork** uses the selected source's decoded banner or cover (and an
  explicitly set library cover when present). If unavailable, artwork lookup
  uses verified title/creator matches from the existing manga providers, or
  MangaBaka and Open Library for novels. Respect the user's external-artwork
  preference. A neutral dark background is the last fallback.

## Acceptance

- Room and detail smoke checks: 1440, 1024, 768 and 390 CSS pixels; hero selection,
  title-associated banner/cover, neutral fallback, responsive navigation and
  chapter-action placement.
- Reader journey checks: install/browse, choose the correct same-name source
  edition, chapter back/focus across pages, bookmark, save and read on-device
  without an extra source request, then remove the saved copy.
- Native queue regression: exact identified chapter, bulk cap, local status,
  pause/retry/cancel, uncertainty without replay, and existing progress/media.
- Test fixture artwork verifies identity and rendering behavior; these checks
  are not claims about individual live extensions, providers, or installed
  Windows rendering.
