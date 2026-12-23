/**
 * Pure helpers for the host bridge's live preview data (`ograf-host:data`, `ograf-host:fields`).
 * Host data is a display-only override of the Data panel's test values: it never touches the
 * project document, so it cannot mark the project dirty, reach a save or export, or enter undo.
 */
import { compileDataExposure } from '@ograf-editor/codegen';
import { filterExposedData } from '@ograf-editor/ograf-runtime';
import {
  fieldExposedToOgraf,
  inspectDataFieldUsage,
  isFieldExposedToOgraf,
  type Composition,
  type FieldDefinition,
  type FieldValue,
  type Project,
} from '@ograf-editor/scene-model';

export type HostData = Record<string, FieldValue>;

/** One entry of `ograf-host:fields`. Nested object paths are dotted, array items use `[]`. */
export interface HostFieldDescriptor {
  /** Top-level field key, i.e. the key of the data payload this entry lives under. */
  key: string;
  /** Dotted path below the data root, present for nested entries only (`home.score`). */
  path?: string;
  type: FieldDefinition['type'];
  title: string;
  required: boolean;
  /** True when a layer binding, rule, modifier, function or runtime collection reads this path. */
  bound: boolean;
  default?: FieldValue;
}

export interface HostDataReport {
  /** Top-level keys of the message that the project has a field for and binds on a layer. */
  keys: string[];
  /** Top-level keys of the message that playout cannot set: no such field, or an internal one. */
  unknown: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates the `data` field of `ograf-host:data` and merges it into the active override the way
 * OGraf `updateAction` merges data: by top-level key, nested objects replace whole. `null` clears.
 */
export function mergeHostData(current: HostData | null, incoming: unknown): HostData | null {
  if (incoming === null) return null;
  if (!isRecord(incoming)) throw new Error('`data` must be an object or null.');
  const next: HostData = { ...(current ?? {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) delete next[key];
    else next[key] = value as FieldValue;
  }
  return next;
}

/** The composition whose schema the host drives: the project's main (exported) composition. */
export function hostComposition(project: Project): Composition | undefined {
  return (
    project.compositions.find((composition) => composition.id === project.mainCompositionId) ??
    project.compositions[0]
  );
}

/**
 * Host data re-keyed to the Data panel's test-value store (field id -> value), for every
 * composition, so switching the active composition keeps showing live values. An internal field
 * keeps its own value, as it does on air.
 */
export function hostValuesByFieldId(
  project: Project,
  data: HostData | null,
): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {};
  if (!data) return values;
  for (const composition of project.compositions) {
    const onAir = filterExposedData(data, compileDataExposure(composition.dataFields)) as HostData;
    for (const field of composition.dataFields)
      if (Object.hasOwn(onAir, field.key)) values[field.id] = onAir[field.key]!;
  }
  return values;
}

/** Binding read paths per field id; array-item bindings are item-relative and get a `[]` prefix. */
function boundPaths(composition: Composition): Map<string, string[][]> {
  const fieldsById = new Map(composition.dataFields.map((field) => [field.id, field]));
  const paths = new Map<string, string[][]>();
  const add = (fieldId: string, path: string[]) => {
    const list = paths.get(fieldId);
    if (list) list.push(path);
    else paths.set(fieldId, [path]);
  };
  for (const layer of composition.layers)
    for (const binding of layer.bindings) {
      const field = fieldsById.get(binding.fieldId);
      const sourcePath = binding.sourcePath ?? [];
      add(binding.fieldId, field?.type === 'array' ? ['[]', ...sourcePath] : sourcePath);
    }
  const usage = inspectDataFieldUsage({ compositions: [composition] } as Project);
  for (const { fieldId, references } of usage.fields)
    if (
      references.some(
        ({ kind, access }) => kind !== 'binding' && kind !== 'connection' && access !== 'write',
      )
    )
      add(fieldId, []);
  return paths;
}

function isPrefix(prefix: string[], path: string[]): boolean {
  return prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment);
}

function dottedPath(key: string, path: string[]): string {
  return [key, ...path].join('.').replace(/\.\[\]/g, '[]');
}

/**
 * The composition's data schema flattened for a host: one entry per top-level field and one per
 * nested object property / array item property. An entry is `bound` when a binding reads it, a
 * part of it, or the object it belongs to.
 */
export function buildHostFields(composition: Composition | undefined): HostFieldDescriptor[] {
  if (!composition) return [];
  const bindings = boundPaths(composition);
  const result: HostFieldDescriptor[] = [];
  for (const root of composition.dataFields.filter(fieldExposedToOgraf)) {
    const reads = bindings.get(root.id) ?? [];
    const visit = (node: FieldDefinition, path: string[], fallbackDefault: unknown) => {
      const defaultValue = (fallbackDefault !== undefined ? fallbackDefault : node.defaultValue) as
        FieldValue | undefined;
      result.push({
        key: root.key,
        ...(path.length ? { path: dottedPath(root.key, path) } : {}),
        type: node.type,
        title: node.label || node.key,
        required: node.required,
        bound: reads.some((read) => isPrefix(read, path) || isPrefix(path, read)),
        ...(defaultValue !== undefined ? { default: defaultValue } : {}),
      });
      if (node.type === 'object')
        for (const property of node.properties.filter(isFieldExposedToOgraf)) {
          const parentDefault = isRecord(defaultValue) ? defaultValue[property.key] : undefined;
          visit(property, [...path, property.key], parentDefault);
        }
      else if (node.type === 'array' && node.items?.type === 'object')
        for (const property of node.items.properties.filter(isFieldExposedToOgraf))
          visit(property, [...path, '[]', property.key], undefined);
    };
    visit(root, [], undefined);
  }
  return result;
}

/** Which keys of an incoming `data` message the project binds, and which playout cannot set. */
export function describeHostData(
  composition: Composition | undefined,
  incoming: HostData | null,
): HostDataReport {
  if (!incoming || !composition)
    return { keys: [], unknown: incoming ? Object.keys(incoming) : [] };
  const bindings = boundPaths(composition);
  const keys: string[] = [];
  const unknown: string[] = [];
  for (const key of Object.keys(incoming)) {
    const field = composition.dataFields.find((candidate) => candidate.key === key);
    if (!field || !fieldExposedToOgraf(field)) unknown.push(key);
    else if (bindings.has(field.id)) keys.push(key);
  }
  return { keys, unknown };
}
