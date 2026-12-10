# Offline voices in TSUGI Reader

Open a text light novel or a reflowable EPUB, then **Reading settings → Audio → Download natural voices**. The download is optional. It uses 96,542,533 bytes (about 97 MB) for one shared Kokoro v1.0 model and eight voice presets:

- US English: Heart, Bella, Nicole, Michael, Fenrir, Puck.
- UK English: Emma, George.

Heart is the default when the pack is installed. Preview uses an English sample, not the current book. Playback and speed controls work locally once installed. Voice and speed can be set for all reading or just the current title. Reader never invokes system speech, and TSUGI does not change any Windows speech settings. Removing the pack frees the model storage; it leaves reading progress and voice preferences intact. Fixed-layout EPUBs and PDFs do not gain narration from this pack.

Kokoro **Prepare first** renders the rest of the selected chapter or EPUB section before playing. Reader shows preparation progress and lets you cancel. It plays one buffer at the chosen cadence. Normal voice pauses remain; the joins between generated clips use fixed short pauses. Audio is held on the device in memory and can be reused for the exact passage, voice and rate while that chapter is open. One preparation is limited to 25 minutes of generated audio. On a longer section, start farther into it. This does not pre-render later chapters or prevent interruptions from the audio device, system sleep or closing Reader.

## Engine choices in Reader → Reading settings → Audio

- **Pocket** reads while preparing upcoming paragraphs. The Windows pack is optional, about 77 MB to download (91 MB unpacked), and has two offline US English voices, Eve and Michael. The pinned Windows executable requires an x86-64-v3 CPU with OS-enabled AVX. On older or unsupported machines Reader explains why the option is unavailable and leaves Kokoro available. It does not choose a different voice if the chosen one becomes unavailable.
- **Kokoro** prepares the selected chapter or section before playing it. The initial wait varies; once audio plays, it does not wait on synthesis. Pocket instead briefly fills a playback buffer and keeps generating ahead. A machine that cannot keep up receives an explicit message, not a long silent catch-up or a silent voice replacement.
- Downloading the packs is the only step that needs the network. The Pocket runner receives text through a private pipe, returns mono PCM through another pipe, and uses the two listed voices only. It doesn't start an HTTP server or write book passages or generated audio to disk.
- **Credits:** [Kyutai Pocket TTS runtime v4.0.1](https://github.com/kyutai-labs/pocket-tts/releases/tag/v4.0.1), MIT (the runtime's LICENSE is saved with the pack). [Kyutai Pocket TTS no-cloning English 6.9M weights](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Kyutai voice embeddings from the VCTK corpus](https://huggingface.co/kyutai/tts-voices#vctk): Eve (speaker p361), Michael (speaker p360), CC BY 4.0. TSUGI adapts the configuration to use local files; the executable, weights, tokenizer, and embeddings are pinned to verified upstream bytes.
