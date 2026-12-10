# Offline voices in TSUGI Reader

Open a text light novel or a reflowable EPUB, then **Reading settings → Audio → Download natural voices**. The download is optional. It uses 96,542,533 bytes (about 97 MB) for one shared Kokoro v1.0 model and eight voice presets:

- US English: Heart, Bella, Nicole, Michael, Fenrir, Puck.
- UK English: Emma, George.

Heart is the default when the pack is installed. Preview uses an English sample, not the current book. Playback and speed controls work locally once installed. Voice and speed can be set for all reading or just the current title. Reader never invokes system speech, and TSUGI does not change any Windows speech settings. Removing the pack frees the model storage; it leaves reading progress and voice preferences intact. Fixed-layout EPUBs and PDFs do not gain narration from this pack.

Under **Audio → Playback**, choose how read-aloud starts:

- **Prepare first** renders the rest of the selected chapter or EPUB section before playing. The reader shows preparation progress and lets you cancel. It then plays one audio buffer at the chosen cadence, so synthesis cannot interrupt it. Normal pauses inside the voice's speech remain; joins between generated clips use short, fixed pauses instead of variable dead air. Audio is held on the device in memory and can be reused for the exact same passage, voice and rate while that chapter is open. The first wait depends on the computer and the amount of text. One preparation is limited to 25 minutes of generated audio; a longer section prompts you to start farther into it or choose Start right away. This does not pre-render later chapters or prevent interruptions from the audio device, system sleep or closing Reader.
- **Start right away** keeps the responsive streaming option. It normally prepares two clips ahead and can prepare more when those clips are short, with a five-clip lookahead cap. Especially slow CPUs may still pause if generation falls behind.

Both modes use the same local Kokoro pack and preserve the selected voice and speed. Neither sends your text or audio off-device.

## Verification

Run the Reader audio and [voice pack](../packages/web/tests/reader-kokoro-pack.test.ts) unit tests for preference migration, the size and voice allowlist, and rejection of an incomplete model. The [EPUB browser test](../packages/web/tests/books-reader-desk-browser.mjs) additionally accepts `TSUGI_TEST_KOKORO=1` when the test server publishes the verified model, tokenizer and eight voice files at `/__kokoro_fixture/`, with paths matching the [pack manifest](../packages/web/src/app/read/reader-kokoro-pack.ts). It then exercises a real download, checksum verification, in-app audio generation and removal while blocking external requests. The [Light Novel browser test](../packages/web/tests/novel-reading-workspace-browser.mjs) uses a local Worker fixture to check exact-chapter input, preview, scoped settings and cancellation. The model files do not belong in the repository or Windows installer.
