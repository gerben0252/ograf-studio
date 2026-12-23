import { create } from 'zustand';

import {
  applyVisualRuleEventActions,
  coerceVisualRuleSetDataValue,
  collectVisualRuleStates,
  visualRuleSetDataValue,
  firedVisualRuleDataRules,
  releaseVisualRuleOverrides,
  type FieldDefinition,
  type FieldValue,
  type Layer,
  type LayerVisualRule,
  type VisualRuleEffect,
} from '@ograf-editor/scene-model';
import { editorVisualRuleEngine } from './dataBinding';
import { clearPreviewPath, wholePreviewValue } from './previewFieldValue';

export type TestValue = FieldValue;

/** Event-rule output on the Studio canvas: change rules, and rules simulated from the Rules panel. */
export type VisualRuleStateOverride = VisualRuleEffect;

function toMap(record: Record<string, VisualRuleEffect>): Map<string, VisualRuleEffect> {
  return new Map(Object.entries(record));
}

function visibleOf(
  layers: readonly Layer[],
  fields: readonly FieldDefinition[],
  values: Record<string, TestValue>,
  overrides: ReadonlyMap<string, VisualRuleEffect>,
): (layerId: string) => boolean {
  const states = collectVisualRuleStates(editorVisualRuleEngine(layers, fields), values);
  return (layerId) =>
    overrides.get(layerId)?.visibility ??
    states.get(layerId)?.visibility ??
    layers.find((layer) => layer.id === layerId)?.isVisible ??
    true;
}

export function updateVisualRuleStateOverrides(
  current: Record<string, VisualRuleStateOverride>,
  layers: Layer[],
  fields: FieldDefinition[],
  previousValues: Record<string, TestValue>,
  nextValues: Record<string, TestValue>,
): Record<string, VisualRuleStateOverride> {
  if (!layers.some((layer) => layer.visualRules?.length)) return current;
  const engine = editorVisualRuleEngine(layers, fields);
  // Delays belong to playback; the canvas shows where a change rule lands.
  let overrides = releaseVisualRuleOverrides(
    engine,
    toMap(current),
    { data: previousValues },
    { data: nextValues },
  );
  for (const fired of firedVisualRuleDataRules(engine, nextValues, previousValues)) {
    if (fired.entered) continue;
    overrides = applyVisualRuleEventActions(
      engine,
      overrides,
      fired.rule.actions,
      fired.hostLayerId,
      visibleOf(layers, fields, nextValues, overrides),
      fired.rule,
    );
  }
  const changed =
    overrides.size !== Object.keys(current).length ||
    [...overrides].some(([layerId, effect]) => current[layerId] !== effect);
  return changed ? Object.fromEntries(overrides) : current;
}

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
  visualRuleStateOverrides: Record<string, VisualRuleStateOverride>;
  overflowLayerIds: string[];
  setOverflowLayerIds: (ids: string[]) => void;
  setValue: (
    fieldId: string,
    value: TestValue,
    layers?: Layer[],
    fields?: FieldDefinition[],
  ) => void;
  setValues: (
    values: Record<string, TestValue>,
    layers?: Layer[],
    fields?: FieldDefinition[],
  ) => void;
  replaceValues: (
    values: Record<string, TestValue>,
    layers?: Layer[],
    fields?: FieldDefinition[],
  ) => void;
  /** Remove only designer-edited preview leaves, so their current authored defaults can show. */
  clearOverrides: (resets: { fieldId: string; sourcePath: string[] }[]) => void;
  /** Runs one rule's show/hide/property actions on the canvas as if its trigger fired. */
  simulateVisualRule: (
    hostLayerId: string,
    rule: LayerVisualRule,
    layers: Layer[],
    fields: FieldDefinition[],
  ) => void;
  /** Clears simulated and change-rule results, keeping test values. */
  resetVisualRuleSimulation: () => void;
  /** Clears the Data panel's test values; live host values stay until the host clears them. */
  resetAll: () => void;
  setHostValues: (
    values: Record<string, TestValue> | null,
    layers?: Layer[],
    fields?: FieldDefinition[],
  ) => void;
}

const merge = (
  userValues: Record<string, TestValue>,
  hostValues: Record<string, TestValue> | null,
): Record<string, TestValue> => (hostValues ? { ...userValues, ...hostValues } : userValues);

/** Every change of the test values: the merged preview values and the rules they trigger. */
function withUserValues(
  state: TestDataState,
  userValues: Record<string, TestValue>,
  layers: Layer[],
  fields: FieldDefinition[],
): Pick<TestDataState, 'userValues' | 'values' | 'visualRuleStateOverrides'> {
  const values = merge(userValues, state.hostValues);
  return {
    userValues,
    values,
    visualRuleStateOverrides: updateVisualRuleStateOverrides(
      state.visualRuleStateOverrides,
      layers,
      fields,
      state.values,
      values,
    ),
  };
}

export const useTestDataStore = create<TestDataState>((set) => ({
  values: {},
  userValues: {},
  hostValues: null,
  visualRuleStateOverrides: {},
  overflowLayerIds: [],
  setOverflowLayerIds: (overflowLayerIds) => set({ overflowLayerIds }),
  setValue: (fieldId, value, layers = [], fields = []) =>
    set((state) =>
      withUserValues(state, { ...state.userValues, [fieldId]: value }, layers, fields),
    ),
  setValues: (patch, layers = [], fields = []) =>
    set((state) => withUserValues(state, { ...state.userValues, ...patch }, layers, fields)),
  replaceValues: (values, layers = [], fields = []) =>
    set((state) => withUserValues(state, { ...values }, layers, fields)),
  clearOverrides: (resets) =>
    set((state) => {
      let userValues = state.userValues;
      for (const { fieldId, sourcePath } of resets) {
        if (!Object.hasOwn(userValues, fieldId)) continue;
        const previous = userValues[fieldId];
        const next = clearPreviewPath(previous, sourcePath);
        if (next === previous) continue;
        if (userValues === state.userValues) userValues = { ...userValues };
        if (next === undefined) delete userValues[fieldId];
        else userValues[fieldId] = next;
      }
      return userValues === state.userValues
        ? state
        : { userValues, values: merge(userValues, state.hostValues) };
    }),
  simulateVisualRule: (hostLayerId, rule, layers, fields) =>
    set((state) => {
      const engine = editorVisualRuleEngine(layers, fields);
      const current = toMap(state.visualRuleStateOverrides);
      const overrides = Object.fromEntries(
        applyVisualRuleEventActions(
          engine,
          current,
          rule.actions,
          hostLayerId,
          visibleOf(layers, fields, state.values, current),
          rule,
        ),
      );
      // Data changes land in the test values, so bindings and data rules answer them.
      const patch: Record<string, TestValue> = {};
      for (const action of rule.actions) {
        if (action.type !== 'set-data') continue;
        const field = fields.find((candidate) => candidate.id === action.fieldId);
        if (!field) continue;
        const before = Object.hasOwn(patch, field.id)
          ? patch[field.id]
          : (state.values[field.id] ?? field.defaultValue);
        const next = visualRuleSetDataValue(action, before);
        patch[field.id] = (
          action.mode === 'set' ? coerceVisualRuleSetDataValue(field.type, next) : next
        ) as TestValue;
      }
      if (!Object.keys(patch).length) return { visualRuleStateOverrides: overrides };
      return withUserValues(
        { ...state, visualRuleStateOverrides: overrides },
        { ...state.userValues, ...patch },
        layers,
        fields,
      );
    }),
  resetVisualRuleSimulation: () => set({ visualRuleStateOverrides: {} }),
  resetAll: () =>
    set((state) => ({
      userValues: {},
      values: merge({}, state.hostValues),
      visualRuleStateOverrides: {},
      overflowLayerIds: [],
    })),
  setHostValues: (hostValues, layers = [], fields = []) =>
    set((state) => {
      // The host's values are the on-air data: what they leave out does not show a default.
      for (const value of Object.values(hostValues ?? {})) wholePreviewValue(value);
      // As with load() on air, the first values are no change for rules to fire on. Nor is clearing.
      if (!hostValues || !state.hostValues)
        return {
          hostValues,
          values: merge(state.userValues, hostValues),
          visualRuleStateOverrides: {},
        };
      return {
        hostValues,
        ...withUserValues({ ...state, hostValues }, state.userValues, layers, fields),
      };
    }),
}));
