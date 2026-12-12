# DirectComposition comparison for TSUGI's Windows resize flash

This is a test of the window presentation path, not a TSUGI redesign or a replacement renderer to ship.

- Keep normal Windows minimize/maximize/restore animations, the same native parent and child bounds, WebView2 runtime, 1920×1080 display and 1090×738 initial client size.
- Control: standard ICoreWebView2Controller attached to the same parent/child HWND topology.
- Comparison: ICoreWebView2CompositionController connected to an IDComposition visual tree with RootVisualTarget; use the same controller Bounds calls and the same page. Confirm the selected composition path; no page repaint tricks and no global renderer flags.
- Use only a local HTML fixture with a bright visual marker at the bottom right and clearly distinguishable caption elements. Start with a flat page and a synthetic full-width image, then add a small stack of gradients/overlays only if necessary to reproduce the symptom. No media or external links.
- Record actual desktop pixels, not browser screenshots alone. Repeat each case in both orders on the same runner, using separate WebView2 profiles. Require the exact old-size image plus black right/bottom frame on a control before interpreting a clean arm. Check normal and reduced-motion behavior separately.
- If the control does not reproduce, stop this minimal comparison: it cannot clear TSUGI's defect. If both reproduce, changing WebView host alone is insufficient. If only the normal controller repeatedly fails, test the alternative host in a disposable TSUGI integration, with keyboard/focus, non-client caption interactions, native video layering, DPI/multi-monitor, and playback.
- Reference: Microsoft Learn, ICoreWebView2CompositionController and IDCompositionDevice::CreateTargetForHwnd. Production Wry ownership, focus handling and input forwarding are outside this isolated repro.
