import { describe, expect, it } from 'vitest';
import { createComposition, createKeyframe, createTransition } from '@ograf-editor/scene-model';
import { parseHostOpenSeek, resolveHostOpenFrame } from './hostOpenSeek';

function lifecycle(roles: Array<'start' | 'step' | 'end'>, durations: number[]) {
  const keyframes = roles.map((role) => createKeyframe({ name: role, role }));
  const transitions = keyframes
    .slice(1)
    .map((keyframe, index) =>
      createTransition(keyframes[index]!.id, keyframe.id, { durationFrames: durations[index]! }),
    );
  return createComposition({ keyframes, transitions });
}

describe('host open seek', () => {
  it('parses the optional seek field', () => {
    expect(parseHostOpenSeek(undefined)).toBe('first-step');
    expect(parseHostOpenSeek('first-step')).toBe('first-step');
    expect(parseHostOpenSeek('start')).toBe('start');
    expect(parseHostOpenSeek(40)).toBe(40);
    expect(() => parseHostOpenSeek('middle')).toThrow(/seek/);
    expect(() => parseHostOpenSeek(Number.NaN)).toThrow(/seek/);
  });

  it('lands on the first Step marker by default', () => {
    const composition = lifecycle(['start', 'step', 'step', 'end'], [18, 30, 12]);
    expect(resolveHostOpenFrame(composition, 'first-step')).toBe(18);
  });

  it('stays on frame 0 without a Step or when asked for the start', () => {
    expect(resolveHostOpenFrame(lifecycle(['start', 'end'], [20]), 'first-step')).toBe(0);
    expect(resolveHostOpenFrame(lifecycle(['start', 'step', 'end'], [18, 12]), 'start')).toBe(0);
  });

  it('clamps an explicit frame to the composition', () => {
    const composition = lifecycle(['start', 'step', 'end'], [18, 12]);
    expect(resolveHostOpenFrame(composition, 25)).toBe(25);
    expect(resolveHostOpenFrame(composition, 500)).toBe(30);
    expect(resolveHostOpenFrame(composition, -5)).toBe(0);
  });
});
