# Silk Segment: approved desktop control system

The second visual study was approved on December 23. Use a single material family across the desktop renderer, not one-off button shapes per hub.

- Segmented navigation and filters: content-sized quiet graphite rail, 16 px outer radius, 12 px raised selected plate; single shared marker where the group has exactly one selection, retained input and keyboard semantics. Multiple-selection groups retain individual selected states.
- A compact dropdown replaces its segmented rail, not nests within it: no outer fill, border, shadow or padding on the navigation wrapper. The dropdown label and single control sit directly on the settings surface. Keep genuine multi-field settings sections intact.
- Primary actions: 11 px soft corner, theme accent fill and contrast-adjusted ink, subtle upper reflection.
- Secondary actions: 11 px soft corner, shared neutral raised fill. Quiet section links remain unboxed until interaction. Destructive/warning intent and disabled/pending states stay distinguishable.
- Keep icon-only controls, native window controls, switches, fields, poster cards, media rows and video transport in their distinct functional roles. Preserve the actual hardware-inspired Music theme controls and the compact floating player where geometry carries meaning.
- Covered families: Home and onboarding; Watch, Discover, Anime, Asian Drama, AMV, AIO, Live TV, collections, detail/stream chooser, subtitle controls; Music library, searches, results, artist/album details, discover, Radio/Anime Music, provider/source settings, player settings and queue; Manga, Books, Light Novels, Stories, Reader settings and overlays; Vault, intake, downloads and account/transfer settings; global settings, dialogs, confirmation and shared UI primitives.
- Earlier screenshot annotations: discreet artwork credit/opt-out across artwork-backed heroes and a monochrome strip in Anime Continue Watching, with original thumbnail dimensions and progress retained.

Verification: fixture-backed production renderer, actual input and measured control geometry at desktop and compact widths. Live native Windows rendering remains a separate release gate. New styles replace the previous accent-rim and capsule expectations; dropdown/switch, media card, window chrome and input regression checks remain separate.
