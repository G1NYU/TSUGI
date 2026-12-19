# TSUGI media planners

## User flows

- **Music → Discover → Make me a mix:** preview tracks from the local library and connected Eclipse sources. An optional artist or track search goes only to those Eclipse sources. The prompt stays local unless the user enters an experimental NVIDIA key. Deselect tracks before adding them to Up Next. Queueing never starts playback. Eclipse entries from this flow retain their Eclipse-only playback policy after a restart.
- **Watch → Your Taste:** distinct Anime, Series and Movies recommendations based on recently finished titles. Never upload full watch history or send it to the model. The existing metadata providers may receive a catalogue lookup for a title or a genre. The page never adds titles to Queue on its own.
- **Your Taste → Plan a double feature:** find two real films, apply the runtime and supported country/genre filters, exclude Watch History and Queue, then allow an explicit add. Catalogue presence is not proof of available playback.

## Provider and privacy

No account or key is needed for local planning. Experimental NVIDIA ranking is available only in the trusted Windows app, only after the user enters a key and asks for a preview. The key stays in the current dialog; the request contains the cue and a bounded shortlist of numbered catalogue metadata, not media URLs, folder paths, queue records, playback progress, or account history. Fixed HTTPS destination, no redirects, one request in flight, time and size limits. Unknown IDs, duplicates, or an ineligible movie pair are rejected. The user sees the on-device fallback if NVIDIA is unavailable. The [NVIDIA Developer Program FAQ](https://docs.api.nvidia.com/nim/docs/product) describes hosted trial endpoints as development/testing resources, not free production infrastructure for all users.

## Cross-device Windows acceptance

1. On two disposable Windows installations, include one regular per-user installation and one all-users installation. Seed different fixture favorites, reading progress, and Vault state on the two machines. Check install path, scope, physical app version and build SHA independently.
2. Install the same verified candidate Setup in place from v0.9.3 and check those fixtures. A portable ZIP is useful for visual testing, but cannot prove the installed updater.
3. For an authorized stable offer, create the release draft with the exact source SHA as its target *before the tag exists*. Verify its target, exact Windows Setup and checksum, then confirm that the public Latest response, tag ref and ancestry all identify that same commit. A branch label is not accepted by older TSUGI discovery code even when the tag points to the right commit.
4. From an older install on each device, exercise Check for updates → Download update → verify → Restart & Install. Confirm exactly one usable reopened app from the same directory and that its own data stayed intact; test pre-copy cancel separately. Follow the [updater acceptance gates](tsugi-updater-acceptance.md) for active sessions. A successful manual Setup is not end-to-end updater proof.
5. The planners are not cross-device sync features. Each instance uses its own profile and provider session. Do not copy real user keys or media history into fixtures, screenshots, logs, or CI.
