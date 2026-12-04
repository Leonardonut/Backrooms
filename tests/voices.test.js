import { describe, expect, it } from 'vitest';
import { Synth } from '../src/audio/Synth.js';

/** Just the scheduling half of the synth (no audio): random picks take the low end, or `pick`. */
function voices(pick = 0) {
  const s = Object.create(Synth.prototype);
  s.e = { now: 0, rnd: (a, b) => a + (b - a) * pick };
  return s;
}
const RADIO = { radio: true, urgent: false };
const MOUTH = { radio: false, urgent: false };
const URGENT = { radio: true, urgent: true };

describe('hazmat voices', () => {
  it('take turns on the radio, never talk over themselves, and urgent calls always get through', () => {
    const s = voices();
    const t = s._voiceSlot(1, RADIO, 0);
    expect(t).toBeGreaterThanOrEqual(0);
    s._voiceDone(1, RADIO, 1.5);
    // Someone else on the net waits for the first to finish.
    expect(s._voiceSlot(2, RADIO, 0.1)).toBeGreaterThan(1.5);
    // The same person doesn't start a second line mid-sentence.
    expect(s._voiceSlot(1, MOUTH, 0.1)).toBe(-1);
    // A long queue on the net: the chatter is dropped, the call for help breaks in.
    s._voiceDone(3, RADIO, 4);
    expect(s._voiceSlot(4, RADIO, 0.1)).toBe(-1);
    expect(s._voiceSlot(4, URGENT, 0.1)).toBeGreaterThanOrEqual(0.1);
    // Only a couple of conversations in the air at once.
    const q = voices();
    q._voiceDone(5, MOUTH, 3);
    q._voiceDone(6, MOUTH, 3);
    expect(q._voiceSlot(7, MOUTH, 0)).toBe(-1);
    expect(q._voiceSlot(7, MOUTH, 3.5)).toBeGreaterThan(3.5);
  });
});
