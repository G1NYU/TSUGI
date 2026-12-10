import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { stretchPocketVoice } from '../src/app/read/reader-pocket-speed';

describe('Pocket voice rate', () => {
  const sine = Float32Array.from({ length: 24000 }, (_, i) => Math.sin(2 * Math.PI * 200 * i / 24000));
  it('passes the approved 1× audio through unchanged', () => {
    assert.equal(stretchPocketVoice(sine, 1), sine);
  });
  for (const rate of [.6, 1.2, 2]) it(`changes duration at ${rate}× without doubling the pitch`, () => {
    const pcm = stretchPocketVoice(sine, rate);
    assert.equal(pcm.length, Math.round(24000 / rate));
    let crossings = 0;
    for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] <= 0 && pcm[i] > 0) crossings++;
    const hz = crossings * 24000 / pcm.length;
    assert.ok(Math.abs(hz - 200) < 14, `expected ~200 Hz, got ${hz}`);
  });
});
