import { describe, expect, it } from 'vitest';
import {
  createComposition,
  createFieldDefinition,
  createProject,
  createTextLayer,
  type Composition,
  type LayerBinding,
} from '@ograf-editor/scene-model';
import {
  buildHostFields,
  describeHostData,
  hostComposition,
  hostValuesByFieldId,
  mergeHostData,
} from './hostPreviewData';
import { useTestDataStore } from '../state/testDataStore';

function scorebug(): Composition {
  const home = createFieldDefinition('object', {
    key: 'home',
    label: 'Home',
    required: true,
    defaultValue: { name: 'HOME', score: 0 },
    properties: [
      createFieldDefinition('text', { key: 'name', label: 'Name', defaultValue: 'HOME' }),
      createFieldDefinition('integer', { key: 'score', label: 'Score', defaultValue: 0 }),
      createFieldDefinition('color', { key: 'color', label: 'Color', defaultValue: '#ffffff' }),
    ],
  });
  const period = createFieldDefinition('text', {
    key: 'period',
    label: 'Period',
    defaultValue: 'Q1',
  });
  const sponsor = createFieldDefinition('text', { key: 'sponsor', label: '', defaultValue: '' });
  const players = createFieldDefinition('array', {
    key: 'players',
    label: 'Players',
    defaultValue: [],
    items: createFieldDefinition('object', {
      key: 'item',
      label: 'Item',
      properties: [createFieldDefinition('text', { key: 'name', label: 'Name' })],
    }),
  });
  const bind = (fieldId: string, sourcePath?: string[]): LayerBinding => ({
    fieldId,
    targetProperty: 'content',
    ...(sourcePath ? { sourcePath } : {}),
  });
  const scoreLayer = { ...createTextLayer(), bindings: [bind(home.id, ['score'])] };
  const nameLayer = { ...createTextLayer(), bindings: [bind(home.id, ['name'])] };
  const periodLayer = { ...createTextLayer(), bindings: [bind(period.id)] };
  const playerLayer = { ...createTextLayer(), bindings: [bind(players.id, ['name'])] };
  return createComposition({
    dataFields: [home, period, sponsor, players],
    layers: [scoreLayer, nameLayer, periodLayer, playerLayer],
  });
}

describe('host preview data', () => {
  it('merges by top-level key, replaces nested objects whole and clears on null', () => {
    const first = mergeHostData(null, { home: { name: 'AMS', score: 10 }, period: 'Q1' });
    const second = mergeHostData(first, { home: { score: 12 } });
    expect(second).toEqual({ home: { score: 12 }, period: 'Q1' });
    expect(first).toEqual({ home: { name: 'AMS', score: 10 }, period: 'Q1' });
    expect(mergeHostData(second, null)).toBeNull();
    expect(() => mergeHostData(null, [1, 2])).toThrow(/object or null/);
    expect(() => mergeHostData(null, 'score')).toThrow(/object or null/);
    expect(() => mergeHostData(null, undefined)).toThrow(/object or null/);
  });

  it('maps host keys onto field ids of every composition', () => {
    const main = scorebug();
    const other = createComposition({
      dataFields: [createFieldDefinition('text', { key: 'period', defaultValue: '' })],
    });
    const project = createProject({ compositions: [main, other], mainCompositionId: main.id });
    const values = hostValuesByFieldId(project, { period: 'Q3', clock: { text: '04:12' } });
    expect(values).toEqual({
      [main.dataFields[1]!.id]: 'Q3',
      [other.dataFields[0]!.id]: 'Q3',
    });
    expect(hostValuesByFieldId(project, null)).toEqual({});
    expect(hostComposition(project)).toBe(main);
  });

  it('reports bound and unknown keys', () => {
    const composition = scorebug();
    expect(
      describeHostData(composition, {
        home: { score: 3 },
        sponsor: 'ACME',
        clock: { text: '10:00' },
        shot_clock: 24,
      }),
    ).toEqual({ keys: ['home'], unknown: ['clock', 'shot_clock'] });
    expect(describeHostData(composition, null)).toEqual({ keys: [], unknown: [] });
  });

  it('flattens the schema with nested paths and bound flags', () => {
    const fields = buildHostFields(scorebug());
    const byPath = Object.fromEntries(fields.map((field) => [field.path ?? field.key, field]));
    expect(Object.keys(byPath)).toEqual([
      'home',
      'home.name',
      'home.score',
      'home.color',
      'period',
      'sponsor',
      'players',
      'players[].name',
    ]);
    expect(byPath.home).toMatchObject({ key: 'home', type: 'object', required: true, bound: true });
    expect(byPath['home.score']).toEqual({
      key: 'home',
      path: 'home.score',
      type: 'integer',
      title: 'Score',
      required: false,
      bound: true,
      default: 0,
    });
    expect(byPath['home.color']).toMatchObject({ bound: false, default: '#ffffff' });
    expect(byPath.period).toMatchObject({ bound: true, default: 'Q1' });
    expect(byPath.sponsor).toMatchObject({ title: 'sponsor', bound: false });
    expect(byPath['players[].name']).toMatchObject({ key: 'players', bound: true });
    expect(buildHostFields(undefined)).toEqual([]);
  });

  it('layers host values over Data panel test values without losing them', () => {
    const store = useTestDataStore.getState();
    store.resetAll();
    store.setValue('field-a', 'typed');
    store.setHostValues({ 'field-a': 'live', 'field-b': 7 });
    expect(useTestDataStore.getState().values).toEqual({ 'field-a': 'live', 'field-b': 7 });
    useTestDataStore.getState().resetAll();
    expect(useTestDataStore.getState().values).toEqual({ 'field-a': 'live', 'field-b': 7 });
    useTestDataStore.getState().setValue('field-c', true);
    useTestDataStore.getState().setHostValues(null);
    expect(useTestDataStore.getState().values).toEqual({ 'field-c': true });
    useTestDataStore.getState().resetAll();
  });
});
