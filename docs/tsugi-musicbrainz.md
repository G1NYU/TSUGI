# TSUGI MusicBrainz enrichment (MN6)

Keep catalogue enrichment separate from playback. MusicBrainz IDs identify metadata, not media source or queue entries. Start with an explicit lookup from a collection page, never a scan of the user's library. The native client should use a contactable User-Agent, a process-wide rate limit of at most one MusicBrainz request per second, cancellation and a small metadata-only cache. Do not send playback URLs, account identifiers, file paths or credentials.

## Cover edition policy

Keep working provider artwork. MusicBrainz distinguishes the album as a release group from a specific physical or digital release. The Cover Art Archive may pick any appropriate release's front artwork to represent a group. Use that result only as a labelled generic fallback on a group view. On a specific release view, use Cover Art Archive only after separately verifying that edition's release ID and its link to the matched group; otherwise retain the placeholder. Do not guess from search order, release year alone, or a recording ID.

Fixture: [Random Access Memories release group](https://musicbrainz.org/release-group/aa997ea0-2936-40bd-884d-3af8a0e064dc) and [10th Anniversary release](https://musicbrainz.org/release/e65fcfb0-02dc-407c-ab28-8168dafcb999). Verify that existing provider art is untouched, group art does not fill the anniversary edition, an exact edition uses its own ID, and unknown or cross-group release IDs do not trigger art requests. The matching and artwork selection helpers only construct typed choices today. They do not fetch or display artwork.

Primary references: [MusicBrainz Web Service](https://musicbrainz.org/doc/MusicBrainz_API), [rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting), [release groups](https://musicbrainz.org/doc/Release_Group), [Cover Art Archive API](https://musicbrainz.org/doc/Cover_Art_Archive/API), and [MusicBrainz data licenses](https://musicbrainz.org/doc/About/Data_License).
