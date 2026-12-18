# December 19: TSUGI interaction polish

Base: public v0.9.1, `e435f0a4fb89dcde81b683c5f98beec7ec6b8be6`. This is a follow-up source pass, not a release or Windows installer.

| Surface | Change | Acceptance |
| --- | --- | --- |
| Expanded Music | Remove the extra visual provider-attribution line from the shared audio badges; keep the provider name, format badges and screen-reader attribution. | Expanded and Discover badges show the correct format; the provenance note occupies no visible row. Opening and closing the player does not restart audio. |
| Music queue | Find current track jumps and focuses the existing playing row. A short pointer cue draws attention to that row; keyboard and reduced motion skip the cue. | The target stays reachable on compact layouts. The active track, queue order and audio request do not change. |
| Movies & TV details | The Queue action confirms the saved state with a list-to-check transition. Both labels share the same footprint and update immediately. | No movement of the action or its neighbors on activation/reversal; accessible state and reduced motion remain intact. |
| Reader | The saved page gets one small bookmark after the page is shown; the counter keeps its footprint. | Verify exact scanlation and page, no replay after turning away/back, and a static cue when motion is reduced. |
| Vault | Help opens below its trigger, enters normal keyboard order and returns focus on dismissal. Remove the misleading directional hint and zero-activity counter row from an empty queue. | At 2048×1124 and 440×800 the opener stays put, Tab finds Got it, and dismiss preserves the saved preference. Empty-state Add link still focuses the composer. |
| AIO settings | Section entrances and decorative icon movement honor reduced motion. | Compare the wide and compact AIO settings routes; retain normal motion and keyboard focus. |
| Shared settings | Press feedback replaces squash on keyboard focus. Delete the unused search entrance in App and Player Settings. | A real hold does not change the setting until activation; keyboard, stored values, search and reduced motion continue to work. |

Windows maximize/restore, Home artwork rendering, playback transport, Reader persistence, and provider access behavior are outside this source change. Keep the existing Windows and browser release gates. UI checks use the standalone production renderer with synthetic provider/native fixtures, not a fresh Windows install.
