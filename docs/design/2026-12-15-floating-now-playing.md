# Music: floating Now Playing and shared hub switcher

- In the desktop app, the mini-player floats inside the Music content area, not across the sidebar. Its height still reserves scroll clearance in Music.
- Keep the media switcher in the shared rail footer. Playing, pausing and opening the full player must not translate the rail.
- Expand player is a labelled action on the same surface, without another translucent capsule. Preserve keyboard focus, hover and reduced-motion behavior.
- Keep Discover's extended hero and artwork projection. Featured collections uses a single Browse catalogue entry; the main destinations remain in the rail.
- The optional ambient tint uses the current artwork when its pixels are readable; it does not change the selected app theme or request extra artwork. Existing expanded player compositions and controls are unchanged.

## Release check

Use the focused Music Discover, Music Player Layout and Workspace Craft browser regressions. Confirm the footer matches Movies, Reader and Vault within one CSS pixel, the floating player remains separate from the rail, and playback and focus survive opening and closing the full player. Verify the browser evidence in the next Windows WebView2 test package before relying on native rendering.
