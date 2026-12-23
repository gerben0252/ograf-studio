import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createComposition, createLayerOfKind, createProject } from '@ograf-editor/scene-model';
import { resolveExportFonts } from '@ograf-editor/codegen';

vi.mock('@ograf-editor/ograf-runtime/dist/graphic-runtime.js?raw', () => ({ default: '' }));

/** `.env.embed` sets this flag; what it switches off has to stay off. */
describe('embed build', () => {
  const open = vi.fn();
  const fetcher = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_OGRAF_EMBED', '1');
    vi.stubGlobal('indexedDB', { open });
    vi.stubGlobal('fetch', fetcher);
    open.mockReset();
    fetcher.mockReset().mockResolvedValue(new Response('{}', { status: 404 }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('opens no browser database for documents, plugins or backgrounds', async () => {
    const { readRecentDocuments } = await import('../state/recentDocuments');
    expect(await readRecentDocuments()).toEqual({ documents: [], unavailable: true });
    const { loadProjectSetAutosave } = await import('../state/fileIO');
    expect(await loadProjectSetAutosave()).toBeNull();
    const { createPresentationBackgroundStorage } =
      await import('../state/presentationBackgroundStore');
    await expect(createPresentationBackgroundStorage().read('project:1')).rejects.toThrow();
    const { useRendererPluginSettingsStore } = await import('../state/pluginSettingsStore');
    await useRendererPluginSettingsStore.getState().refresh();
    expect(open).not.toHaveBeenCalled();
    await expect(useRendererPluginSettingsStore.getState().install({} as never)).rejects.toThrow(
      /included plugins/,
    );
  });

  it('keeps no recovery copy of a template set', async () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem, removeItem: vi.fn() });
    const { createProjectSet } = await import('../state/projectSet');
    const { clearProjectSetAutosave, saveProjectSetAutosave } = await import('../state/fileIO');
    const projectSet = createProjectSet('Set', createProject());
    const activeTemplateId = projectSet.templates[0]!.id;
    expect(await saveProjectSetAutosave({ projectSet, activeTemplateId })).toBe(true);
    await clearProjectSetAutosave();
    expect(setItem).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('lists the shipped examples without asking the examples repository', async () => {
    vi.stubGlobal('document', { baseURI: 'https://portal.example/studio/' });
    const { useExampleCatalogStore } = await import('../explorer/exampleCatalogStore');
    await useExampleCatalogStore.getState().refresh();
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      'https://portal.example/studio/explorer/examples/catalog.json',
    ]);
  });

  it('reports a font without a file instead of downloading it', async () => {
    const layer = createLayerOfKind('text');
    if (layer.element.type !== 'text') throw new Error('Expected text');
    layer.element.fontFamily = 'Inter';
    const composition = createComposition({ layers: [layer] });
    const warnings = await resolveExportFonts([composition], { offline: true });
    expect(warnings).toEqual([expect.stringMatching(/^Inter .*does not download fonts/)]);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
