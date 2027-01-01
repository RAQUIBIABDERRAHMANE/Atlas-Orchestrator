'use client';
import { type Plan, progressOf, tr } from '@atlas/shared';
import { RiAddLine, RiDeleteBinLine, RiEditLine } from '@remixicon/react';
import { useState } from 'react';
import { type Editing, GroupDialogs } from '@/components/atlas/plan/group-form';
import { Progress } from '@/components/atlas/plan/progress';
import { ShiftButtons } from '@/components/atlas/plan/shift';
import { useProject } from '@/components/atlas/project-context';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { IconButton } from '@/components/atlas/icon-button';
import { useApi } from '@/lib/api';
import { formatDay } from '@/lib/labels';
import { today } from '@/lib/plan';

export default function Milestones() {
  const { project } = useProject();
  const plan = useApi<Plan>(`/projects/${project.id}/plan`);
  const [editing, setEditing] = useState<Editing>(null);
  const readOnly = project.status === 'Archived';
  return (
    <Loaded {...plan}>
      {({ milestones, tasks }) => (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 basis-60 text-body-regular text-text-secondary">{tr('Une étape du projet, avec sa date cible et l’avancement de ses tâches.')}</p>
            {!readOnly && (
              <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => setEditing({})}>
                {tr('Jalon')}
              </Button>
            )}
          </div>
          {!milestones.length && (
            <Panel>
              <p className="text-body-regular text-text-secondary">{tr('Aucun jalon. Atlas en propose avec le plan, ou tu peux en ajouter.')}</p>
            </Panel>
          )}
          <ul className="flex flex-col gap-4">
            {milestones.map((m, i) => {
              const own = tasks.filter((t) => t.milestoneId === m.id);
              const { done, total } = progressOf(own);
              const complete = total > 0 && done === total;
              return (
                <li key={m.id}>
                  <Panel
                    title={m.title}
                    action={
                      readOnly ? undefined : (
                        <span className="flex shrink-0 items-center">
                          <IconButton label={tr`Modifier ${m.title}`} icon={RiEditLine} onClick={() => setEditing({ item: m })} />
                          <IconButton label={tr`Supprimer ${m.title}`} icon={RiDeleteBinLine} onClick={() => setEditing({ item: m, deleting: true })} />
                          <ShiftButtons path={`/milestones/${m.id}`} name={m.title} first={i === 0} last={i === milestones.length - 1} onMoved={plan.reload} />
                        </span>
                      )
                    }
                  >
                    {m.description && <p className="mb-3 whitespace-pre-wrap break-words text-body-regular text-text-secondary">{m.description}</p>}
                    <div className="mb-3 flex flex-wrap items-center gap-2 text-body-regular">
                      {m.targetDate ? <span>{tr`Date cible : ${formatDay(m.targetDate)}`}</span> : <span className="text-text-secondary">{tr('Pas de date cible')}</span>}
                      {complete && (
                        <Chip variant="caption" color="lime">
                          {tr('Atteint')}
                        </Chip>
                      )}
                      {!complete && m.targetDate && m.targetDate < today() && (
                        <Chip variant="caption" color="rose">
                          {tr('Date dépassée')}
                        </Chip>
                      )}
                    </div>
                    <Progress tasks={own} label={tr`Avancement de ${m.title}`} />
                  </Panel>
                </li>
              );
            })}
          </ul>
          <GroupDialogs kind="milestones" projectId={project.id} editing={editing} setEditing={setEditing} onSaved={plan.reload} />
        </>
      )}
    </Loaded>
  );
}
