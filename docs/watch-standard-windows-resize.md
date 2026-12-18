# Standard Windows resize in Movies & TV

Home and Discover no longer opt into a screenshot cover or request Restore
previews. Both use the same Maximize and Restore commands as Anime, Music and
Reader. This does not change catalogue rendering, navigation, or playback.

The cover was introduced on Home in `c3fbace3` and enabled on Discover in
`b5d50f9b`. An earlier Windows replay recorded Discover Restore changing native
geometry at about 100 ms while the temporary cover remained until about 470 ms.
This is evidence about the resize handoff, not about steady-state scrolling.

Acceptance: from Home and Discover, check rapid Restore and Maximize with a
mouse and keyboard at wide and compact sizes. Compare click-to-live paint with
the unguarded hubs on the same display. A brief edge flash is acceptable;
clipped or unreachable captions and delayed interaction are not. Report
Windows output separately from browser geometry. Do not treat this change as
a fix for scrolling while the window size is unchanged.
