# R4 — Theme-aware stream selector

Approved direction (2026-12-02): the maintainer approved the interactive Harbor-inspired TSUGI preview, conditional on live user theme inheritance, and approved optional Nuvio-style badge packs.

## Design contract

- Product: choose an exact addon stream for a title or episode, or switch the current stream without losing position.
- Character: cinematic, precise, restrained.
- World: a film screening room and a projectionist's technical console; TSUGI's existing theme roles, font, wordmark and control geometry, not a second fixed palette.
- Moments: compact real episode/title artwork and the explicitly highlighted supported or uniquely preferred stream; no decorative generated artwork.
- Signature: one accent edge on the highlighted original row; original formatter content remains the dominant visual element.

Use a compact context/filter rail, full-width results, provider shortcuts, search, stable per-addon sorting, and optional technical comparison columns. Native selects retain keyboard behavior. On smaller screens the rail stacks and stream actions move below the formatter. Secondary filters collapse independently of the selected values. The default is original format, unchanged addon and row order, and badges disabled. Both shared entry points use the same component and profile-local layout/badge preferences. The first supported row is explicitly labelled as such; it is not an independently verified cache hit or playback recommendation. Prefer a unique matching saved format when available. Every playback action still receives the original native result and index; no playback URL is exposed and no autoplay is added. Unknown or conflicting metadata stays unspecified.

## Badge compatibility and provenance

Reference: [Elite Badges by LeoneVZ](https://github.com/leonevz/Elite-Badges), [manifest](https://raw.githubusercontent.com/leonevz/Elite-Badges/main/badges.json). [NuvioMobile stream badge implementation](https://github.com/NuvioMedia/NuvioMobile/tree/81e9cc60de41d7b079fb1ce2144205d7ac9c4fc8/composeApp/src/commonMain/kotlin/com/nuvio/app/features/streams) inspected for import/presentation separation. This is an independent, bounded compatibility adapter, not an arbitrary Nuvio regex interpreter. Only known enabled semantic IDs and approved public raw GitHub raster references are retained from an explicit URL or JSON-file import. Imported patterns/styles are not executed. The URL fetch is credential-free, nonredirecting, time/size bounded and optional; no network request until user import/enablement. Badge art is not bundled because redistribution permission was not established. Text labels always remain readable even when an image fails or has poor contrast on the active theme. The pack, layout and visibility setting are per Watch profile; original text remains available in either view. No credentials, native handles or stream identifiers stored in this preference.

## Validation and release gate

Native identity and index path remains unchanged. Unit fixtures cover explicit metadata, malformed/unknown rules, public image/manifest restrictions and profile preference isolation. Browser fixtures exercise original text equality, alternate layout, badge toggle, synthetic light palette inheritance, narrow/wide geometry, filter disclosure, retained stream-switch position and shared Refract menu with confirmed removal. The previous browser failure (three matching visible Refract watchlist controls) is addressed by consolidating title-level Refract actions into the existing shared menu, preserving operations and confirmation. Do not select an arbitrary matching control or remove the test assertion without replacing it with a functional uniqueness check.

The preview was approved; integrated rendering, real badge-image loading and actual custom theme selection still require CI/runtime validation. Unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, used as design guidance.
