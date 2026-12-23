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
  collectionPreviewRows,
  collectionPrototypeValues,
  collectionRowKey,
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
  const slots = (rows: ReturnType<typeof collectionPreviewRows>) =>
    rows.map((row) => [row.slot, row.itemIndex]);

  it('shows the items of test values, host data or defaults, truncated to capacity', () => {
    const { composition, field } = rosterComposition();
    expect(slots(collectionPreviewRows(composition, {}))).toEqual([
      [0, 0],
      [1, 1],
    ]);
    const full = { [field.id]: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }] };
    expect(slots(collectionPreviewRows(composition, full))).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
    expect(collectionPreviewRows(composition, { [field.id]: [] })).toEqual([]);
  });

  it('shows sorted and paged items in the slots they take on air', () => {
    const { composition, field, plate, label, footer } = rosterComposition();
    const values = { [field.id]: [{ name: 'c' }, { name: 'a' }, { name: 'd' }, { name: 'b' }] };
    Object.assign(composition.runtimeCollections[0]!, {
      sortPath: ['name'],
      sortDirection: 'ascending',
      pageSize: 2,
    });
    const rows = collectionPreviewRows(composition, values);
    expect(slots(rows)).toEqual([
      [0, 1],
      [1, 3],
    ]);
    // The prototype shows the item of slot 0; layers outside the collection keep the whole list.
    const prototypeValues = collectionPrototypeValues(composition, rows);
    expect([...prototypeValues.keys()]).toEqual([plate.id, label.id]);
    expect(prototypeValues.has(footer.id)).toBe(false);
    expect(
      resolveEffectiveElement(label, prototypeValues.get(label.id)!, [], composition.dataFields),
    ).toMatchObject({ content: 'a' });
  });

  it('paints ghost rows item-major right after the last prototype layer', () => {
    const { composition, field, plate, label } = rosterComposition();
    const ghostsOf = (items: Array<{ name: string }>) =>
      collectionGhostsByLayer(
        composition,
        collectionPreviewRows(composition, { [field.id]: items }),
      );
    const ghosts = ghostsOf([{ name: 'a' }, { name: 'b' }, { name: 'c' }]);
    expect([...ghosts.keys()]).toEqual([label.id]);
    expect(ghosts.get(label.id)!.map((ghost) => [ghost.id, ghost.slot, ghost.offset.y])).toEqual([
      [collectionInstanceId('roster-rows', 1, plate.id), 1, 50],
      [collectionInstanceId('roster-rows', 1, label.id), 1, 50],
      [collectionInstanceId('roster-rows', 2, plate.id), 2, 100],
      [collectionInstanceId('roster-rows', 2, label.id), 2, 100],
    ]);
    // One item (or none) is just the editable prototype.
    expect(ghostsOf([{ name: 'a' }]).size).toBe(0);
    expect(ghostsOf([]).size).toBe(0);
  });

  it('compiles the prototype as slot 0 under its own ids, followed by offset instances', () => {
    const { composition, field, backdrop, plate, label, footer } = rosterComposition();
    const compiled = (items: Array<{ name: string }>) =>
      compileCanvasDescriptor(
        composition,
        collectionRowKey(collectionPreviewRows(composition, { [field.id]: items })),
      );
    const descriptor = compiled([{ name: 'a' }, { name: 'b' }, { name: 'c' }]);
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
    expect(prototypeLabel.collectionItem).toMatchObject({ slot: 0, prototypeLayerId: label.id });
    expect(prototypeLabel.clipParentId).toBe(plate.id);
    const secondLabel = descriptor.layers[4]!;
    expect(secondLabel.clipParentId).toBe(collectionInstanceId('roster-rows', 1, plate.id));
    expect(secondLabel.collectionItem).toMatchObject({ slot: 1 });
    expect(secondLabel.keyframes[0]!.transform.y).toBe(
      prototypeLabel.keyframes[0]!.transform.y + 50,
    );
    // Without items the author still has the prototype to work on, but no other row.
    const empty = compiled([]);
    expect(empty.layers.map((layer) => layer.id)).toEqual([
      backdrop.id,
      plate.id,
      label.id,
      footer.id,
    ]);
    expect(empty.layers[2]!.collectionItem).toBeUndefined();
  });

  it('binds a ghost row to its own array item', () => {
    const { composition, field, label } = rosterComposition();
    const values = { [field.id]: [{ name: 'Ada' }, { name: 'Grace' }] };
    expect(resolveEffectiveElement(label, values, [], composition.dataFields)).toMatchObject({
      content: 'Ada',
    });
    const [ghost] = collectionGhostsByLayer(
      composition,
      collectionPreviewRows(composition, values),
    )
      .get(label.id)!
      .filter(({ prototype }) => prototype.id === label.id);
    expect(resolveEffectiveElement(label, ghost!.values, [], composition.dataFields)).toMatchObject(
      { content: 'Grace' },
    );
  });
});
