# AIO Settings: compact keyboard clearance

In the Windows-style renderer at 700 × 820, switching streaming hubs and returning to AIO Settings could leave Tab focus on the Shortcuts row underneath the compact floating dock. The page had enough space to scroll manually, but its visible area still extended behind the dock. A focus-time scroll handler was unreliable on the hub-return route and is not included.

Compact desktop AIO Settings scrolls in the area bounded by the existing title strip and the shared bottom-nav reservation. This leaves the dock on its normal baseline and preserves the existing Settings typography, gutters, search, dropdowns and focus treatment. The wide settings columns and other hubs do not use this scroll container.

The connected Movies browser regression exercises the hub-return path, presses Tab from Theme to Shortcuts, requires the focused row to be hit-testable above the bar, and then exercises compact selects and manual scrolling. This uses the rendered app and fixture data, not an installed Windows/WebView2 build.
