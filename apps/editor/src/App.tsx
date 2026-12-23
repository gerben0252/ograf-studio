import { installEditorShortcuts } from './state/editorShortcuts';
import { useEffect } from 'react';
import { AppShell } from './layout/AppShell';
import { useAutosave } from './state/useAutosave';
import { useAgentBridge } from './state/agentBridge';
import { isEmbedBuild } from './host/embedBuild';
import { isHostMode, useHostBridge } from './host/hostBridge';
import { suppressBrowserContextMenu } from './state/browserContextMenu';
import { installSharedPlayoutAutoFollow } from './state/sharedPlayoutEditor';

function App() {
  // In host mode the embedding page receives autosaves instead of localStorage.
  useAutosave(500, !isHostMode());
  useHostBridge();

  useEffect(() => installEditorShortcuts(window), []);
  useEffect(() => suppressBrowserContextMenu(document), []);
  useEffect(() => (isEmbedBuild() ? undefined : installSharedPlayoutAutoFollow()), []);

  useAgentBridge();

  return <AppShell />;
}

export default App;
