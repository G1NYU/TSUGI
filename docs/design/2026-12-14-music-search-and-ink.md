# December 14 screenshots: Music Search and INK

The approved [Manga chapter list](2026-12-13-manga-chapter-bands.md) and [accent-tinted count](2026-12-14-appearance-reader-follow-up.md#final-manga-markup) are the reference for Music Search. The actual Music search bar is the reference for the Manga header search: a dark pill with one visible boundary, the shared circular right-arrow submit and the same small inset. Keep the existing Manga header lane aligned with the Series hero and chapter body.

| Screen | Acceptance |
| --- | --- |
| Music Search | The real visible track count uses the Reader's circular geometry and accent treatment. Each alternating band runs from the leading track edge through queue, download and save actions, without nested paint or an inset rule. Hover, focus and currently playing treatments cover the whole row. |
| INK video | Before selection, results stay aligned with the inline field. Once opened, the established video player and its result list are centered in the available hub, not in the window or sidebar. Close returns focus to the selected result; the ordinary YouTube link remains. |
| INK recorded shelves | The native horizontal bars are hidden. Trackpad, touch and keyboard use can still reach the whole shelf. Leave unrelated vertical scrolling alone. |
| Manga header search | Uses the same 52 px shared bar, 44 px action, right-arrow glyph and small inset as Music. Keep the Reader's readable border, existing provider search, keyboard submission and compact layout. |
| Music Library detail filter | The inline live filter uses the shared compact padding and a visible focus ring, aligned with the All sources control. Typing still filters only the selected Library view; there is no duplicate submit flow. |

No change to the Reader chapter UI itself, provider search or media ownership. Verify the actual rendered controls at desktop and compact sizes before packaging; an installed Windows build and a live video source are separate checks.
