# Source-owned native Reader transition staging (private QA)
The exact runtime artifact from ad08f42d/run52797124786 contains no publisher
JAR and no legacy server/Redo runtime. Manifest fe65024d... is the exact native
compile pin. The historical shape test used d84d7b46... metadata-only policy. Final private
package staging uses expanded reviewed catalog 3988e3451464d430574943640a93e15915d86d97
SHA 912af59f705abe4f272599969e1ce99ab8e5eef2d536072c3a0bb9d445f0b2d3,
14 packages/15 source IDs; dynamic media origins still require explicit native consent.

For a **future** exact integrated app candidate, update the normal native stage
in the Windows package workflow, retaining all unrelated Music/Vault/media,
native PE, updater protocol and installer validation steps:

1. Compile the actual integrated app with
   `TSUGI_NATIVE_READER_RUNTIME_MANIFEST_SHA256` set to the exact approved
   runtime manifest digest, and the separately pinned reviewed native policy catalog.
2. Extract only the exact immutable runtime artifact to a fresh staging
   directory, verifying artifact ID/run/head, outer SHA/size, exact manifest
   bytes and all row hashes. Independently stage the exact reviewed
   content-addressed policy catalog and manifests from its approved source.
3. Compile the version-transition **inert** TsugiReadLauncher.java from
   this lab and copy the fail-closed fetch-read-tools.ps1 tombstone (not the
   old runtime/launcher implementation). Run their refusal probes and pin
   compiled bytes. The two filenames are required by the already-installed
   v1.1.11 package parser; never execute them as a Reader engine.
4. Generate the **separate package-owned** reader-licenses sibling with
   license-review/stage-package-notices.py on the exact runtime, using
   evidence commit a41ba23c62c2a919d87af98b60eef99102fc1736. Exact sibling
   manifest SHA f7458afc67bf2af4d391674edee4dc277a30a1d7afd3a2653f4beb1e728127b8
   (29 files, 862089 bytes). Its corrected SBOM explicitly supersedes only
   reader-mango/licenses/sbom.json as license declaration evidence; it does
   not alter the runtime/classpath/native pin. No executable files in it.
5. Instead of the old `read-launcher`/Redo staging block, call
   `stage_native_reader_runtime.py --research-only ...` with the exact native
   runtime/policy pins and exact tombstone hashes, in a **fresh** current
   package stage. It stages one reader-mango runtime plus separate
   reader-policies and reader-licenses siblings, never user data, installed files, publisher jars
   or legacy read-tools/reader-redo/reader-redo-source. The lab helper is
   fail-closed research-only until the full release gate is approved.
6. Keep package_format=1 and launcher_protocol=1. Preserve existing immutable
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

**Distribution review:** exact Android API30 and JCEF/Thrift source provenance
and notices are now documented and supplied by the independent license-review
branch, zero NOASSERTION in corrected SBOM. Full legal/compliance review still
required; no blanket clearance. Dynamic media origins require explicit native
consent; no real media grant is inferred from reviewed catalog presence. No publisher JAR or external
provider execution, no release publication.
