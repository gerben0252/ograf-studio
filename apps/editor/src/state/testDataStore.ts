import { create } from 'zustand';

import type { FieldValue } from '@ograf-editor/scene-model';

export type TestValue = FieldValue;

interface TestDataState {
  /**
   * fieldId -> live preview value the canvas renders with: the Data panel's test values with the
   * host's live data (host bridge `ograf-host:data`) layered on top. Design-time only — never
   * persisted, never undo-able.
   */
  values: Record<string, TestValue>;
  /** Test values typed into the Data panel. */
  userValues: Record<string, TestValue>;
  /** Live values from the embedding host, or null when the host sends none. */
  hostValues: Record<string, TestValue> | null;
  setValue: (fieldId: string, value: TestValue) => void;
  /** Clears the Data panel's test values; live host values stay until the host clears them. */
  resetAll: () => void;
  setHostValues: (values: Record<string, TestValue> | null) => void;
}

const merge = (
  userValues: Record<string, TestValue>,
  hostValues: Record<string, TestValue> | null,
): Record<string, TestValue> => (hostValues ? { ...userValues, ...hostValues } : userValues);

export const useTestDataStore = create<TestDataState>((set) => ({
  values: {},
  userValues: {},
  hostValues: null,
  setValue: (fieldId, value) =>
    set((state) => {
      const userValues = { ...state.userValues, [fieldId]: value };
      return { userValues, values: merge(userValues, state.hostValues) };
    }),
  resetAll: () => set((state) => ({ userValues: {}, values: merge({}, state.hostValues) })),
  setHostValues: (hostValues) =>
    set((state) => ({ hostValues, values: merge(state.userValues, hostValues) })),
}));
