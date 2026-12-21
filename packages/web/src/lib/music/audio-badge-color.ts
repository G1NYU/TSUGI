/* eslint-disable lingui/no-unlocalized-strings -- Stable audio metadata labels. */
import type { AudioBadge } from './audio-format';

// Original pack only. Stable by label, so reordering or a source change does
// not recolor the same format. Technical detail values share their unit's hue.
const formatHue = new Map([
  ['AAC', '#72aff2'], ['Opus', '#b69bfa'], ['Vorbis', '#dda0d8'],
  ['MP3', '#f39da8'], ['FLAC', '#65d4a9'], ['ALAC', '#89cebb'],
  ['PCM', '#8ca5e3'], ['WAV', '#68bbde'], ['AIFF', '#e3b699'], ['DSD', '#d2a3ed'],
  ['Dolby Digital', '#ce90d9'], ['Dolby Digital Plus', '#d982af'],
  ['Dolby TrueHD', '#db9bed'], ['Dolby Atmos', '#ed88bb'], ['DTS', '#f6a074'],
  ['Hi-Res', '#efc975'], ['Lossless', '#c4b0f4'],
]);

export function originalAudioBadgeHue({ kind, label }: AudioBadge): string {
  if (kind === 'detail') {
    if (label.endsWith('-bit')) return '#8caeff';
    if (label.endsWith(' kHz')) return '#71d5ed';
    if (label.endsWith(' kbps')) return '#ee9c9b';
    if (label === 'Mono' || label === 'Stereo' || label.endsWith(' ch')) return '#c4d986';
  }
  return formatHue.get(label) ?? '#a7bed7';
}
