'use client';
import type { Project } from '@atlas/shared';
import { createContext, useContext } from 'react';

export const ProjectContext = createContext<{ project: Project; setProject: (p: Project) => void; reload: () => Promise<void> } | null>(null);

export function useProject() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('useProject must be used under app/projects/[id]');
  return value;
}
