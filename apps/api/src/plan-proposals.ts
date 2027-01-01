import { Inject, Injectable } from '@nestjs/common';
import { AGENTS, PRIORITIES, RISKS, type Run, SIZES, type Task, tr } from '@atlas/shared';
import { z } from 'zod';
import { block, DATA_RULE, ProjectContext } from './context.js';
import { findCycle, Planning } from './planning.js';
import { Projects } from './projects.js';
import { type RunHandler, RunProblem, Runs } from './runs.js';

const MAX_TASKS = 60;
const text = (max: number) => z.string().trim().min(1).max(max);

const planSchema = z.object({
  milestones: z.array(z.object({ title: text(200), description: z.string().max(2000) })).max(10).describe('Nouvelles phases du projet, dans l’ordre. Aucune date.'),
  epics: z.array(z.object({ title: text(200), objective: z.string().max(2000) })).max(20).describe('Nouveaux épics, dans l’ordre.'),
  tasks: z
    .array(
      z.object({
        // Never shaped like T-12, which means an existing task.
        key: z.string().regex(/^n\d+$/).describe('Identifiant unique dans ta réponse : n1, n2, n3…'),
        epic: text(200).describe('Titre exact d’un épic, nouveau ou existant.'),
        milestone: z.string().max(200).describe('Titre exact d’une phase, nouvelle ou existante ; vide si aucune.'),
        title: text(200),
        description: text(10_000).describe('Ce qu’il faut faire et ce qui est hors sujet, compréhensible sans autre contexte.'),
        acceptanceCriteria: z.array(text(1000)).min(1).max(15).describe('Critères vérifiables.'),
        priority: z.enum(PRIORITIES),
        dependsOn: z.array(text(20)).max(20).describe('Clés de tâches de ta réponse, ou numéros de tâches existantes comme T-12.'),
        agent: z.enum(AGENTS.filter((a) => a !== 'antigravity')).describe('claude ou codex pour du code ; owner pour une décision, un accès ou un achat.'),
        agentReason: text(300),
        size: z.enum(SIZES),
        risk: z.enum(RISKS),
        labels: z.array(text(40)).max(5),
      }),
    )
    .min(1)
    .max(MAX_TASKS),
  setupCommand: z.string().max(500).describe('Commande qui prépare une copie neuve du dépôt, par exemple « npm install ». Elle doit réussir même si le dépôt est encore vide. Vide si aucune.'),
  checks: z.array(z.object({ name: text(60), command: text(500) })).max(4).describe('Commandes qui prouvent que le travail marche, par exemple Tests : npm test. Vide si le projet en a déjà.'),
});

const SYSTEM = `Tu es Atlas. Tu transformes les documents approuvés d’un projet logiciel en plan de travail pour des agents de code. Écris dans la langue du projet.
Découpe en phases, épics et tâches. Une tâche tient dans une session d’agent, donne un résultat vérifiable et couvre une exigence des documents ; cite son identifiant s’il existe.
Vise le nombre de tâches juste nécessaire, ${MAX_TASKS} au plus. Une dépendance existe seulement si la tâche ne peut pas commencer sans l’autre. Aucun cycle.
Ne propose que ce que les documents approuvés et les décisions confirmées demandent. Ce que <reponses_du_proprietaire> tranche n’est plus une question. Un autre point « à confirmer » ou une question ouverte devient une tâche de décision pour owner, dont dépendent les tâches concernées.
Tu ajoutes au plan existant : ne répète aucune tâche de <plan_actuel>, même reformulée. N’invente ni date ni durée.
Si <proposition_a_refaire> est présente, rends la proposition entière, corrigée selon les consignes du propriétaire : elle remplacera l’ancienne. Garde ce que les consignes ne visent pas.
Si <verifications_du_projet> dit que le projet n’a aucune vérification, propose les commandes qui conviennent aux choix techniques : elles se lancent sans Internet, à la racine, après chaque tâche. La première tâche de code doit alors les rendre utilisables, et le dire dans ses critères d’acceptation ; les autres tâches de code en dépendent. Sinon, laisse ces champs vides.
${DATA_RULE}`;

/** An earlier proposal as the model must see it to change it: whole, and without numbers that are about to disappear. */
const proposal = (tasks: Task[], groups: { id: string; title: string }[]) => {
  const keys = new Map(tasks.map((t, i) => [t.id, `n${i + 1}`]));
  const title = (id: string | null) => groups.find((g) => g.id === id)?.title ?? '(aucun)';
  return tasks
    .map((t) => [
      `${keys.get(t.id)} : ${t.title}`,
      `Épic : ${title(t.epicId)} ; phase : ${title(t.milestoneId)} ; ${t.priority} ; confiée à ${t.agent ?? '(personne)'} ; après : ${t.dependsOn.map((d) => keys.get(d) ?? 'tâche existante').join(', ') || 'rien'}`,
      t.description,
      ...t.acceptanceCriteria.map((c) => `- ${c}`),
    ].join('\n'))
    .join('\n\n');
};

const same = (title: string) => title.trim().toLocaleLowerCase('fr');

/** Turns the approved documents into tasks that wait for the owner in Backlog. It only ever adds. */
@Injectable()
export class PlanProposals {
  constructor(
    @Inject(Projects) private readonly projects: Projects,
    @Inject(ProjectContext) private readonly context: ProjectContext,
    @Inject(Planning) private readonly planning: Planning,
    @Inject(Runs) runs: Runs,
  ) {
    runs.handle('plan', this.handler);
  }

  private readonly handler: RunHandler<typeof planSchema> = {
    output: planSchema,
    timeoutMs: 15 * 60_000,
    prepare: async (run: Run) => {
      const project = this.projects.get(run.projectId);
      const old = run.replacesRunId ? this.planning.untouched(project.id, run.replacesRunId).gone : [];
      const { text: material, sources, notices, complete } = await this.context.gather(project, undefined, new Set(old.map((t) => t.id)));
      if (!complete) throw new RunProblem(tr`Le plan serait incomplet : ${notices.join(' ')} Raccourcis ce document ou découpe-le.`);
      const list = (label: string, titles: { title: string }[]) => titles.map((t) => `- ${label} : ${t.title}`).join('\n');
      const groups = block('plan_actuel', [list('Phase existante', this.planning.milestones(project.id)), list('Épic existant', this.planning.epics(project.id))].filter(Boolean).join('\n'));
      const redo = block('proposition_a_refaire', proposal(old, [...this.planning.milestones(project.id), ...this.planning.epics(project.id)]));
      const checks = block('verifications_du_projet', project.checks.length ? project.checks.map((c) => `- ${c.name} : ${c.command}`).join('\n') : 'Le projet n’a aucune vérification.');
      const prompt = [material, groups, checks, redo, block('consignes_du_proprietaire', run.instructions), 'Propose le plan de travail.'].filter(Boolean).join('\n\n');
      return { system: SYSTEM, prompt, sources, notices };
    },
    complete: (run, output) => {
      const { projectId, id: runId } = run;
      if (run.replacesRunId) {
        const { gone, kept } = this.planning.untouched(projectId, run.replacesRunId);
        if (kept.length) throw new RunProblem(tr`L’ancienne proposition est restée : ${kept.map((t) => `T-${t.number}`).join(', ')} en dépend maintenant.`);
        if (gone.length) this.planning.withdraw(projectId, run.replacesRunId, 'atlas');
      }
      const existing = new Map(this.planning.tasks(projectId).map((t) => [`T-${t.number}`, t.id]));
      const keys = new Map(output.tasks.map((t) => [t.key, t]));
      const refuse = (why: string) => new RunProblem(tr`Le plan proposé n’est pas valable : ${why} Relance la proposition.`);
      if (keys.size !== output.tasks.length) throw refuse(tr('deux tâches ont le même identifiant.'));
      for (const t of output.tasks) for (const d of t.dependsOn) if (!keys.has(d) && !existing.has(d)) throw refuse(tr`« ${t.title} » dépend d’une tâche inconnue (${d}).`);
      const cycle = findCycle(new Map(output.tasks.map((t) => [t.key, t.dependsOn.filter((d) => keys.has(d))])));
      if (cycle) throw refuse(tr`des dépendances tournent en rond (${cycle.map((k) => tr`« ${keys.get(k)!.title} »`).join(' → ')}).`);

      const milestones = new Map(this.planning.milestones(projectId).map((m) => [same(m.title), m.id]));
      const epics = new Map(this.planning.epics(projectId).map((e) => [same(e.title), e.id]));
      const added = { milestonesAdded: 0, epicsAdded: 0 };
      for (const m of output.milestones) {
        if (milestones.has(same(m.title))) continue;
        milestones.set(same(m.title), this.planning.addMilestone(projectId, { ...m, targetDate: null }, runId).id);
        added.milestonesAdded++;
      }
      for (const e of output.epics) {
        if (epics.has(same(e.title))) continue;
        epics.set(same(e.title), this.planning.addEpic(projectId, e, runId).id);
        added.epicsAdded++;
      }

      // Prerequisites first, so that each dependency exists when it is linked.
      const ids = new Map(existing);
      const add = (key: string): string => {
        const known = ids.get(key);
        if (known) return known;
        const { key: _, epic, milestone, agentReason, dependsOn, ...rest } = keys.get(key)!;
        const epicId = epics.get(same(epic));
        const milestoneId = milestone.trim() ? milestones.get(same(milestone)) : null;
        if (!epicId) throw refuse(tr`l’épic « ${epic} » n’existe pas.`);
        if (milestoneId === undefined) throw refuse(tr`la phase « ${milestone} » n’existe pas.`);
        const task = this.planning.addTask(projectId, { ...rest, labels: [...new Set(rest.labels)], epicId, milestoneId, dependsOn: [...new Set(dependsOn.map(add))] }, { runId, agentReason });
        ids.set(key, task.id);
        return task.id;
      };
      output.tasks.forEach((t) => add(t.key));
      this.planning.proposeChecks(projectId, runId, output.setupCommand, output.checks);
      this.planning.record('plan.proposed', 'plan', projectId, tr('Plan proposé'), projectId, null, { tasksAdded: output.tasks.length, ...added }, 'atlas');
    },
    retry: () => ({ baseVersion: null }),
  };
}
