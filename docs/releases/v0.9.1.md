# TSUGI 0.9.1

This update tackles the lag in Movies & TV Home and Discover, adds couch-friendly controller controls, and refreshes the Music, Reader, Vault, and Settings experience.

## The big fixes: Movies & TV performance

- Home and Discover now use the same Windows maximize and restore behavior as the other hubs. The old screenshot overlay no longer holds the interface while the window changes size.
- Home does less work as you scroll. Shelves prepare artwork as they approach the screen, reuse previews where appropriate, and release outgoing hero art after interrupted transitions. These changes target the choppy scrolling and delayed Restore that made this hub feel slower than the rest of TSUGI.
- Fixed the setup screen flashing when returning to an already-configured Movies & TV hub. AIOStreams Home no longer briefly shows an empty Live TV shelf on launch.

## Xbox-layout controller support

- Navigate Movies & TV cards, results, menus, and stream choices with the D-pad or left stick. **A** selects, **B** goes back, and **Y** opens options for the focused item.
- Control video from the couch: **X** plays or pauses, and **LB/RB** skip backward or forward.
- Press **Menu** to bring up the on-screen Movies & TV search keyboard. It has letters, digits, Space, Backspace, and Done, so you can find a title without reaching for a keyboard.
- **App Settings → Controller settings** has an illustrated button guide. Held inputs are cleared when the window loses focus or a controller disconnects.

## Movies & TV Home, catalogues, and appearance

- Home now opens with built-in catalogues, without requiring Stremio catalogue rows. Signed-in Stremio users can still opt into those rows. This doesn’t change how existing playback sources are selected.
- Streaming Services, Discover, and Genres open their own catalogues. Provider cards use actual service marks; the three rows share the same hover behavior and card alignment.
- On a default layout, **Streaming Services now sits immediately under Continue Watching**. Next Episodes is opt-in. Pin, hide, or move shelves in **Appearance → Home layout**, and keep a different setup for each profile. Existing custom orders aren’t reset.
- The hero artwork now fades through the Streaming Services row without a hard seam. Its rating follows your theme accent, and the provider mark stays intact. Poster and hero controls live together under Appearance.

## Music

- **AutoMix now fills the actual Up Next queue**, so Next and the end of a track can continue through compatible Eclipse add-ons without saving an album first. Improved artist matching for artists with the same name, cancellation when AutoMix is turned off, and retries when a stream is still preparing.
- The expanded player uses a soft, album-colored backdrop. The bottom player has a frosted finish with an artwork-colored fallback instead of a flat gray panel when live blur isn’t available.
- Gallery is the new default expanded layout, with Inkline controls, Kinetic Soundwave, and artwork-colored Ribbon visuals. Your saved player choices aren’t overwritten.
- Refined Discover and the Listen workspace, including the cover-to-badge spacing, the AutoMix pill, and access to Up Next and the full player. The new shared cat artwork is available in Music and Reader.
- Renamed **Ink** to **Radio & Sets** and reorganized it around live radio, sessions, and recorded mixes. Tiny Desk appears first in sessions, and Phonkio Radio joins the station list.

## Reader and Vault

- Multilingual source packages show as one entry with language settings and flags. Language choices stick, including when you reopen a source. New setups start with English; other languages can be enabled individually, and **Disable all** is available.
- Reader can show an availability hint before you install an extension. It’s a quick signal, not a guarantee that every chapter loads.
- Suwayomi-backed Reader sources can display **AVIF chapter images and covers**. Improved Reader recovery and keyboard focus when closing language and source settings.
- **Vault** can save eligible direct HTTPS MP4 files you have permission to download, then play or resume them offline from the completed list. This does not add a universal download button for streams.

## Across the app

- The compact sidebar is consistent across hubs, including AIOStreams. The collapse control sits at the bottom, selected items glide between buttons, and Reader’s notification dot no longer shifts the bell.
- Settings pages, drawers, and context menus share the same styling. Cleaned up spacing, clipped labels, unnecessary dividers, and focus states. Selected tabs that used an underline now use a colored border.
- App Settings search can take you directly to Reader repositories or Music sources. Everyday controls now animate in place, rather than through a demo panel, and respect reduced-motion preferences.

## Updating

Download the Windows x64 setup EXE from the release. The optional SHA256SUMS.txt lets you verify the download.
