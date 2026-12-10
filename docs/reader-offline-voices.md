# Offline voices in TSUGI Reader

Open a text light novel or a reflowable EPUB, then **Reading settings → Audio → Download natural voices**. The download is optional. It uses 96,542,533 bytes (about 97 MB) for one shared Kokoro v1.0 model and eight voice presets:

- US English: Heart, Bella, Nicole, Michael, Fenrir, Puck.
- UK English: Emma, George.

Heart is the default when the pack is installed. Preview uses an English sample, not the current book. Playback and speed controls work locally once installed. Voice and speed can be set for all reading or just the current title. Reader never invokes system speech, and TSUGI does not change any Windows speech settings. Removing the pack frees the model storage; it leaves reading progress and voice preferences intact. Fixed-layout EPUBs and PDFs do not gain narration from this pack.

Read aloud normally prepares two audio clips ahead while speaking. When two short lines do not add up to six seconds of future audio, it can prepare more, capped at five clips ahead of the one playing. Short opening lines may prebuffer the next clip before narration begins, rather than pausing again after that line. Buffers play back to back when ready, and highlights follow the audio clock. Speed still controls cadence, not how long the model takes to render. Especially slow CPUs may still pause if offline generation cannot keep up.

## Verification

Run the Reader audio and [voice pack](../packages/web/tests/reader-kokoro-pack.test.ts) unit tests for preference migration, the size and voice allowlist, and rejection of an incomplete model. The [EPUB browser test](../packages/web/tests/books-reader-desk-browser.mjs) additionally accepts `TSUGI_TEST_KOKORO=1` when the test server publishes the verified model, tokenizer and eight voice files at `/__kokoro_fixture/`, with paths matching the [pack manifest](../packages/web/src/app/read/reader-kokoro-pack.ts). It then exercises a real download, checksum verification, in-app audio generation and removal while blocking external requests. The [Light Novel browser test](../packages/web/tests/novel-reading-workspace-browser.mjs) uses a local Worker fixture to check exact-chapter input, preview, scoped settings and cancellation. The model files do not belong in the repository or Windows installer.
