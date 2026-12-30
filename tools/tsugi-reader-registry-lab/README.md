# Native reviewed extension registry lab

Private, standalone Windows/Linux proof. It consumes the exact snake_case catalogue
projection from the existing test-only native parser; that parser's official PB/JSON
parity and both blobs are unchanged. Registry trust is a separate explicit action.
The current test only admits the authored namespace and ephemeral signer alias.

- Reviewed repo + signing key + explicit JAR URL + version + exact source IDs + digest.
- Actual JDK JarFile signature verification consumes every payload, caps expanded
  data, rejects paths/duplicates/nested executables, unsigned or wrong-signer data.
  Hardened XML parser verifies the exact Android manifest and entrypoint.
- Fixed verifier classpath, generated content-addressed JAR path, actual held Windows
  read handle denies write/delete; fixture loading uses only the one verified JAR,
  no source profile scan or fallback. Actual class CodeSource and i64 inventory.
- Native SQLite transaction rejects downgrade, same-version replacement, source
  disappearance or global source ownership conflict. Retains earlier bytes and
  preserves active version on failed admission/commit; restart proves state.
- All JARs are owned inert test fixtures generated in the same disposable CI job.
  No publisher, remote extension download, source network access, user state,
  renderer route, or production feature is enabled.

This is not a production sandbox or installer. The eventual native owner must use
the independently tested private ACL/ancestor pins, verified trusted JDK/classpath,
bounded subprocess lifecycle and restricted host controller; Linux test filesystem
is cooperative. Production signer aliases/manifest schema and exact host factory
inventory need independent review; never execute arbitrary JARs in this verifier.
No automatic trust from index metadata and no legacy APK conversion. No cleanup
of old immutable bytes in this pilot. Source loss/rotation needs explicit migration.
