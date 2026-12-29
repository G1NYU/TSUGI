# Music continuity across AIO (source-only, 29 December 2026)

The retained Music workspace used to treat merely opening AIO as a competing
video session, stopping native audio without recording a resume checkpoint.
Music now stays mounted and keeps the same native request or browser element
while users browse AIO, including a title and its version picker. Existing
compact companion controls are placed above AIO's own mobile navigation.
Automatic trailers wait while music is playing or resolving; an explicitly
started video still owns playback.

The desktop player takes ownership synchronously immediately before its native
load (including granted and external playback). The music owner cancels pending
requests, stops active audio, retains the exact position, source, queue, and
output selection, and invalidates stale events. Video ownership stays through
mini-player navigation and only its current owner releases it. Music stays
paused after the actual video closes, and explicit Play resumes at the saved
position. No provider, native audio decoder, or authentication protocol changed.

Verification: unit ownership/policy tests; standalone production Kai/TSUGI
renderer build, web typecheck and lint; `verifyAioMusicContinuityBrowser`
exercises real local WAV and a synthetic Windows audio bridge through AIO
browsing, autoplay suppression, native load ordering, exact checkpoint, WASAPI
output selection, queue continuation, delayed native startup/end rejection,
and 2048/440 companion geometry. Adjacent verifiers:
`verifyNativeMusicOutputBrowser`, `verifyMusicPortableResumeBrowser`,
`verifyAioDirectLinkBrowser`. Local screenshot evidence uses synthetic
catalogue and audio; actual installed WebView2/mpv and hardware Bluetooth
remain physical acceptance, not claimed here. The next test candidate must
include the new browser verifier with all established release gates.
