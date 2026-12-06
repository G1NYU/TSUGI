# TSUGI Library history (MN1)

A Music visit records the Library's text and source filters, sort mode, artist
or album grouping and scroll position. This is bounded by the existing in-memory
32-visit navigation stack. On Back or Forward, restore the original visible row
or control by its local navigation key if React unmounted the Library. This
never writes playback or queue state, sends a provider request, or places a
personal Library history on disk. Existing layout and user data remain the
source of truth; if a row no longer exists, do not focus an unrelated one.

A real Chromium fixture opens a saved playlist, applies a text and provider
filter and changes the sort order, leaves Music Library using the desktop
navigation bindings, and verifies that the unmounted view and keyboard focus
return without starting playback. Embedded artist/album history behavior also
remains covered by the existing navigation regression.

Still open for MN1: distinct submitted Search query history and rework of
nested collection state across outer route unmounts. Run the cumulative browser
and actual Windows acceptance checks before considering MN1 complete.
