import { computeKeyframeFrames, getTotalFrames, type Composition } from '@ograf-editor/scene-model';

/** Where the playhead lands after a host `open`: `first-step` (default), `start`, or a frame. */
export type HostOpenSeek = 'first-step' | 'start' | number;

/** Validates the optional `seek` field of `ograf-host:open`; throws on anything else. */
export function parseHostOpenSeek(value: unknown): HostOpenSeek {
  if (value === undefined || value === null || value === 'first-step') return 'first-step';
  if (value === 'start') return 'start';
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new Error('`seek` must be "first-step", "start" or a frame number.');
}

/**
 * Frame to show after opening. `first-step` targets the first Step marker (the "on air" frame,
 * where animate-in graphics are visible) and stays on frame 0 when the composition has no Step,
 * because its only other marker is End, where graphics have already animated out.
 */
export function resolveHostOpenFrame(composition: Composition, seek: HostOpenSeek): number {
  if (seek === 'start') return 0;
  if (typeof seek === 'number') return Math.max(0, Math.min(getTotalFrames(composition), seek));
  const step = composition.keyframes.find((keyframe) => keyframe.role === 'step');
  if (!step) return 0;
  return (
    computeKeyframeFrames(composition).find((entry) => entry.keyframeId === step.id)?.frame ?? 0
  );
}
