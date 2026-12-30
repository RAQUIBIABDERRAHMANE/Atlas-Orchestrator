'use client';
import { useSelectedLayoutSegment } from 'next/navigation';
import { PlanPage } from '@/components/atlas/plan/plan-page';

/** Both views live here, so that going from one to the other loads nothing again. */
export default function PlanLayout() {
  return <PlanPage view={useSelectedLayoutSegment() === 'list' ? 'list' : 'board'} />;
}
