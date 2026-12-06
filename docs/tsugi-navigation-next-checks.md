# TSUGI navigation checkpoints

Development branch: `research/app-wide-polish`. Keep the source, browser, native,
package integrity and installed Windows acceptance evidence separate. None of
these development slices publishes a release or closes a whole milestone.

- **MN1**: Library selection, text/source filters, sort and focus survive tab
  unmounting in Chromium. Submitted Search queries and their results restore
  without new requests; nested artist and album visits restore filters and
  loaded discography after an outer navigation. Loaded playlists restore and
  request continuations only on explicit Load more.
- **MN2**: A saved track with an explicit provider ID cannot silently fall back
  to a matching local file or another provider. A missing owner preserves active
  playback and tells the listener to reconnect; metadata-only imports keep their
  existing matching behavior. Chromium covers equal IDs/labels and different
  provider ownership. Shared identities for the remaining provider paths remain open.
- **MN3**: Credited collaborators derive only from tracks where the original
  artist and another verified artist share an explicit provider credit. Keep
  these separate from similar artists and don't infer roles or appearances.
  Focused Chromium verifies exact co-credit navigation without audio playback.
- **MN5**: Windows test must use the actual floating player from a running track,
  with normal and narrow sizes. Open each artist/album byline, then Back; verify
  the correct catalogue owner, usable keyboard focus, detached window state, and
  uninterrupted audio. Repeat with a source that has no verified catalogue links.
  This requires a gated installed Windows candidate, not a Linux browser fixture.
- **MN6**: Lookup only on explicit request under Collection details & sources;
  groups are not editions. Focused Chromium and isolated native checks passed.
  Artist, recording and release-group lookups and an attributed group preview
  pass focused browser fixtures. Outstanding: live Windows MusicBrainz behavior
  and exact-edition cover enrichment without replacing real provider artwork.
- **MN7**: On a verified native YouTube Music artist page, Follow/Unfollow works
  locally. The Library's Following section keeps provider IDs distinct, survives
  reload and opens the exact artist without starting audio. No account writes,
  background requests or track/artwork snapshots. Further library organization
  and additional supported provider identities remain open.
- **MN8**: Ordered named queue snapshots and mixed-provider playback passed focused
  browser tests. Removing one of several identical playlist rows now preserves
  sibling occurrences and the live queue. Track details finds exact source-owned
  occurrences in manual playlists and opens them without touching active audio.
  Manual playlists can rename, add a description, use one folder and pick artwork
  already in the playlist. Presentation fields survive local use and individual
  playlist JSON export/import; the existing managed library v1 file does not yet
  carry them. Multi-select and broader queue acceptance remain open.
- **RN4**: A real browser proves exact translated chapter and saved page resume.
  A failed next-chapter open releases both native fixture sessions and returns
  keyboard focus to the original row. A long-list fixture verifies exact row
  anchoring despite height changes above the chapter list.
- **RN5**: Retrying an unconfirmed progress save or failed session close resumes
  the same explicit pending action, against the same chapter session. Moving to
  another page cancels that pending exit. Browser fixtures cover delayed save,
  failed completion acknowledgement, failed close and successful retry. A fresh
  scroll fixture refuses to finish after skipping unseen pages, ignores held
  chapter keys, and advances once after a successful completion acknowledgement.
  Installed Reader states remain open.
- **RN6**: Focused Chromium exposed global arrow focus navigation stealing
  the second page turn in the active Reader. The fix lets the visible canvas
  claim its configured keys before spatial navigation without taking keys from
  text fields, sliders or open overlays. RTL single-page turns, chronological
  chapter changes, focus mode, chapter-search ownership and unchanged Music
  playback pass the new regression. Physical Windows acceptance remains open.

Read the main ROADMAP.md table for the full MN1–MN11 and RN1–RN6 scope.

See the [Windows preflight](tsugi-navigation-windows-preflight.md) for the exact-source staging gate.
