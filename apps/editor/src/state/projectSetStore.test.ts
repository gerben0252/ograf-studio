import { afterEach, expect, it, vi } from 'vitest';
import { createProject } from '@ograf-editor/scene-model';
import { createProjectSet } from './projectSet';

const host = vi.hoisted(() => ({ mode: false }));
vi.mock('../host/hostBridgeConfig', () => ({ isHostMode: () => host.mode }));

import { useProjectSetStore } from './projectSetStore';

afterEach(() => {
  host.mode = false;
  useProjectSetStore.getState().clearProjectSet();
});

it('refuses a template set when a host page keeps the document', () => {
  const set = createProjectSet('Set', createProject());
  host.mode = true;
  expect(() => useProjectSetStore.getState().setProjectSet(set)).toThrow(/one template at a time/);
  expect(useProjectSetStore.getState().projectSet).toBeNull();
  expect(() => useProjectSetStore.getState().setProjectSet(null)).not.toThrow();
  host.mode = false;
  useProjectSetStore.getState().setProjectSet(set);
  expect(useProjectSetStore.getState().projectSet).toBe(set);
});
