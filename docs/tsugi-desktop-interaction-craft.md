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

## Microscale motion follow-up

Baseline: `19a4002`. This is a separate pass on the button feedback and small state changes the maintainer requested, not another layout redesign. It uses short, interruptible CSS transitions and preserves the existing accent, artwork crops, control positions and behaviors.

| Before | After | Why |
| --- | --- | --- |
| Home toolbar and many Watch, Reader and Vault actions snapped between colors and had no physical press feedback. | Intentional action buttons and the icon-only media rail get 110 ms tonal feedback and a 0.96 press that settles in 90 ms and releases in 140 ms. Flat Settings links, chapter/track rows and ordinary tabs keep their geometry; keyboard focus is immediate. | A click feels registered without moving text or turning every hover into an event. |
| Home cards enlarged on hover even with Reduced Motion or “Keep welcome artwork still.” | The existing image crop stays fixed in those modes. Fine pointers can nudge the card arrow by 3 px and gently zoom the art when motion is enabled; cover blur is not animated. The arrow respects text direction. | Preserve the approved artwork at rest and avoid unnecessary motion on touch or reduced motion. |
| The Watch hub chooser's selected check was inserted on every choice, with no hover feedback for an unselected card. | Unselected cards now have a quiet hover border. The existing check fades/scales into place; only the last choice is selected and keyboard/reduced motion update instantly. | Clear feedback even during quick changes of choice, with stable card positions and no deferred selection. |
| Shared switch animations persisted under reduced motion. | Keyboard focus and reduced motion make the switch visual update immediate. | The checked state remains legible without movement. |

At 1440 × 900 and 390 × 720, the actual app verifies idle/hover/press/cancel across Home, Watch, Music, Reader, Vault and App Settings; disabled Vault controls do not respond, and immediate keyboard navigation and Settings focus-return still work. Repeated Watch choices leave one matching indicator. Tests compare reduced-motion geometry and the actual rendered Home art against its resting crop. The separate prior interaction pass covers the real player and drawer flows; unboxed Music transport, seek, native callbacks and menu animation behavior are intentionally unchanged. Physical Windows/WebView2 input and DPI review is still separate.
