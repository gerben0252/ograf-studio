import { describe, expect, it, vi } from 'vitest';
import {
  computeKeyframeFrames,
  createFieldDefinition,
  createLayerKeyframe,
  createLayerOfKind,
  createProject,
  defaultTransformForRole,
} from '@ograf-editor/scene-model';
import { resolveEffectiveElement } from '../state/dataBinding';
import {
  collectionGhostsByLayer,
  collectionInstanceId,
  collectionPreviewCounts,
  compileCanvasDescriptor,
} from './canvasCollections';

// The runtime package entry defines custom elements (DOM-only); the expansion itself is pure.
vi.mock(
  '@ograf-editor/ograf-runtime',
  () => import('../../../../packages/ograf-runtime/src/runtimeCollections'),
);

function rosterComposition(defaultValue: unknown[] = [{ name: 'Ada' }, { name: 'Grace' }]) {
  const composition = createProject().compositions[0]!;
  const field = createFieldDefinition('array', {
    key: 'roster',
    defaultValue: defaultValue as never,
    constraints: { minItems: 0, maxItems: 3 },
    items: createFieldDefinition('object', {
      key: 'item',
      properties: [createFieldDefinition('text', { key: 'name' })],
      defaultValue: { name: '' },
    }),
  });
  const backdrop = createLayerOfKind('rectangle');
  const plate = createLayerOfKind('rectangle');
  const label = createLayerOfKind('text');
  const footer = createLayerOfKind('rectangle');
  plate.groupId = label.groupId = 'row';
  label.parentId = plate.id;
  plate.clipChildren = true;
  label.bindings = [{ fieldId: field.id, targetProperty: 'content', sourcePath: ['name'] }];
  for (const layer of [backdrop, plate, label, footer]) {
    layer.keyframes = composition.keyframes.map((keyframe, index) =>
      createLayerKeyframe(
        computeKeyframeFrames(composition)[index]!.frame,
        defaultTransformForRole(layer.element.type, keyframe.role),
      ),
    );
  }
  composition.layers = [backdrop, plate, label, footer];
  composition.dataFields = [field];
  composition.runtimeCollections = [
    {
      id: 'roster-rows',
      name: 'Roster',
      fieldId: field.id,
      prototypeLayerIds: [plate.id, label.id],
      offsetPerItem: { x: 0, y: 50 },
      capacity: 3,
      overflow: 'truncate',
    },
  ];
  return { composition, field, backdrop, plate, label, footer };
}

describe('canvas runtime collections', () => {
  it('counts rendered items from test values, host data, or defaults, truncated to capacity', () => {
    const { composition, field } = rosterComposition();
    expect(collectionPreviewCounts(composition, {}).get('roster-rows')).toBe(2);
    expect(
      collectionPreviewCounts(composition, {
        [field.id]: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }],
      }).get('roster-rows'),
    ).toBe(3);
    expect(collectionPreviewCounts(composition, { [field.id]: [] }).get('roster-rows')).toBe(0);
  });

  it('paints ghost rows item-major right after the last prototype layer', () => {
    const { composition, field, plate, label } = rosterComposition();
    const ghosts = collectionGhostsByLayer(composition, {
      [field.id]: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    });
    expect([...ghosts.keys()]).toEqual([label.id]);
    expect(ghosts.get(label.id)!.map((ghost) => [ghost.id, ghost.index, ghost.offset.y])).toEqual([
      [collectionInstanceId('roster-rows', 1, plate.id), 1, 50],
      [collectionInstanceId('roster-rows', 1, label.id), 1, 50],
      [collectionInstanceId('roster-rows', 2, plate.id), 2, 100],
      [collectionInstanceId('roster-rows', 2, label.id), 2, 100],
    ]);
    // One item (or none) is just the editable prototype.
    expect(collectionGhostsByLayer(composition, { [field.id]: [{ name: 'a' }] }).size).toBe(0);
    expect(collectionGhostsByLayer(composition, { [field.id]: [] }).size).toBe(0);
  });

  it('compiles the prototype as item 0 under its own ids, followed by offset instances', () => {
    const { composition, backdrop, plate, label, footer } = rosterComposition();
    const descriptor = compileCanvasDescriptor(composition);
    expect(descriptor.layers.map((layer) => layer.id)).toEqual([
      backdrop.id,
      plate.id,
      label.id,
      collectionInstanceId('roster-rows', 1, plate.id),
      collectionInstanceId('roster-rows', 1, label.id),
      collectionInstanceId('roster-rows', 2, plate.id),
      collectionInstanceId('roster-rows', 2, label.id),
      footer.id,
    ]);
    const prototypeLabel = descriptor.layers[2]!;
    expect(prototypeLabel.collectionItem).toBeUndefined();
    expect(prototypeLabel.clipParentId).toBe(plate.id);
    const secondLabel = descriptor.layers[4]!;
    expect(secondLabel.clipParentId).toBe(collectionInstanceId('roster-rows', 1, plate.id));
    expect(secondLabel.bindings[0]!.itemIndex).toBe(1);
    expect(secondLabel.keyframes[0]!.transform.y).toBe(
      prototypeLabel.keyframes[0]!.transform.y + 50,
    );
  });

  it('binds a ghost row to its own array item', () => {
    const { composition, field, label } = rosterComposition();
    const values = { [field.id]: [{ name: 'Ada' }, { name: 'Grace' }] };
    expect(resolveEffectiveElement(label, values, [], composition.dataFields)).toMatchObject({
      content: 'Ada',
    });
    expect(resolveEffectiveElement(label, values, [], composition.dataFields, [], 1)).toMatchObject(
      { content: 'Grace' },
    );
  });
});
