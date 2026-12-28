# Reading and anime reference motion — 28 December

The maintainer supplied a 105-second screen recording. Use it as a motion and composition reference, not a second application design system. The verified v1.1.5 test artifact is frozen; this is a separate source-only iteration until reviewed.

## Observed reference
- 39–45 s: a single illustrated discovery panel opens to reveal an actual group of choices. The remaining panels compress into narrow artwork strips with vertically oriented titles. Switching opens the next panel while the old panel contracts, with an approximately 250–375 ms synchronized, decelerating transition. The text settles in its own panel; the panel does not become an oversized decorative hover target.
- 90–96 s: the anime page shows portrait posters, a continuous moving selection outline and a gliding horizontal row. The focused poster remains stationary within its hit target; the outline moves into place while the row scrolls when necessary. The selected title's real artwork can support the hero; avoid repeated backdrop changes on incidental pointer movement.
- 99–104 s: book and manga reading items have recognizable cover artwork, title/author, true reading progress, and meaningful resume/detail actions. A simple shelf of covers leads into the reading detail with the cover at the right and chapter navigation below. The visible title and progress belong to the same entry.

## Integration contract

Apply the reference to the real TSUGI Reader/Manga, regular Books and Anime surfaces. Preserve the AIO keylines, type and glass material, current provider/local sources, saved progress, profile scope, exact navigation, and existing approved 3D Books carousel. No guessed metadata or fake categories, no unexpected reads/downloads or writes on hover. Source imagery comes from the user's existing library or catalogue, not the reference recording. Missing art uses the existing honest fallback. A plain compact control remains useful where a tall panel cannot fit.

Use one authored interaction per surface: cover/selection continuity in Reader, the illustrated functional accordion in regular Books, and a continuous outline/glide in Anime. Motion must stay interruptible and pointer, keyboard/controller, reduced-motion and compact layouts must remain functional. Validate on the actual renderer using synthetic fixtures, capture beginning/intermediate/settled frames, check focused content and artwork bounds together, and retain all previous regression gates. Platform hardware and physical Windows acceptance remain separate.

## Maintainer test feedback, same candidate

The maintainer reviewed v1.1.5 and asked to include the above changes, along with Music Discover repairs. Manual Next at the end of a YouTube Music queue with Automix enabled now follows the existing provider continuation path, preserving its exact source, and disabling Automix removes upcoming suggestions without restarting playback. Test it with synthetic provider responses only. Featured collections use the returned collection catalogue (not a three-item cap); scroll to reach the trailing unique cards. A localized artwork feather behind the upper-right controls provides contrast over very bright artwork, leaving the rest of the hero unobstructed. Sparse listening history remains real, not padded with duplicates.

The maintainer approved four distinct silhouettes: a cinema camera for Watch/AIO, a refined torii for Anime, an e-reader for regular Books, and stacked volumes for the Read workspace. They share the same 1.75px outline weight and stable targets; Light Novels keeps the bookmark-bound jacket. The shared icon mapping keeps all routes consistent, including Book shortcuts and the normal media dock.

The new Anime and YouTube manual-next verifiers join the existing exact-source candidate gate; previous checks remain active. Package only once the combined renderer is reviewed and verified.

### Manga chapter-detail reference (1:40–1:44, follow-up)
The user confirmed the Library/hero layout should stay as approved. The missing reference was the actual cover expanding into the series chapter detail, then collapsing back into the same poster. The detail now presents page progress above reading actions, a bounded 48-chapter numeric jump grid centred near the exact saved/next chapter, and a larger sharp jacket. Missing numbers are not generated; duplicate releases open the existing chapter-version list instead of guessing. The full list, downloads, bookmarks, tracking and search remain available. The visible direct-resume button is a 28px circular glass plate, within the original 44px target. A live, aspect-correct artwork frame animates between the actual cover and panel bounds for 360ms, then reveals the real page; reduced motion avoids the overlay entirely. Exact viewport and keyboard focus are restored after returning.

Follow-up: the Series chapter detail shares the unframed full-bleed artwork and title-bar clearance of Movies/TV and the Manga Library. Its header, Back action and cover are within the same surface; chapter paging stays aligned to both edges of the number grid. The resume circle uses the existing minimal open-book glyph. No Library shelf layout changes.

Follow-up: Manga and Light Novel chapter indexes now share the same transparent idle rows, glass hover and current/resume states, and accessibility fallbacks. Light Novel detail uses the same full-bleed hero, exact-source cover transition and chapter jump grid, preserving named chapters, locked chapters, paging, bookmarks, downloads and saved paragraph positions. The active Novel Desk owns the viewport without inherited catalogue containment. The browser verifiers exercise both chapter flows and compact layout.
