import { ButtonLink } from '@/components/base/buttons/button';

export default function NotFound() {
  return (
    <div className="py-6">
      <h1 className="text-title-1-semibold">Page introuvable</h1>
      <p className="mt-2 mb-6 text-body-regular text-text-secondary">Cette adresse ne correspond à aucune page d’Atlas.</p>
      <ButtonLink href="/" variant="secondary">
        Revenir à l’accueil
      </ButtonLink>
    </div>
  );
}
