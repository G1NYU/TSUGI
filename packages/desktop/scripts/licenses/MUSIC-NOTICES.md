# Pinned upstream music tool notices

These three files are verbatim from the existing pinned upstream releases. No executable version, archive checksum, runtime policy, or installed notice names have changed. The build verifies their SHA-256 before copying them into `music-tools`, then verifies the complete package manifest and offline tool startup as before.

| Local notice | Exact upstream source | Git blob SHA-1 | SHA-256 |
| --- | --- | --- | --- |
| `yt-dlp-LICENSE.txt` | [yt-dlp 2026.12.06 LICENSE](https://github.com/yt-dlp/yt-dlp/blob/2026.12.06/LICENSE) | `68a49daad8ff7e35068f2b7a97d643aab440eaec` | `7e12e5df4bae12cb21581ba157ced20e1986a0508dd10d0e8a4ab9a4cf94e85c` |
| `yt-dlp-THIRD_PARTY_LICENSES.txt` | [yt-dlp 2026.12.06 THIRD_PARTY_LICENSES.txt](https://github.com/yt-dlp/yt-dlp/blob/2026.12.06/THIRD_PARTY_LICENSES.txt) | `dd0facae7b4ae0623762127f2d95ada3163cb9c0` | `510233b06ab5222b087d3384ac82ee3f369fde9991fb71e08175d88b72383584` |
| `deno-LICENSE.md` | [Deno v2.9.8 LICENSE.md](https://github.com/denoland/deno/blob/v2.9.8/LICENSE.md) | `b641c75c0b04ccfddcb1145d2554ab49b6ca9411` | `f62497fffecc0852960c8d3e6934b9db86d16396e9b604072e923892cae3a588` |

The 1.1.3 artifact-only Windows test run 51944887428 twice compiled the native shell and passed the renderer checks, but encountered an upstream HTTP 503 fetching the license and third-party notice respectively. Keeping the exact legal files in source eliminates this avoidable raw-CDN dependency without relaxing verification. When the executable pins change, update these files, their hashes and source references together.
