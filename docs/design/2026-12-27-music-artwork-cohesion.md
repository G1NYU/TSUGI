# Music Discover artwork cohesion

Approved direction: an intact cover beside the title and controls, a restrained colour wash from the same artwork, and square featured collection thumbnails with labels outside. Catalogue, playback, queue, identity, source selection, and main player remain unchanged. Actual now-playing sleeve uses the same desktop alignment; compact windows retain an independent small sleeve and reachable actions.

Verification: typed and built the standalone Kai renderer; inspected desktop, intermediate and compact fixture captures. Browser assertions cover intact square artwork and no mask, exact artwork identity, consistent gutters, safe long-title wrapping, stable slide pagination at 2048/768/390, playback/pause without reload, and seven-slide cases at 320/390/480/1920/2560 (including unavailable artwork and touch). Landscape decoration and Stories floating glass verifiers passed.

Two broader browser gates remain red on both the exact preceding commit b03c398a and the changed renderer: the mini-player painted-frost pixel probe at 2048 and the lower Discover horizontal-lane forward edge assertion. Baseline reproduced the same frost metrics and edge failure. These are not new regressions but require resolution before a combined Windows release; the tests remain strict and enabled. Physical WebView2/Windows hardware not verified.
