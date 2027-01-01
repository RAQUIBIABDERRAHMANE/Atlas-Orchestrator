import { tr } from '@atlas/shared';
import { ButtonLink } from '@/components/base/buttons/button';
import { readLanguage } from '@/lib/server-language';

export default async function NotFound() {
  await readLanguage();
  return (
    <div className="py-6">
      <h1 className="text-title-1-semibold">{tr('Page introuvable')}</h1>
      <p className="mt-2 mb-6 text-body-regular text-text-secondary">{tr('Cette adresse ne correspond à aucune page d’Atlas.')}</p>
      <ButtonLink href="/" variant="secondary">
        {tr('Revenir à l’accueil')}
      </ButtonLink>
    </div>
  );
}
