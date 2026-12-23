/**
 * Host bridge: lets a page that embeds Studio in an <iframe> open projects into Studio and receive
 * saves, autosaves and OGraf package exports over window.postMessage.
 *
 * The bridge is inert unless Studio runs inside a frame AND the URL opts in with `?host=1` (or a
 * `#host` hash). Messages are only accepted from `window.parent` at one allowed origin. See
 * docs/HOST_BRIDGE.md for the versioned protocol.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { getExportProfile, type ExportProfileMode } from '@ograf-editor/codegen';
import type { Project } from '@ograf-editor/scene-model';
import { getActiveComposition, useProjectStore } from '../state/projectStore';
import { useSelectionStore } from '../state/selectionStore';
import { useTimelineStore } from '../state/timelineStore';
import { useTestDataStore } from '../state/testDataStore';
import { resetHistory } from '../state/historyStore';
import { parseProjectSource } from '../state/fileIO';
import { importOgrafFiles } from '../state/importOgraf';
import { buildCertifiedProjectArtifacts } from '../state/exportPackage';
import { certifyProject } from '../state/ografCompatibility';
import { commitInlineTextEdit } from '../canvas/inlineTextEditing';
import { hostBridgeConfig, type HostBridgeConfig } from './hostBridgeConfig';
import { parseHostOpenSeek, resolveHostOpenFrame } from './hostOpenSeek';
import {
  buildHostFields,
  describeHostData,
  hostComposition,
  hostValuesByFieldId,
  mergeHostData,
  type HostData,
} from './hostPreviewData';

export {
  hostBridgeConfig,
  isHostMode,
  normalizeHostOrigin,
  resolveHostBridgeConfig,
} from './hostBridgeConfig';
export type { HostBridgeConfig, HostEnvironment } from './hostBridgeConfig';

export const HOST_BRIDGE_VERSION = 1;
export const HOST_MESSAGE_PREFIX = 'ograf-host:';
export const HOST_AUTOSAVE_DELAY_MS = 2000;
export const HOST_FIELDS_DELAY_MS = 300;
export const HOST_CAPABILITIES = [
  'open-project',
  'open-package',
  'save',
  'autosave',
  'thumbnail',
  'dirty',
  'save-request',
  'export-files',
  'preview-data',
  'layout',
] as const;

interface HostBridgeState {
  dirty: boolean;
  readOnly: boolean;
  saving: boolean;
  /** The canvas shows live data from the host (`ograf-host:data`) instead of field defaults. */
  liveData: boolean;
  /** `ograf-host:layout` compact: hide menubar items that duplicate the host's own UI. */
  compact: boolean;
  setState: (patch: Partial<Omit<HostBridgeState, 'setState'>>) => void;
}

export const useHostBridgeStore = create<HostBridgeState>((set) => ({
  dirty: false,
  readOnly: false,
  saving: false,
  liveData: false,
  compact: false,
  setState: (patch) => set(patch),
}));

type SaveReason = 'save' | 'autosave';
type HostRequest = { type: string; requestId?: unknown; [key: string]: unknown };

let activeSave: ((reason: SaveReason, requestId?: unknown) => Promise<void>) | null = null;

/** Explicit "Save to host" (Menubar Save button, Ctrl+S). Resolves after the message is posted. */
export function requestHostSave(): Promise<void> {
  if (!activeSave) return Promise.reject(new Error('Host bridge is not active.'));
  return activeSave('save');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read thumbnail.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Starts listening; returns a disposer. Only call when `config` came from resolveHostBridgeConfig. */
export function startHostBridge(config: HostBridgeConfig): () => void {
  const target = window.parent;
  const post = (message: Record<string, unknown>, transfer: Transferable[] = []) =>
    target.postMessage(message, config.allowedOrigin, transfer);
  const hostState = useHostBridgeStore.getState().setState;

  let disposed = false;
  let loading = false;
  let baseline: Project = useProjectStore.getState().project;
  let lastSent: Project = baseline;
  let openCount = 0;
  let dirty = false;
  let readOnly = false;
  let autosaveTimer: number | undefined;
  let fieldsTimer: number | undefined;
  let lastFields: string | null = null;
  let hostData: HostData | null = null;
  let lastHostValues = 'null';
  let queue: Promise<void> = Promise.resolve();

  const setDirty = (next: boolean) => {
    if (next === dirty) return;
    dirty = next;
    hostState({ dirty });
    post({ type: `${HOST_MESSAGE_PREFIX}dirty`, dirty });
  };

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work, work);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const save = (reason: SaveReason, requestId?: unknown) => {
    if (reason === 'save') commitInlineTextEdit();
    return serialize(async () => {
      if (disposed) return;
      if (reason === 'save') window.clearTimeout(autosaveTimer);
      const project = useProjectStore.getState().project;
      const opened = openCount;
      if (readOnly) {
        post({
          type: `${HOST_MESSAGE_PREFIX}save`,
          requestId,
          reason,
          ok: false,
          error: 'The host opened this project read-only.',
        });
        return;
      }
      hostState({ saving: true });
      const warnings: string[] = [];
      let thumbnail: string | null = null;
      let compatibility: { valid: boolean; errors: string[] } | undefined;
      try {
        const { createTemplateThumbnail } = await import('../state/templateThumbnail');
        thumbnail = await blobToDataUrl(await createTemplateThumbnail(structuredClone(project)));
      } catch (error) {
        warnings.push(`Thumbnail unavailable: ${errorMessage(error)}`);
      }
      if (reason === 'save') {
        try {
          const result = await certifyProject(structuredClone(project));
          compatibility = { valid: result.valid, errors: result.errors };
        } catch (error) {
          compatibility = { valid: false, errors: [errorMessage(error)] };
        }
      }
      if (disposed) return;
      // The host may have opened another document meanwhile; that one keeps its own baseline.
      if (opened === openCount) {
        lastSent = project;
        if (reason === 'save') baseline = project;
      }
      post({
        type: `${HOST_MESSAGE_PREFIX}save`,
        requestId,
        reason,
        ok: true,
        name: project.name,
        projectId: project.id,
        project: JSON.stringify(project, null, 2),
        thumbnail,
        ...(compatibility ? { compatibility } : {}),
        warnings,
      });
      hostState({ saving: false });
      setDirty(useProjectStore.getState().project !== baseline);
    }).finally(() => hostState({ saving: false }));
  };

  const scheduleAutosave = () => {
    window.clearTimeout(autosaveTimer);
    if (readOnly) return;
    autosaveTimer = window.setTimeout(() => {
      if (useProjectStore.getState().project !== lastSent) void save('autosave');
    }, HOST_AUTOSAVE_DELAY_MS);
  };

  // Live preview data lives in the Data panel's test-value store, never in the project document.
  const applyHostValues = () => {
    const { project, activeCompositionId } = useProjectStore.getState();
    const values = hostData ? hostValuesByFieldId(project, hostData) : null;
    const signature = JSON.stringify(values);
    if (signature === lastHostValues) return;
    lastHostValues = signature;
    const store = useTestDataStore.getState();
    // A text being typed belongs to the template; keep it before the host's value takes its place.
    if (Object.keys(values ?? {}).some((id) => !Object.hasOwn(store.hostValues ?? {}, id)))
      commitInlineTextEdit();
    // The visual rules of the composition on the canvas run on the new values.
    const composition = getActiveComposition(project, activeCompositionId);
    store.setHostValues(values, composition.layers, composition.dataFields);
  };

  const postFields = (force = false) => {
    window.clearTimeout(fieldsTimer);
    const fields = buildHostFields(hostComposition(useProjectStore.getState().project));
    const signature = JSON.stringify(fields);
    if (!force && signature === lastFields) return;
    lastFields = signature;
    post({ type: `${HOST_MESSAGE_PREFIX}fields`, fields });
  };

  const scheduleFields = () => {
    window.clearTimeout(fieldsTimer);
    fieldsTimer = window.setTimeout(() => {
      if (disposed) return;
      postFields();
      applyHostValues(); // field keys or ids may have changed
    }, HOST_FIELDS_DELAY_MS);
  };

  const applyData = (message: HostRequest) => {
    const { requestId } = message;
    try {
      const incoming = mergeHostData(null, message.data);
      hostData = incoming === null ? null : mergeHostData(hostData, incoming);
      applyHostValues();
      hostState({ liveData: hostData !== null });
      post({
        type: `${HOST_MESSAGE_PREFIX}data-applied`,
        requestId,
        ok: true,
        ...describeHostData(hostComposition(useProjectStore.getState().project), incoming),
      });
    } catch (error) {
      post({
        type: `${HOST_MESSAGE_PREFIX}data-applied`,
        requestId,
        ok: false,
        keys: [],
        unknown: [],
        error: errorMessage(error),
      });
    }
  };

  const open = async (message: HostRequest) => {
    const { requestId } = message;
    try {
      const seek = parseHostOpenSeek(message.seek);
      let project: Project;
      let mode: string = 'project';
      let warnings: string[] = [];
      if (message.project !== undefined && message.project !== null) {
        project = parseProjectSource(
          typeof message.project === 'string' ? message.project : JSON.stringify(message.project),
        );
      } else if (
        message.package &&
        typeof message.package === 'object' &&
        'files' in message.package &&
        message.package.files &&
        typeof message.package.files === 'object'
      ) {
        const imported = await importOgrafFiles(
          message.package.files as Record<string, ArrayBuffer | Uint8Array | string>,
        );
        project = imported.project;
        mode = imported.mode;
        warnings = imported.warnings;
      } else {
        throw new Error('ograf-host:open requires `project` (.ogs) or `package.files`.');
      }
      if (typeof message.name === 'string' && message.name.trim()) project.name = message.name;
      if (disposed) return;
      window.clearTimeout(autosaveTimer);
      loading = true;
      try {
        useProjectStore.getState().loadProject(project);
      } finally {
        loading = false;
      }
      resetHistory();
      useSelectionStore.getState().select(null);
      baseline = lastSent = useProjectStore.getState().project;
      openCount += 1;
      // Frame 0 is usually before anything animates in; the Stage picks this playhead up when it
      // rebuilds the timeline for the new composition.
      const { activeCompositionId } = useProjectStore.getState();
      const composition = baseline.compositions.find((item) => item.id === activeCompositionId);
      const frame = composition ? resolveHostOpenFrame(composition, seek) : 0;
      useTimelineStore.getState().setCurrentFrame(frame);
      readOnly = message.readOnly === true;
      hostState({ readOnly });
      dirty = true; // force a dirty:false notification for the freshly opened document
      setDirty(false);
      post({
        type: `${HOST_MESSAGE_PREFIX}opened`,
        requestId,
        ok: true,
        name: baseline.name,
        projectId: baseline.id,
        mode,
        frame,
        warnings,
      });
      // Keep live host data on the new document's fields, as its first values.
      useTestDataStore.getState().setHostValues(null);
      lastHostValues = 'null';
      applyHostValues();
      postFields(true);
    } catch (error) {
      post({
        type: `${HOST_MESSAGE_PREFIX}opened`,
        requestId,
        ok: false,
        error: errorMessage(error),
      });
    }
  };

  const exportPackage = (message: HostRequest) => {
    commitInlineTextEdit();
    return serialize(async () => {
      const { requestId } = message;
      try {
        const project = useProjectStore.getState().project;
        const compositionId =
          typeof message.compositionId === 'string'
            ? message.compositionId
            : project.mainCompositionId;
        const composition = project.compositions.find((item) => item.id === compositionId);
        if (!composition) throw new Error(`Unknown composition "${compositionId}".`);
        const profileId = (
          typeof message.profile === 'string' ? message.profile : 'dual'
        ) as ExportProfileMode;
        const profile = getExportProfile(profileId);
        if (!profile) throw new Error(`Unknown export profile "${profileId}".`);
        const warnings: string[] = [];
        const { artifacts, compatibility } = await buildCertifiedProjectArtifacts(
          project,
          composition,
          profile,
          {
            onFontWarnings: async (messages) => {
              warnings.push(...messages);
            },
          },
        );
        const files: Record<string, string | ArrayBuffer> = {
          [artifacts.manifestFileName]: JSON.stringify(artifacts.manifest, null, 2),
          'main.js': artifacts.mainJs,
        };
        const transfer: ArrayBuffer[] = [];
        for (const resource of artifacts.resources) {
          if (resource.base64) {
            const buffer = base64ToArrayBuffer(resource.data);
            files[resource.path] = buffer;
            transfer.push(buffer);
          } else files[resource.path] = resource.data;
        }
        if (disposed) return;
        post(
          {
            type: `${HOST_MESSAGE_PREFIX}exported`,
            requestId,
            ok: true,
            name: project.name,
            profile: profile.id,
            manifestPath: artifacts.manifestFileName,
            files,
            compatibility: { valid: compatibility.valid, errors: compatibility.errors },
            warnings,
          },
          transfer,
        );
      } catch (error) {
        post({
          type: `${HOST_MESSAGE_PREFIX}exported`,
          requestId,
          ok: false,
          error: errorMessage(error),
        });
      }
    });
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== target || event.origin !== config.allowedOrigin) return;
    const message = event.data as HostRequest | null;
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
    if (!message.type.startsWith(HOST_MESSAGE_PREFIX)) return;
    switch (message.type.slice(HOST_MESSAGE_PREFIX.length)) {
      case 'open':
        void open(message);
        break;
      case 'save-request':
        void save('save', message.requestId).catch(() => undefined);
        break;
      case 'export':
        void exportPackage(message);
        break;
      case 'data':
        applyData(message);
        break;
      case 'layout':
        if (typeof message.compact === 'boolean') hostState({ compact: message.compact });
        break;
      default:
        break;
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void save('save').catch(() => undefined);
    }
  };

  const unsubscribe = useProjectStore.subscribe((state, previous) => {
    if (loading || state.project === previous.project) return;
    setDirty(state.project !== baseline);
    scheduleAutosave();
    scheduleFields();
  });

  activeSave = save;
  window.addEventListener('message', onMessage);
  // Before Studio's dialogs and text editors, which keep key presses to themselves.
  window.addEventListener('keydown', onKeyDown, true);
  post({
    type: `${HOST_MESSAGE_PREFIX}ready`,
    version: HOST_BRIDGE_VERSION,
    capabilities: [...HOST_CAPABILITIES],
  });

  return () => {
    disposed = true;
    window.clearTimeout(autosaveTimer);
    window.clearTimeout(fieldsTimer);
    if (hostData) useTestDataStore.getState().setHostValues(null);
    hostState({ liveData: false });
    unsubscribe();
    window.removeEventListener('message', onMessage);
    window.removeEventListener('keydown', onKeyDown, true);
    if (activeSave === save) activeSave = null;
  };
}

/** Mount once near the app root; does nothing unless Studio is hosted. */
export function useHostBridge(): void {
  useEffect(() => (hostBridgeConfig ? startHostBridge(hostBridgeConfig) : undefined), []);
}
