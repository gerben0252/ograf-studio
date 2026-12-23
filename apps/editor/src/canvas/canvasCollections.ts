import type { Composition, Layer, LayerTransform } from '@ograf-editor/scene-model';
import type { CompiledGraphicDescriptor, CompiledLayer } from '@ograf-editor/ograf-types';
import { compileDescriptor } from '@ograf-editor/codegen';
import {
  expandRuntimeCollections,
  runtimeCollectionItemSelection,
} from '@ograf-editor/ograf-runtime';
import { resolvePreviewFieldValue, wholePreviewValue } from '../state/previewFieldValue';
import type { TestValue } from '../state/testDataStore';

/**
 * Design-time view of runtime collections. On air every slot that holds an item of the collection's
 * array renders (`expandRuntimeCollections`), sorted and paged; the canvas shows the same rows so
 * the author sees the real layout. Slot 0 is the editable prototype itself; the other slots are
 * read-only "ghost" rows that follow every prototype edit, the way each runtime item does.
 */

/** Same id scheme as the runtime's expanded instances, so one compiled timeline drives both. */
export function collectionInstanceId(
  collectionId: string,
  slot: number,
  prototypeLayerId: string,
): string {
  return `${collectionId}::${slot}::${prototypeLayerId}`;
}

/** One slot that shows an item for the preview data. */
export interface CollectionRow {
  collectionId: string;
  slot: number;
  /** Index of the shown item in the field's array: differs from the slot when sorted or paged. */
  itemIndex: number;
  /** The preview values as this row reads them: the collection's field holds only its item. */
  values: Record<string, TestValue>;
}

export interface CollectionGhost {
  /** Instance id: the key the canvas registers this ghost's DOM node under. */
  id: string;
  collectionId: string;
  slot: number;
  prototype: Layer;
  offset: { x: number; y: number };
  values: Record<string, TestValue>;
}

const rowsMemo = new WeakMap<
  Record<string, TestValue>,
  { composition: Composition; rows: CollectionRow[] }
>();

/** The rows on air for the preview data (test values, host data, defaults), per collection. */
export function collectionPreviewRows(
  composition: Composition,
  values: Record<string, TestValue>,
): CollectionRow[] {
  const memo = rowsMemo.get(values);
  if (memo?.composition === composition) return memo.rows;
  const rows: CollectionRow[] = [];
  for (const collection of composition.runtimeCollections) {
    const field = composition.dataFields.find((candidate) => candidate.id === collection.fieldId);
    if (!field) continue;
    const items = resolvePreviewFieldValue(field, values[field.id]);
    if (!Array.isArray(items)) continue;
    for (let slot = 0; slot < collection.capacity; slot++) {
      const collectionItem: NonNullable<CompiledLayer['collectionItem']> = {
        collectionId: collection.id,
        dataKey: field.key,
        slot,
        capacity: collection.capacity,
        itemKeyPath: collection.itemKeyPath ?? [],
        sortPath: collection.sortPath ?? [],
        sortDirection: collection.sortDirection ?? 'none',
        pageSize: collection.pageSize ?? 0,
        page: collection.page ?? 0,
        offsetPerItem: collection.offsetPerItem,
        prototypeLayerId: '',
      };
      const selection = runtimeCollectionItemSelection(
        { collectionItem },
        { [field.key]: items as unknown[] },
      );
      if (!selection) break;
      rows.push({
        collectionId: collection.id,
        slot,
        itemIndex: selection.index,
        values: {
          ...values,
          [field.id]: wholePreviewValue([items[selection.index]!] as TestValue),
        },
      });
    }
  }
  rowsMemo.set(values, { composition, rows });
  return rows;
}

/** Identifies the set of rendered rows; the canvas timeline is rebuilt only when it changes. */
export function collectionRowKey(rows: readonly CollectionRow[]): string {
  return rows.map((row) => rowKey(row.collectionId, row.slot)).join('\n');
}

const rowKey = (collectionId: string, slot: number) => `${collectionId}::${slot}`;

/**
 * Values the prototype reads when its slot shows another item than the first one (sorted or paged
 * collections), keyed by prototype layer id. Every other layer reads the preview values as is.
 */
export function collectionPrototypeValues(
  composition: Composition,
  rows: readonly CollectionRow[],
): Map<string, Record<string, TestValue>> {
  const result = new Map<string, Record<string, TestValue>>();
  for (const row of rows) {
    if (row.slot !== 0 || row.itemIndex === 0) continue;
    const collection = composition.runtimeCollections.find((item) => item.id === row.collectionId);
    for (const id of collection?.prototypeLayerIds ?? []) result.set(id, row.values);
  }
  return result;
}

/**
 * The ghost instances to paint, keyed by the prototype layer they follow in paint order (the last
 * prototype layer of their collection), item-major like the runtime expansion.
 */
export function collectionGhostsByLayer(
  composition: Composition,
  rows: readonly CollectionRow[],
): Map<string, CollectionGhost[]> {
  const result = new Map<string, CollectionGhost[]>();
  for (const collection of composition.runtimeCollections) {
    const prototypes = collection.prototypeLayerIds
      .map((id) => composition.layers.find((layer) => layer.id === id))
      .filter((layer): layer is Layer => layer !== undefined);
    const anchor = composition.layers.findLast((layer) =>
      collection.prototypeLayerIds.includes(layer.id),
    );
    if (!anchor) continue;
    const ghosts = rows
      .filter((row) => row.collectionId === collection.id && row.slot > 0)
      .flatMap((row) =>
        prototypes.map((prototype) => ({
          id: collectionInstanceId(collection.id, row.slot, prototype.id),
          collectionId: collection.id,
          slot: row.slot,
          prototype,
          offset: {
            x: collection.offsetPerItem.x * row.slot,
            y: collection.offsetPerItem.y * row.slot,
          },
          values: row.values,
        })),
      );
    if (ghosts.length > 0) result.set(anchor.id, [...(result.get(anchor.id) ?? []), ...ghosts]);
  }
  return result;
}

export function offsetPose(pose: LayerTransform, offset: { x: number; y: number }): LayerTransform {
  return { ...pose, x: pose.x + offset.x, y: pose.y + offset.y };
}

/**
 * The compiled descriptor the canvas animates: guides included and runtime collections expanded
 * like the exported graphic, except that slot 0 keeps the prototype layers' own ids (the editable
 * DOM nodes) and stays visible without data, and slots without an item are left out. Without this
 * the prototype rows were left out of the canvas timeline entirely, because export compiles them
 * into `collections` instead of `layers`.
 */
export function compileCanvasDescriptor(
  composition: Composition,
  /** `collectionRowKey` of the rows the preview data shows. */
  shownRows: string,
): CompiledGraphicDescriptor {
  const compiled = compileDescriptor(composition, { includeGuides: true });
  if (!compiled.collections?.length) return compiled;
  const shown = new Set(shownRows.split('\n'));
  const collections = new Map(compiled.collections.map((item) => [item.id, item]));
  return {
    ...compiled,
    layers: expandRuntimeCollections(compiled).layers.flatMap((layer): CompiledLayer[] => {
      const item = layer.collectionItem;
      if (!item) return [layer];
      const isShown = shown.has(rowKey(item.collectionId, item.slot));
      if (item.slot > 0) return isShown ? [layer] : [];
      const prototypes = collections.get(item.collectionId)!.prototypeLayers;
      const prototype = prototypes.find((candidate) => candidate.id === item.prototypeLayerId)!;
      // As on air, a row neither clips to nor flows in a parent outside its collection.
      const inRow = (id: string | null | undefined) =>
        id && prototypes.some((candidate) => candidate.id === id) ? id : null;
      return [
        {
          ...prototype,
          clipParentId: inRow(prototype.clipParentId),
          layoutParentId: inRow(prototype.layoutParentId),
          bindings: layer.bindings,
          ...(isShown ? { collectionItem: item } : {}),
        },
      ];
    }),
  };
}
