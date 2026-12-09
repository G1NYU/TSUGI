# TSUGI Reader Desk

The supplied interactive HTML is the visual reference for the open-book Desk. Use its default arrangement: a 64px toolbar, 258px navigation rail, reading canvas, 320px settings inspector, and 68px transport at desktop widths. At narrow widths the side panels become drawers. The prototype's sample story, decorative comparison picker, and import code are not part of TSUGI.

## Content and navigation

- **Books** stays a local EPUB/PDF library. Open a file from the Desk through the usual validated importer. EPUB uses the existing sandboxed Foliate reader; PDF uses its existing page renderer. Neither substitutes prototype text for the loaded file.
- **Light Novels** retains the existing shelf, Sources, Extensions, MangaBaka catalogue, edition linking, and Downloads destinations. The Desk opens the selected source or offline chapter and uses its own title, cover, chapter order and notes. Downloaded chapters can still be opened without contacting a source.
- The navigation rail is for contents, marks, notes and search when supported. EPUB can search the book through its reader. The novel search is limited to the currently loaded chapter and does not download the book. PDF retains its own page, fit, zoom, rotation and outline support rather than representing scanned pages as reflowable prose.
- Notes and marks retain their existing title/edition boundaries. Source navigation and reader actions do not install extensions or link editions on their own.

## Appearance and audio

The settings inspector keeps live reader controls in sections and separates per-edition overrides from library defaults. Profiles save only validated appearance values, not the content, annotations or location. Read aloud is explicit, uses an available on-device voice, and stops when the active reading session changes. It does not send an ebook excerpt to a service.

The supplied prototype credits interface work informed by Unslop (Damir Sokolovsky, CC BY 4.0) and Emil Kowalski's UI craft. Versioned screenshots and scripted checks use synthetic local books and chapters and do not establish live third-party extension availability.
