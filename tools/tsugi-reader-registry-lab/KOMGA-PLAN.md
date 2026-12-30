# Official Komga isolated admission and future authored-fixture proof

**This commit is passive only.** It fetches public immutable index metadata and the
exact official JAR as data, and verifies all 204 signed payload entries (191
classes), the signer certificate, package/version/ABI/generated entrypoint and
exact artifact digest. Native review pins the independently known fingerprint;
actual Java class-load log must contain no publisher class or JAR. The registry
remains inactive. No extension class is loaded or instantiated, no real source
request, no real user profile.

## Exact artifact and identities

- Keiyoushi repo index immutable ref 465892bb658c5a71df7fdef21832d8439ecf9e12,
  PB prior native parity SHA-256 0dd3d7e33f881ec119d20d2be3f3cf0c826fc87ca97e606dea4196b7d96c6f2e,
  JSON SHA-256 12798723a7c1d1e209affc7a5666c823fd33d08b8ededc9099821e2946d6fa7c.
- Release 19bb42f-0 asset957616765, tachiyomi-all.komga-v1.6.78.jar, 303832 bytes,
  SHA-256 d5818dc3b545d5758cd520922e70d4a170930951a54370c7babe60293cf70ff8.
- Explicit approved leaf cert SHA-256 9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2,
  exact signature alias CERT; package eu.kanade.tachiyomi.extension.all.komga,
  versionCode106078/versionName1.6.78/library1.6/class keiyoushi.source.Generated.
- Exact expected signed decimal source IDs 4508733312114627536,
  8074481155021144106, 5132811728275817394. This list is **metadata** until
  independent contained actual factory proof; no activation yet.

## Next execution gate (not implemented or approved by this commit)

1. Use the reviewed hardened ordinary AppContainer pre-resume controller on a
   fresh disposable **standard non-admin profile** in Windows CI, no actual
   user files/settings/secrets, no inherited environment/extra handles, zero
   capabilities, one owned Job, exact token SID/session/low IL, explicit image
   mitigations, actual no network/loopback listener control, exact EOF/reap.
   Ordinary is defense-in-depth, not LPAC. Never widen ACL/global rules.
2. Native stage only the separately accepted exact JRE, host/terminal agent,
   runtime and bcprov, plus the single passive-admitted official JAR at one
   generated content-addressed pathname. Verify full manifest inventory/each
   digest, ordinary canonical final path/file identity/single link, exact ACL,
   held read/deny-write-delete file handles and delete-pinned ancestry. Child
   receives no writable extension path or arbitrary classpath. No scanning
   profile/temp for classes/JARs/extensions. Reject mismatches before resume.
3. Build a separate exact Komga fixture startup mode, not a generic install
   route and not the current synthetic host install (which copies JAR to
   writable extDir). Fixed native arguments and exact package/version/class/
   signer/digest/manifest admission; use reviewed PackageTools on the
   **original immutable stage JAR**, not a writable copy. Check actual
   classloader origin, one approved exact JAR and no ambient parent extension
   lookup, exact factory source ID/name/language inventory/nonduplicate set,
   no registry scan/load or writable fallback. Fail closed before operation;
   native commit only after separately verified actual factory inventory.
4. Only virtual authored origin e.g. https://fixture.invalid, never an actual
   Komga deployment or remote site. Seed disposable preference Address and
   synthetic throwaway X-API-Key only for source 4508733312114627536. The
   reviewed terminal callback adapter must send bounded exact operation/
   source/sequence/method/URL/header/body to a **fixture-only** native in-memory
   dispatcher (no network connector whatsoever). Accept exact synthetic token
   in that fixture route only, never broaden production broker credential policy.
   No loopback exemptions, TLS bypass, actual credentials or access challenges.
5. Reuse original authored Komga fixture data from actual hermetic Linux ABI
   proof c43245c (run52750670541): POST /api/v1/series/list pages0/1 + search;
   GET /api/v1/series/s1, /books, /api/v1/books/s1-A or B/pages and exact
   pages/1, pages/2 bytes; optional exact synthetic libraries/collections/
   genre/tag/publisher/author endpoints. No external URL, image/chapter
   content or media beyond the authored original two PNG pages. Validate
   returned raw absolute virtual-origin locators (no title fallback), both
   duplicate chapter numbers with distinct raw URLs/scanlator, exact ordered
   two page manifest/blob/MIME/decode and actual progress/rollback if wired.
6. Negative tests: wrong signer/version/manifest/extra payload, mutated digest,
   extra stage class/JAR, unknown source/route, stale/wrong nested operation
   and sequence, unauthorized header/body, any attempted network connection,
   blocked pipe cancellation, child EOF and Job0. No success until all witnesses
   observed. Root reviews exact full harness before any real publisher class is
   loaded; no production release or actual user config.
