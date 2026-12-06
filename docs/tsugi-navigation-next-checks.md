# TSUGI navigation checkpoints

Development branch: `research/app-wide-polish`. Keep the source, browser, native,
package integrity and installed Windows acceptance evidence separate. None of
these development slices publishes a release or closes a whole milestone.

- **MN1**: Library selection, text/source filters, sort and focus survive tab
  unmounting in Chromium. Search query history and nested collection restoration
  across an outer route remain open.
- **MN2**: A saved track with an explicit provider ID cannot silently fall back
  to a matching local file or another provider. A missing owner preserves active
  playback and tells the listener to reconnect; metadata-only imports keep their
  existing matching behavior. Chromium covers equal IDs/labels and different
  provider ownership. Shared identities for the remaining provider paths remain open.
- **MN5**: Windows test must use the actual floating player from a running track,
  with normal and narrow sizes. Open each artist/album byline, then Back; verify
  the correct catalogue owner, usable keyboard focus, detached window state, and
  uninterrupted audio. Repeat with a source that has no verified catalogue links.
  This requires a gated installed Windows candidate, not a Linux browser fixture.
- **MN6**: Lookup only on explicit request under Collection details & sources;
  groups are not editions. Focused Chromium and isolated native checks passed.
  Outstanding: Windows/live MusicBrainz behavior, artist and recording lookup,
  and eligible Cover Art Archive fallbacks without replacing real provider covers.
- **MN8**: Ordered named queue snapshots and mixed-provider playback passed focused
  browser tests. Retain duplicate occurrences and priority, and exercise the
  imported shuffle + Play next + catalogue Back flow before closing this milestone.
- **RN4**: A real browser proves exact translated chapter and saved page resume.
  A failed next-chapter open releases both native fixture sessions and returns
  keyboard focus to the original row.
- **RN5**: Retrying an unconfirmed progress save or failed session close resumes
  the same explicit pending action, against the same chapter session. Moving to
  another page cancels that pending exit. Browser fixtures cover delayed save,
  failed completion acknowledgement, failed close and successful retry. Untested
  continuous-reading and real installed Reader states remain open.

Read the main ROADMAP.md table for the full MN1–MN11 and RN1–RN6 scope.
