# Research: owned synthetic Reader pipe transport

This branch is **not a production integration**. It uses no Mango, Han, Keiyoushi, publisher JAR, live URL, driver, network, admin policy or personal data. The test target exists only when compiling Windows integration tests with the existing `reader-hybrid-lab` feature. No normal application route, installer, actor or library module changes.

## Native-to-owned-host wire contract (big-endian)

The process owner creates anonymous stdin/stdout pipes, supplies a fixed build-owned JDK and single authored Java class. Standard error is discarded; stdout is protocol only. No listener or auth token. The protocol is a transport boundary, not a sandbox against malicious code.

Request: 4-byte unsigned length (18–2048), version 1 (u8), operation (u8), monotonically increasing request sequence (u64, positive, <= Int64 max), exact signed source identifier (i64; 0 only inventory), typed payload. One in-flight request. No arbitrary path/command/URL, no stringified floating-point identifiers. Source and chapter/entry admission begins in the **actual** `EngineReadRequest.route()` from the exact base and matches the `HybridAction`; the test's separate owner projects and validates inert fixture results. Renderer chapter token remains native-only.

Operations 1 inventory, 2 catalogue (mode 0 popular/1 latest/2 search; page 1–2; selection 0/1/255 absent; u16 UTF-8 byte length <=1200, <=300 Unicode code points), 3 manga (second bool), 4 chapter (second bool), 5 page (second bool, index 0), 6 close (second bool), 7 filters, 8 preferences, 9 preferences change (position 0/1, typed boolean encoding). Bool is canonical 0/1. Fixed exact signed source IDs read as Java long and returned as strings in metadata.

Response: 4-byte length, version, same op, seq, source, kind (1 JSON, 2 image), payload. A JSON response is capped at 2 MiB, image 1 MiB. Validate header and length before allocating; never accept arbitrary status/content, require the exact authored shape or known PNG. Broken, wrong, truncated and oversized frames cause the owner to terminate/reap the child. No raw child messages/logs are exposed. A bounded worker owns the two blocking pipe handles. The parent owns Child, checks cancellation/deadline every <=20ms while awaiting, terminates child and joins worker on failure; one request bounded queue, no unbounded output reader. On chapter close, owner clears exact session and waits briefly for EOF exit, then kills as necessary. Stale/wrong entry cannot start a child.

## Limits and next step

The prototype uses the real qualified routing types and equivalent native session rules; it is **not** a refactor of the existing `HybridController` (which has a private HTTP Host), nor a proof that pinned Mango can run over stdio. Its pinned entry point creates an authenticated HTTP listener and the fixture image is a loopback URL. A later minimal upstream adaptation needs a fixed in-process dispatch function, no listener/watch-stdin conflict, raw bounded image result without loopback fixture server. Do not copy all real endpoint handlers or attempt to proxy sockets. Publisher code remains untrusted.

The Java process here is an authored inert fixture; no AppContainer claim. The separate Windows containment lab must prove restricted token, explicit inherited handle allowlist, suspended startup/job assignment and cleanup before integrating JVM code. Blocking-read cancellation proof assumes only this authored child has the pipe handles; production Job/controller must guarantee all inheritors terminate before joining. No isolation bypass or source downloads. Feature-off compilation is checked separately.
