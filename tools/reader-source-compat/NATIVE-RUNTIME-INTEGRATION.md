
# Native Reader thin runtime integration contract (source-only)

Status: production launch is not enabled. Existing accepted authored modes and
release behavior are unchanged. The final thin callback+verifier bundle must be
built and pinned, reviewed, and actually tested before wiring the private
seams below into the normal Reader.

## Runtime vs source authority

1. The installer/package owns one public runtime manifest and exact SHA-256
   compiled into the native app. The manifest contains only source-built
   JRE/classes/dependencies/agent/verifier/license bytes. The separately
   admitted signed publisher JAR must never be in this manifest or classpath.
   A source actor cannot choose the launch command, runtime path, manifest
   hash, JVM options, verifier command, or arbitrary JAR path. The current
   authored-only artifact `18258800731` proves thin packaging and exact 79-JAR
   order, not a production publisher launch; its fixture.jar is expressly
   refused. Final callback and verifier changes require new exact pins.
2. On native actor lazy wake, read only the package-owned runtime at the
   canonical native install/portable root, pin all ancestors and files, bound
   and parse the release manifest using `RuntimeManifest::from_release_bytes`.
   Append a synthesized manifest.json row with original byte count and exact
   compiled digest (do not serialize the parsed JSON). The existing successful
   persistent generation code supplies manifest-addressed `g-<full base32>`,
   exact no-replace pending publication, complete pending adoption only, no
   unsafe repair/deletion, and explicit path-limit refusal. Reuse that code
   rather than duplicating the copy path. For this public runtime only, stage
   ACL is protected exact owner/current ordinary user + SYSTEM + Administrators
   full access + S-1-15-2-1 ALL APPLICATION PACKAGES RX; no other grant. Hold
   the exact manifest, single-link files and ancestors in SharedPublicRuntime.
   Do not grant AAP on owned profile, its parent source roots, JAR, preferences,
   logs, tmp, private SQLite state or credentials. Verify native actual ACL
   and inventory on every wake; source and target source pins remain held
   during initial copy and hash. One runtime byte copy per manifest per user,
   not per source or restart. Keep same stage across source switches.
3. TrustedRuntime owns the SharedPublicRuntime pointer, native-only methods
   passive_verifier_java(), passive_verifier_classpath(), verify_retained().
   The verifier must run only from those exact held paths; its independent
   classpath is not the host classpath. Source acquisition and explicit native
   user consent remain registry responsibilities. ApprovedPassiveArtifact or
   ActiveArtifact yields a sealed borrowed NativeLaunchProof<'_> with held
   exact JAR path/file, package/version, signer/SHA/size, exact entrypoint,
   source IDs and launch-generation identity; only that proof can reach
   host launcher. Bind actual handle identity (FileIdInfo volume and ID)
   not a path string, digest or renderer projection alone.
4. Derive a separate AppContainer SID per owned source profile, admitted
   package SHA and exact signed i64 source identifier (or for a factory
   admission, a distinct ephemeral admission scope for the exact offer).
   Native owner-only root FileId + user SID + domain-separated identity
   hash. Each source JAR root and low writable data has exactly the source
   SID's ACL, never AAP or other source SIDs. For a multi-source publisher
   record, use separate source-private JAR hardlink-free copy (small signed
   JAR, content-addressed, not the shared runtime) or review ACL grants to
   the exact admitted source set; do not share data across IDs. Retain the
   exact JAR pin for the complete child lifetime. No arbitrary classpath
   attachment: fixed loader accepts one exact immutable signed JAR, verifies
   declaration/class origin/source IDs, refuses writable search path,
   manifests with Class-Path/agents/executable alternatives and extra loaders.
5. The existing pre-resume controller's token/session, exact three handles
   and decoy, Job one process kill-on-close, desktop, image mitigation, strict
   environment and bounded binary pipes all stay mandatory. Refactor command
   assembly only: runtime must resolve every ordered manifest classpath entry
   to its held file, fixed -javaagent argument follows exact compiled native
   mode and fixed MainKt native entrypoint; JAR remains out of classpath and is
   an exact separately admitted loader input. No arbitrary options. Replace
   current bundle_.verify_acl(user,exactProfile) only for the public-runtime
   constructor with SharedPublicRuntime::verify_retained(); retain exact
   source private JAR/data ACL checks. Verify all transferred HANDLE values
   before Rust ownership. No child is launched from the seam by itself.
6. Only a genuine actual protected child inventory, exact approved metadata,
   actual held JAR identity and terminal Job0 can construct a sealed
   ContainedFactoryWitness. It carries the native approval launch-generation,
   actual runtime pin, package/version/signer/JAR size/SHA/entrypoint/source
   ID set; methods match native registry contract (matches_held_artifact with
   FileIdInfo, verify_process_witness, getters). No bool or fabricated
   constructor. Registry pairs this exact witness with pending approved
   receipt for atomic activation; failed proof leaves old active intact.
   Reopen durable active state after restart only through actual held JAR
   revalidation/proven exact factory. Do not call verifier or publisher on
   Home, local-only or completed offline reads; one child lazy at a time.
7. Native callback Work/BrokerPlan remains exact source+package+generation
   and selected title/chapter/page scope, known user-approved origins and
   independently reviewed routes. No generic arbitrary source request,
   cookie/auth export, loopback exemption or OS policy change. Source switch
   waits on exact previous Job0, closes stale I/O and abandons old operation
   token before new scope. Preserve native state/queue/download/session
   authority and existing no-network offline paths. No JAR run in ordinary
   AppContainer on actual user state until independently approved production
   isolation model or stronger boundary. Ordinary AC is not LPAC.

## Required actual Windows acceptance (one build, separate standard-user jobs)

* Exact source-built production manifest (no fixture and no fat runtime.jar),
  pinned classpath/provenance, agent and separate passive verifier; unknown
  object/duplicate/path/extra JAR/missing classpath/wrong digest negative.
  Normal feature-off build unaffected. Public runtime contains no source data.
* At least two authored small inert JAR/source profiles with distinct exact
  SID identities and separate data; actual native token evidence low IL,
  zero capabilities, no admin, exact interactive session, Job0, 3 handles.
  Both read/execute the same actual runtime file IDs/digests; runtime write,
  create, rename, delete, WRITE_DAC/WRITE_OWNER all refused. AAP grant
  confined to runtime; other source JAR/data and native SQLite/profile/private
  sentinels denied in both directions. Each own JAR RX, own low data
  bounded writable. Arbitrary publisher and remote network not used.
* Actual separate process first publish vs same manifest runtime restart,
  verify exact stage FileId, copied bytes 0 and no second runtime stage.
  A→B→A switch verifies actual previous Job0, never two JVMs; same
  immutable stage reused and cross-source data denied. Old-generation and
  wrong-source stale callback/approval/receipt refused. No secret output.
* Source manifest/path/ACL/hardlink/reparse/same-size byte tamper and extra
  file, mixed/incomplete pending, long profile all fail before child.
  Unknown or changed publisher bytes/signature/entrypoint/IDs, unapproved
  network route, cancellation, child early exit, wrong nested frame and
  blocked write refuse and reap owned Job. Existing approved active record
  survives failed replacement. Explicit no unsafe deletion/repair.
* Run existing real standard-user WebView catalogue/detail/library,
  partial page exact restart, offline queue and local CBZ, Home/Books no
  JVM; no legacy server process/HTTP or bundled server launch. Distinguish
  source compatibility from authored fixture assertions and actual permitted
  provider verification. OTA normal migration/repair/uninstall and original
  data preservation remain packaging gates.

Current source-only additions do not link a production feature or provide a
constructor that could pretend a publisher proof. The final integration must
connect the existing persistent staging constructor, strict parser, shared
runtime owner, sealed registry proof and actual contained controller. No
normal/release CI or publisher execution has been started by this change.
