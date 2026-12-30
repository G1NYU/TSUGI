# Source-owned native Reader transition staging (private QA)
The exact runtime artifact from ad08f42d/run52797124786 contains no publisher
JAR and no legacy server/Redo runtime. Manifest fe65024d... is the exact native
compile pin. The policy catalog d84d7b46... in this private test is the initial
metadata-only catalog, not a claim that media or actual publisher sources work.

For a **future** exact integrated app candidate, update the normal native stage
in the Windows package workflow, retaining all unrelated Music/Vault/media,
native PE, updater protocol and installer validation steps:

1. Compile the actual integrated app with
   `TSUGI_NATIVE_READER_RUNTIME_MANIFEST_SHA256` set to the exact approved
   runtime manifest digest, and the separate native policy catalog pin.
2. Extract only the exact immutable runtime artifact to a fresh staging
   directory, verifying artifact ID/run/head, outer SHA/size, exact manifest
   bytes and all row hashes. Independently stage the exact reviewed
   content-addressed policy catalog and manifests from its approved source.
3. Compile the version-transition **inert** TsugiReadLauncher.java from
   this lab and copy the fail-closed fetch-read-tools.ps1 tombstone (not the
   old runtime/launcher implementation). Run their refusal probes and pin
   compiled bytes. The two filenames are required by the already-installed
   v1.1.11 package parser; never execute them as a Reader engine.
4. Instead of the old `read-launcher`/Redo staging block, call
   `stage_native_reader_runtime.py --research-only ...` with the exact native
   runtime/policy pins and exact tombstone hashes, in a **fresh** current
   package stage. It stages one reader-mango runtime and separate
   reader-policies sibling, never user data, installed files, publisher jars
   or legacy read-tools/reader-redo/reader-redo-source. The lab helper is
   fail-closed research-only until the full release gate is approved.
5. Keep package_format=1 and launcher_protocol=1. Preserve existing immutable
   versioned staging, trial/commit/rollback, native installer migration, and
   old user data location; no cleanup of old installed reader state here.
   BUILD-INFO identity and native runtime/policy pins are verified in the final
   integrated candidate before release.

The old verifier test here uses a test-only package envelope with inert dummy
non-Reader PE placeholders, but actual exact Reader runtime/policy bytes and
actual public v1.1.11 Rust package/admission/staging/rollback paths. It is not
a runnable app package. A real integrated binary and actual normal installer
migration, repair/uninstall, fast-update window timing, authored factory/
two-profile containment and all standard release gates remain required.

**Distribution blockers:** exact mixed Android API30 stub corresponding-source/
redistribution evidence and vendor JCEF relocated third-party notice provenance
remain open; see the independent license-review branch. The current policy
fixture deliberately grants no real media origin. No publisher JAR or external
provider execution, no release publication.
