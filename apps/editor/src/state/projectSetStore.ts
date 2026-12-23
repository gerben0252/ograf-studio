import { create } from 'zustand';
import { isHostMode } from '../host/hostBridgeConfig';
import type { ProjectSetDocument } from './projectSet';

interface ProjectSetSessionState {
  projectSet: ProjectSetDocument | null;
  activeTemplateId: string | null;
  setProjectSet: (projectSet: ProjectSetDocument | null) => void;
  setActiveTemplateId: (templateId: string | null) => void;
  clearProjectSet: () => void;
}

/** The host bridge sends one project to the host: the other templates of a set would be lost. */
export function assertTemplateSetAllowed(): void {
  if (isHostMode())
    throw new Error(
      'The page that embeds Studio keeps one template at a time, so template sets are not available here.',
    );
}

/** Shared editor-session state for the open template set and its active child template. */
export const useProjectSetStore = create<ProjectSetSessionState>((set) => ({
  projectSet: null,
  activeTemplateId: null,
  setProjectSet: (projectSet) => {
    if (projectSet) assertTemplateSetAllowed();
    set({ projectSet });
  },
  setActiveTemplateId: (activeTemplateId) =>
    set((state) => ({
      activeTemplateId,
      projectSet: state.projectSet
        ? { ...state.projectSet, activeTemplateId: activeTemplateId ?? undefined }
        : null,
    })),
  clearProjectSet: () => set({ projectSet: null, activeTemplateId: null }),
}));
