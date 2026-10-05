import type { Composition, Layer, LayerTransform } from '@ograf-editor/scene-model';
import type { CompiledGraphicDescriptor, CompiledLayer } from '@ograf-editor/ograf-types';
import { compileDescriptor } from '@ograf-editor/codegen';
import { expandRuntimeCollections } from '@ograf-editor/ograf-runtime';
import type { TestValue } from '../state/testDataStore';

/**
 * Design-time view of runtime collections. On air every item of a collection's array renders
 * (`expandRuntimeCollections`); the canvas shows the same rows so the author sees the real layout.
 * Item 0 is the editable prototype itself; items 1..n-1 are read-only "ghost" instances that
 * follow every prototype edit, the way each runtime item does.
 */

/** Same id scheme as the runtime's expanded instances, so one compiled timeline drives both. */
export function collectionInstanceId(
  collectionId: string,
  index: number,
  prototypeLayerId: string,
): string {
  return `${collectionId}::${index}::${prototypeLayerId}`;
}

export interface CollectionGhost {
  /** Instance id: the key the canvas registers this ghost's DOM node under. */
  id: string;
  collectionId: string;
  index: number;
  prototype: Layer;
  offset: { x: number; y: number };
}

/** How many items each collection renders for the preview data (test values, host data, defaults). */
export function collectionPreviewCounts(
  composition: Composition,
  values: Record<string, TestValue>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const collection of composition.runtimeCollections) {
    const field = composition.dataFields.find((candidate) => candidate.id === collection.fieldId);
    const value = Object.hasOwn(values, collection.fieldId)
      ? values[collection.fieldId]
      : field?.defaultValue;
    counts.set(
      collection.id,
      Array.isArray(value) ? Math.max(0, Math.min(value.length, collection.capacity)) : 0,
    );
  }
  return counts;
}

/**
 * The ghost instances to paint, keyed by the prototype layer they follow in paint order (the last
 * prototype layer of their collection), item-major like the runtime expansion.
 */
export function collectionGhostsByLayer(
  composition: Composition,
  values: Record<string, TestValue>,
): Map<string, CollectionGhost[]> {
  const counts = collectionPreviewCounts(composition, values);
  const result = new Map<string, CollectionGhost[]>();
  for (const collection of composition.runtimeCollections) {
    const prototypes = collection.prototypeLayerIds
      .map((id) => composition.layers.find((layer) => layer.id === id))
      .filter((layer): layer is Layer => layer !== undefined);
    if (prototypes.length === 0) continue;
    const anchor = composition.layers.reduce<string | null>(
      (last, layer) => (collection.prototypeLayerIds.includes(layer.id) ? layer.id : last),
      null,
    )!;
    const ghosts: CollectionGhost[] = [];
    for (let index = 1; index < (counts.get(collection.id) ?? 0); index++) {
      for (const prototype of prototypes) {
        ghosts.push({
          id: collectionInstanceId(collection.id, index, prototype.id),
          collectionId: collection.id,
          index,
          prototype,
          offset: {
            x: collection.offsetPerItem.x * index,
            y: collection.offsetPerItem.y * index,
          },
        });
      }
    }
    if (ghosts.length > 0) result.set(anchor, [...(result.get(anchor) ?? []), ...ghosts]);
  }
  return result;
}

export function offsetPose(pose: LayerTransform, offset: { x: number; y: number }): LayerTransform {
  return { ...pose, x: pose.x + offset.x, y: pose.y + offset.y };
}

/**
 * The compiled descriptor the canvas animates: guides included and runtime collections expanded
 * like the exported graphic, except that item 0 keeps the prototype layers' own ids (the editable
 * DOM nodes) and stays visible without data. Without this the prototype rows were left out of the
 * canvas timeline entirely, because export compiles them into `collections` instead of `layers`.
 */
export function compileCanvasDescriptor(composition: Composition): CompiledGraphicDescriptor {
  const expanded = expandRuntimeCollections(
    compileDescriptor(composition, { includeGuides: true }),
  );
  if (!expanded.collections?.length) return expanded;
  const prototypeIdByInstanceId = new Map<string, string>();
  for (const collection of expanded.collections) {
    for (const prototype of collection.prototypeLayers) {
      prototypeIdByInstanceId.set(
        collectionInstanceId(collection.id, 0, prototype.id),
        prototype.id,
      );
    }
  }
  const rename = (id: string) => prototypeIdByInstanceId.get(id) ?? id;
  return {
    ...expanded,
    layers: expanded.layers.map((layer): CompiledLayer => {
      if (layer.collectionItem?.index !== 0) return layer;
      const { collectionItem: _item, ...prototype } = layer;
      return {
        ...prototype,
        id: rename(layer.id),
        clipParentId: layer.clipParentId ? rename(layer.clipParentId) : null,
        mask: layer.mask
          ? { ...layer.mask, sourceLayerId: rename(layer.mask.sourceLayerId) }
          : null,
      };
    }),
  };
}
