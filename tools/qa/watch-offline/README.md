# Isolated Windows offline file lease test

This runs on disposable hosted Windows only, with the original synthetic WAVs created inside its private temporary directory. It does not use or change any TSUGI account, profile, download or application.

The harness exercises the official [pinned mpv C ABI](https://github.com/mpv-player/mpv/blob/aeb726b441fd36b1ad4c2d34699e9e2ac0bb8a5f/include/mpv/client.h), [loadfile/event contract](https://github.com/mpv-player/mpv/blob/aeb726b441fd36b1ad4c2d34699e9e2ac0bb8a5f/DOCS/man/input.rst), and [Windows file sharing](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew). It verifies two distinct physical file/playlist identities, advancing playback, and releases only upon the corresponding end event. This does not verify TSUGI's Rust lifetime wiring or a same-handle custom mpv stream. Don't interpret a green harness as shipped offline playback.
