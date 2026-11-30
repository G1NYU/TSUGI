# P3 — Visual and functional acceptance (2026-11-30)

Scope: the feature/tsugi-read-runtime branch through P3; no new installer or release. The previous accepted L11 installer remains untouched. A green fixture run is not live acceptance.

| Gate | Verified evidence | Still required |
|---|---|---|
| P1 destination picker, buttons, hero, Watch settings, Refract copy, calendar, metadata, cat | CI 46378173541 and 46379505266 passed full browser suite, native check, lint/typecheck/build; original P1 regression gates retained. Artifact 15357034731 contains 234 browser PNGs, all screened via contact sheets; targeted full-size narrow formatter, short settings, calendar. ZIP CRCs passed; SHA-256 0fccd01ed170ec2c56e2bd344f2c14b6c0267ef06c1c8a84801c597b3315cd8f. | Physical Windows, keyboard/focus, high DPI and live artwork/layout. |
| P2.1 Nuvio | Metadata detection; native admission and restricted GET broker fixtures; exact one-use review; actual pinned Deno synthetic worker 11/11 in Windows job 141714933347. | Real OS sandbox, production supervisor/consent and network broker IPC, reviewed real plugin result-to-playback flow. Do not enable downloaded code. |
| P2.2 YouTube startup | Six reviewed source blobs match 3349e42; foreground priority/prefetch tests and browser suite green. | Record cold first audio, warm transition, cancellation and download performance on real Windows with authorized provider. |
| P2.3 Stories | Opt-in, bounded original video discovery, native playback grants, exact video/duration checks, cancellation and resume fixture coverage; populated/narrow screenshots in verified browser artifacts. | Real original video and sound, seek/resume after restart, opt-out cancels requests; provider restrictions handled honestly. |
| P2.4 Reader automatic tracking | Five account-bound provider tests passed in 308-test Windows suite; packaged Reader smoke 46379505399 passed for predecessor. Follow-up integrates encrypted durable queue and explicit UI. | New CI, actual native completion proof, account/title binding, authorized remote readback, offline retry/restart, wrong-account and unlink refusal. |
| P3 final audit | Preliminary full browser capture screening and automated regressions passed for predecessor. | Review latest integrated screenshots, close above implementation/acceptance gaps and perform physical Windows validation. No claim of final completion. |

Links: [Unified CI](https://github.com/G1NYU/TSUGI/actions/runs/46379505266), [packaged Reader smoke](https://github.com/G1NYU/TSUGI/actions/runs/46379505399), [actual preview artifact](https://github.com/G1NYU/TSUGI/actions/runs/46378173541/artifacts/15357034731), [Reader tracker contract](reader-tracker-delivery.md), [Nuvio contract](nuvio-plugins.md).
