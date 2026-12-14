# TSUGI 0.9 Beta 2 — scope and verification

Beta 2 is in development. [Beta 1](https://github.com/G1NYU/TSUGI/releases/tag/v0.9.0-beta.1) remains the current public prerelease; [v0.1.22](https://github.com/G1NYU/TSUGI/releases/tag/v0.1.22) remains stable. No Beta 2 installer or publication is implied by commits on the development branch.

| Scope | Implementation and evidence | Still needed |
| --- | --- | --- |
| Manga Series edge and search | At 2048 × 1124 the shared right gutter is 16 px instead of 32 px. Search, hero and chapter area share a right edge; the 32 px start inset remains. At 1280 px the trailing inset drops from 24 to 16. At 1000 px and below the outer gutters stay intact. The search submit circle now meets the pill's inner edge instead of leaving 13 px of padding; Playwright verified the unchanged 42 px target at 2048/440 px, right-to-left layout and keyboard search. | Review the combined app on Windows. |
| Music Library playlist entry | The focus ring now paints inside the input rather than beyond the clipping edge. Playwright verified a continuous two-pixel focus ring at 2048/480 px and creating a playlist with the keyboard. | Review the combined app on Windows. |
| Windows taskbar notification area | The [approved tray menu](design/windows-background-menu.md) restores the existing workspace; Music controls are conditional, use the existing playback command validation and do not restore the window; Exit follows the usual shutdown path. Three focused rules passed; the complete Windows test executable linked. | Verify Win+B/menu gestures, Explorer restart, overflow behavior, 100/150% DPI, actual playback while minimized, normal Close/Minimize and Exit on Windows. |
| Discord account | [Official OAuth2 profile linking](discord-account-linking.md), independent of local Rich Presence and webhooks, with explicit consent and minimal identity permission. Disabled until the exact Discord callback is registered and the Windows package opts in. | Confirm configured live consent and revocation on a test account; keep the account feature unavailable if this gate is not met. |

## Before packaging

1. Review the rendered Manga edition, Music Library playlist entry and Discord settings at desktop and compact widths, including keyboard focus, pending/cancel and error states. Preserve existing layout, colors, sharing choices and the user’s selected media.
2. Run the exact combined commit through typecheck, lint, production build, full browser regression suite and supported Windows tests. Check native tray behavior separately from browser snapshots.
3. Build one combined Windows test installer only after appropriate verification and scope approval. Keep the existing AppId and stable update behavior. Confirm both install scopes, upgrades, uninstalls, retained user data and exact artifact checksums.
4. Only publish Beta 2 as a GitHub prerelease after acceptance. The stable channel and Beta 1 artifacts stay unchanged.
