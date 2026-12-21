import { describe, expect, it } from 'vitest';
import { decoderAudioBadges, providerAudioBadges } from '../src/lib/music/audio-format';
import { originalAudioBadgeHue } from '../src/lib/music/audio-badge-color';

describe('Original audio badge colors', () => {
  it('distinguishes coexisting format and detail labels', () => {
    const rows = [
      decoderAudioBadges({ codec: 'pcm_s24le', sampleRate: 96000, bitrate: 4608000, channels: 2 }),
      decoderAudioBadges({ codec: 'flac', sampleRate: 88200, bitrate: 1440000, channels: 6 }),
      providerAudioBadges('Dolby TrueHD', 'Dolby Atmos 24-bit 96 kHz 2460 kbps'),
      providerAudioBadges('AAC', '256 kbps'),
    ];
    for (const row of rows) {
      expect(row.length).toBeGreaterThan(1);
      expect(new Set(row.map(originalAudioBadgeHue)).size).toBe(row.length);
    }
  });

  it('keeps color stable when metadata is filtered or its origin changes', () => {
    const bag = decoderAudioBadges({ codec: 'flac', sampleRate: 96000, channels: 2 });
    for (const badge of bag) expect(originalAudioBadgeHue(badge)).toBe(originalAudioBadgeHue({ ...badge, origin: 'provider' }));
    expect(originalAudioBadgeHue({ label:'48 kHz', kind:'detail', origin:'decoder' }))
      .toBe(originalAudioBadgeHue({ label:'96 kHz', kind:'detail', origin:'provider' }));
  });
});
