# Anime Music: TV versions and full songs

Opening and ending cards have a **Play TV version** action. It opens a
separate player for the OP or ED from the show. Options are **Auto** (try
AnimeThemes, then Openings.moe), **AnimeThemes**, and **Openings.moe**. A
manual source selection is not silently overridden. **Find full song**
uses the ordinary Music sources and is separate from TV-version playback.

- [AnimeThemes Audio](https://github.com/AnimeThemes/animethemes-api-docs/blob/main/docs/jsonapi/reference/content/audio/index.md)
  is the original video's audio track. TSUGI requests an exact theme and
  prefers its official audio URL, or uses the same theme's WebM where
  audio is absent. MAL IDs must match a verified MAL resource rather than an
  AnimeThemes numeric ID. No key is required for the public lookups.
- [Openings.moe](https://openings.moe/hub/dev/api.php) supplies the clip as
  video. TSUGI checks exact series, song, artist, OP/ED and sequence, uses
  strict UID lookup and validates the detail entry again. Conflicting
  metadata does not play. Playback uses the service's public streaming
  host; TSUGI does not download the clip or rehost it.

A clip pauses existing Music when it starts, without replacing the queue,
source preference or playback history. Closing the preview stops it.
On API or media failure Auto tries the other TV source without guessing a
different recording. If neither source can serve the exact cut, retain
the full-song action and show the unavailability message.

The browser fixture verifies audio/video startup, an API failure, media
failure, manual choice, keyboard dismissal and compact size with synthetic
clips. The public Openings.moe metadata endpoint and MP4 range support
were confirmed separately. AnimeThemes returned HTTP 503 from the build
environment; its live availability is not certified by the fixture.

## Video catalogue

The **Videos** tab at the end of Anime Music's navigation jumps to a
dedicated section below the existing theme shelves, before **Search by
series**. The chart, audio themes, series lookup and saved themes remain
on the same screen. Filter the Openings.moe catalogue by openings or
endings and by anime, song or artist. The section fetches the public clip
list as it comes into view and resolves the exact chosen UID only when
you watch. It does not depend on AnimeThemes metadata. **Auto** starts
with Openings.moe and tries AnimeThemes only for the same theme's video;
it never silently plays audio in Videos. Catalogue art is reused only for
an exact credited title and theme. The built-in OP/ED tile is used when
no unambiguous artwork matches.

The video fixture checks the dedicated route, filter results, exact-video
playback while AnimeThemes is unavailable, no audio-only substitution, and
compact layout. The [official 11eyes credits](https://www.marv.jp/special/11eyes/)
conflict with two Openings.moe catalogue rows; those reversed entries are
excluded until their listed credits are corrected.
