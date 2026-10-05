import { installEditorShortcuts } from './state/editorShortcuts';
import { useEffect } from 'react';
import { AppShell } from './layout/AppShell';
import { useAutosave } from './state/useAutosave';
import { useAgentBridge } from './state/agentBridge';
import { isHostMode, useHostBridge } from './host/hostBridge';

function App() {
  // In host mode the embedding page receives autosaves instead of localStorage.
  useAutosave(500, !isHostMode());
  useHostBridge();

  useEffect(() => installEditorShortcuts(window), []);

  useAgentBridge();

  return <AppShell />;
}

export default App;
