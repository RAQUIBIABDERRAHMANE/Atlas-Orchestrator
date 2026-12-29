'use client';
import type { Plan } from '@atlas/shared';
import { useProject } from '@/components/atlas/project-context';
import { AgentList } from '@/components/atlas/runtime/agents';
import { useApi } from '@/lib/api';

export default function Page() {
  const { data } = useApi<Plan>(`/projects/${useProject().project.id}/plan`);
  return <AgentList plan={data} />;
}
