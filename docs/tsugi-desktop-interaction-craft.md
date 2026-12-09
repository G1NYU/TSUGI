# Desktop interaction craft pass

This pass keeps TSUGI’s approved art, palettes, typography, sidebar, content layouts and player skins. It applies the upstream [Make Interfaces Feel Better](https://github.com/jakubkrehel/make-interfaces-feel-better/tree/main/skills/make-interfaces-feel-better) and [Emil design engineering](https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng) checks for motion budgets, input feedback, stable geometry and accessible focus. The baseline is the corrected Watch History tree at `83d6983`.

| Before | After | Why |
| --- | --- | --- |
| The desktop workspace exit waited for a fade. Retained Music and Reader could already be visible during those frames. | Desktop workspace swaps commit without an exit fade. The selected workspace alone can paint. Browser-server authentication keeps its separate transition. | High-frequency navigation should not delay work or expose two screens. The unmodified build painted both Home and Music in consecutive frames on a real keyboard transition. |
| Desktop menus reused dropdown entrance/exit choreography. | Repeated context and dropdown menus appear immediately. Keyboard highlights and pointer cues are still visible. Tooltips wrap at the available edge without stretching their trigger’s row. | Deliberate state feedback matters more than a repeated entrance. |
| Narrow Music placed a fixed-width listening dock over the results, leaving a clipped strip of the old browsing screen next to it. | Listening fills the area beside the rail on compact windows. Covered browse controls do not take focus, and navigation reveals the requested destination without restarting audio. | A compact dock should show one readable workspace, not a narrow slice of a different layout. |
| Generic overlay settings could draw desktop drawers for half a second and still slide when reduced motion was requested. | Occasional drawers and modals retain a 220 ms entrance and 140 ms exit. In reduced motion their animation and transition are removed. | Preserve orientation when it helps without making users wait or imposing motion. |
| Poster keyboard focus could enlarge the artwork, and cover transitions could run with reduced motion. | Keyboard focus uses its existing visible outline and shade, not magnification. Pointer enlargement is opt-in to normal motion and preserves the card frame. | Repeated focus should not move the visual target. |
| A section jump in App Settings put a focus outline across the entire form width. | The ring follows the heading, keyboard focus stays visible, and the media choices have 44 px hit targets on coarse pointers. | Focus should identify the destination rather than look like a selected text field. |
| The live Vault row could change the proportional width of its byte-count digits. | Download row and local file sizes use tabular figures. | Numeric updates should not pull other metadata sideways. |

## Coverage

Tests use controlled profiles, original app artwork and fixture provider data. No reader library, tracker accounts, downloads or media were taken from a real user.

| Workspace | Review and interaction paths |
| --- | --- |
| Home and onboarding | First visit, personalization, profile chooser and return paths; keyboard and pointer switches to the main workspaces; restored independent scroll. |
| Watch | Populated and uncached History across six widths; exact opening, cancel/removal and refresh; Discover, Asian Drama and Anime/AMV catalogues; native-player bridge fixture, stream Versions and subtitle selectors; compact settings and source actions. |
| Music | Hub, Discover, Anime Music, local library and artist/album navigation; dock and expanded Gallery/Junction/Nocturne/OFFCUT; play/pause, seek themes, lyric timing, queue and source UI. |
| Reader | Library and narrow settings; local/extension reading, chapter and spread controls, keyboard direction, book / EPUB / PDF reader, notes and resume; settings focus and external artwork fallback cases. |
| Vault | Link capture and focus, empty/active/failed/completed queues, review/cancel, exact destination and progress labels at desktop and compact widths. |
| App Settings and shared UI | Search and section jumps, visible focus, Escape and focus return, mixed media choices, native and custom dialog paths, dense menus, active accent, local source health and reduced-motion surfaces. |

The frame test asserts one painted workspace at a time across real media-rail actions for keyboard and mouse at 1440 and 390 CSS pixels; the separate workspace geometry test covers 1440, 1024, 768 and 390. The 48-entry history fixture tests 2048 down to 390. The player drawer is checked for its normal and reduced-motion styles on the rendered surface. There is no claim of pixel parity on every locale, physical Windows/WebView2 or DPI configuration, nor live playback from every provider.
