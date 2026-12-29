# TSUGI ↔ Komikku device sync (next-update, source-only)

## What is implemented

The existing Suwayomi 2.4.2373 Reader engine uses the real SyncYomi v2 merge protocol to exchange manga library metadata, chapter read/bookmark/page progress and history. Pair through Reader Settings → Device sync with a private device key and an HTTPS SyncYomi server. The library header gains Sync now when paired. Synchronization is explicit on both devices, never an unsolicited network transfer. The app closes any prior chapter session, rejects an active local review, serializes the Reader worker, refuses active downloads or library updates, and takes a private consistent checkpoint before the first network write of each sync. A failed operation restores the checkpoint (remote writes may already have committed; no automatic retry). A confirmed completion verifies the exact source, manga URL and chapter URL against the canonical server response using a new local snapshot. No title-only association, guessed page, tracker writes or media transfer.

The real key is encrypted with user-scope Windows DPAPI outside the existing checkpoint roots. An authenticated, disposable loopback gateway forwards only the v2 merge and reads its canonical response over the user-selected HTTPS base with no redirects or proxy. The Java runtime never holds the service key, sends no event logs to the relay, and is launched with sync disabled so a crash cannot revive a previous loopback route. Private notes, source/app settings and tracking payloads are refused; the operation must be restricted to a metadata-only library. No forced account migration, NAS, public listener on the PC, or bundled service. Pairing is for the current Windows Reader library, not the Movies/TV online profile.

## Acceptance

- Source base: public immutable v1.1.6; no packaging/publication.
- Local real pinned SyncYomi 1.9.1 + Suwayomi 2.4.2373 with the original synthetic fixture extension, through the actual new Rust gateway and exact local backup readback (legacy phone-compatible wire client, not physical Android). Phone-format page 8 → PC, PC page 10 → phone-format, stale ETag refusal, stale logical returned v1 snapshot does not rewind canonical PC state, phone page 11 while PC is stopped → restarted PC page 11. Independent second device key never sees the first library; admin route denied. Real service key not in JVM configuration. The actual engine's duration is a GraphQL string (PT0S), and timestamps are LongString.
- Browser: actual standalone Reader settings, pairing, empty/nonpaired state, manual sync, failure/retry, local library refresh, disconnect, no key in local storage, reported 2048 and compact 440 geometry. Native DPAPI and raw payload verification have targeted unit tests.
- Real Windows native pairing/recovery, stock Komikku on a physical Android device, and a private production HTTPS hosting trial remain distinct acceptance gates.

## Run the local wire fixture

Use checksum-verified official release archives and locally authored fixture extension (no protected manga or real identities). The earlier compatibility lab is in [the Komikku acceptance document](tsugi-komikku-sync-acceptance.md). Build the Java fixture from the existing Reader FixtureSource.java and DownloadFixtureSource.java plus sync-lab/SyncFixtureSource.java with the pinned JAR and JDK 21, adding sync-lab/AndroidManifest.xml. Then:

```sh
python packages/desktop/scripts/read-runtime/sync-lab/build_gateway.py /tmp/tsugi-sync-gateway
python packages/desktop/scripts/read-runtime/sync-lab/probe.py \
  --relay /path/to/syncyomi --runtime /path/to/Suwayomi-Server-v2.4.2373-linux-x64 \
  --fixture /path/to/original-fixture.jar \
  --gateway /tmp/tsugi-sync-gateway/target/debug/komikku-gateway-test
```

All test data and keys exist only in disposable loopback fixtures, and the test harness is never shipped.

## Hosting and phone behavior

Stock Komikku requires a reachable SyncYomi service. A hosted private service can operate while PC is off; users need no NAS or port forwarding. An existing trusted HTTPS service can be used today with this client, once verified on Windows. Do not send anyone to a shared public key, and do not imply a community-hosted service already exists. The admin must remain private, each library must have a separate device key, and the server needs TLS, persistent encrypted storage, size/rate limits, backups, key revocation and deletion/export policy before any community trial. Hosting and costs require maintainer approval. Stock Komikku does not necessarily upload a partial page on leaving the Reader; close the chapter and use Sync now on the outgoing device, then Sync now on the receiving device. Install the same extension/source on both. Local files, downloads, Web Sources, Books and Light Novels do not sync through this manga-specific workflow.

### Guided private setup

Reader Settings → Device sync now has an optional private-hosting walkthrough and links to the verified Railway Free plan terms and the pilot service's manual deployment instructions. A deployment template or centralized service is not assumed to be live. Compatible existing HTTPS SyncYomi v2 services remain the direct path. For a manually configured private pilot gateway, the app can compute and copy a SHA-256 fingerprint locally from an explicitly entered operator password or device key. The operator helper clears its input immediately, the device key remains in its masked pairing field until Connect, and only the digest is copied. The raw operator password is not sent to the native host, saved, or logged. Railway's Free service may sleep or stop after its included allowance; no paid upgrade or card is required or requested. Both devices still use manual sync handoff, matching sources and a private key, and no chapter images or downloads are uploaded.
