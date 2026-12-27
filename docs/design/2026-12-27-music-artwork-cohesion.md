# Music Discover artwork cohesion

Approved direction: an intact cover beside the title and controls, a restrained colour wash from the same artwork, and square featured collection thumbnails with labels outside. Catalogue, playback, queue, identity, source selection, and main player remain unchanged. Actual now-playing sleeve uses the same desktop alignment; compact windows retain an independent small sleeve and reachable actions.

Verification: typed and built the standalone Kai renderer; inspected desktop, intermediate and compact fixture captures. Browser assertions cover intact square artwork and no mask, exact artwork identity, consistent gutters, safe long-title wrapping, stable slide pagination at 2048/768/390, playback/pause without reload, and seven-slide cases at 320/390/480/1920/2560 (including unavailable artwork and touch). Landscape decoration and Stories floating glass verifiers passed.

Both broader browser gates now pass on the combined standalone renderer. Lower Discover's flex max-content track measured intrinsic image dimensions instead of visible tile sizes, leaving thousands of pixels of phantom scroll. Explicit grid columns constrain the lane to actual card geometry; the viewport's focus gutter no longer indents the first cover. New assertions compare the cover, heading and hero at five widths and prove the last card meets the trailing gutter. The original thirteen-click bound and edge assertions remain.

The frost probe was sampling cropped compositor output and foreground glyph edges, rather than the underlying pattern. Full-frame compositing, interior sampling, and half-period phase inversion isolate the transmitted fine stripes from fixed foreground detail. The 25% attenuation threshold is unchanged; opaque response is now also checked. Combined run: painted/unfiltered edge response 5.78/45.37 at 2048px, 4.19/38.52 at 440px; opaque zero. Deliberately disabling the blur or making the plate opaque caused the verifier to reject both widths. No production glass style was changed.

Both complete Music Discover Entry and Lower Discover Playwright verifiers exited zero; physical WebView2/Windows hardware remains untested.
