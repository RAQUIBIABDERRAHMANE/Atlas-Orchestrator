import { tr } from '@atlas/shared';
/** Pages over every project at once. Each project has its own version of them in its tabs. */
export const OVERVIEWS = [
  { href: '/agents', get label() { return tr('Agents'); }, get detail() { return tr('Claude Code et Codex sur ce PC : version, connexion, protections.'); } },
  { href: '/executions', get label() { return tr('Exécutions'); }, get detail() { return tr('Tout ce qui tourne, et la pause générale.'); } },
  { href: '/git', get label() { return tr('Git et espaces'); }, get detail() { return tr('Les copies de travail de tous les projets.'); } },
  { href: '/metrics', get label() { return tr('Mesures'); }, get detail() { return tr('Les chiffres de tous les projets.'); } },
  { href: '/journal', get label() { return tr('Journal'); }, get detail() { return tr('Tout ce qui a changé, réglages compris.'); } },
];
