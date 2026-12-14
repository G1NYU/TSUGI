# Kotatsu Redo / Beta 2 combined Windows test candidate

This is a test-only integration branch. It combines the `d6666333` Movies Restore and Beta 2 visual baseline with the Kotatsu handoff `35ac3af0`, including Suwayomi/Mihon refresh, upgrade, source WebView and cache recovery. Neither the public Beta 1 nor stable releases are changed. Harbor and Kaisoku remain out of scope.

| Milestone | What this change implements | Acceptance evidence required |
| --- | --- | --- |
| RE2g | The pinned JVM generates canonical source metadata and default/alternate domains offline. TSUGI joins the pasted Kotatsu directory by source name, domain, language and content type; ambiguous, broken and unsupported entries cannot activate a parser. A valid bundled source starts its own session. An explicit source switch drops the old worker and pagination, and delayed page/progress/close calls cannot open a worker. | Verified runtime manifest, pasted public directory counts, registry/redirect/isolation fixtures, Windows compile. |
| RE2h | Ordinary public HTTPS with validated DNS and address handling, bounded requests/images, restricted redirects and isolated session cookies. Known unsupported services fail explicitly. A private, source-owned portable locator preserves reading across JVM restarts; legacy MangaDex UUID records are accepted unchanged. Kotatsu reuses Reader search, language, chapter-count and alternating-row styles. | Original pinned MangaDex API and non-MangaDex HTML fixtures; real compatible-source smoke where available; desktop and compact browser captures and retained Suwayomi state. |
| RE2i | Dedicated Windows test packaging gate stages a byte-verified Kotlin/JVM runtime plus accompanying source and notices. No Android DEX or downloaded code is executed from a pasted repository. | Exact source checks and Windows test installer artifact, both installation scopes, upgrade behavior, packaged Reader JVM startup, verified SHA-256. |

The initial host does not run parser JavaScript or WebViews, execute access challenges, authenticate to catalogue sites, or transform bitmap pages. Individual sites can be down or need unsupported capabilities; an eligible parser match is not a live check. Generic persisted locators exclude credentials, query strings and fragments. Kotatsu Reader storage is separate from Suwayomi; no database or installed extensions are migrated.

The combined candidate also fixes native tray menu placement: mouse activation uses the real click location when a third-party taskbar forwards the event, and keyboard activation uses the standard notification icon. The native menu stays in the corresponding monitor work area. Verify the reported top bar separately from the standard Explorer tray.

## Open in the test app

In **Reader → Browse → Kotatsu Redo → Repositories**, paste `https://kotatsu-83g.pages.dev/kotatsu/kotatsu-parsers-redo.json`. Add it, select an entry with a bundled parser, and browse the catalogue. Save a title, open a chapter, turn a page, then reopen it from History. On a fresh profile, the shared Reader Java runtime must be prepared first. Existing Suwayomi Sources and Extensions remain on their original path.
