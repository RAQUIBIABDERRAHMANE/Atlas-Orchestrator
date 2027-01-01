'use client';
import { tr } from '@atlas/shared';
import { useEffect, useState } from 'react';
import { Panel } from '@/components/atlas/ui';
import { Switch } from '@/components/base/switch/switch';
import { toast } from '@/components/base/toast/toast';

interface Options {
  version: string;
  alerts: boolean;
  /** Missing in the versions before the island. */
  island?: boolean;
  startWithWindows: boolean;
}
/** Put there by the desktop application; a browser has none. */
interface Bridge {
  options: () => Promise<Options>;
  change: (patch: Partial<Options>) => Promise<Options>;
}

export function DesktopPanel() {
  const [options, setOptions] = useState<Options | null>(null);
  const bridge = () => (window as { atlasDesktop?: Bridge }).atlasDesktop;
  useEffect(() => void bridge()?.options().then(setOptions, () => {}), []);
  if (!options) return null;
  const change = (patch: Partial<Options>) =>
    void bridge()!.change(patch).then(setOptions, () => toast(tr('Ce choix n’a pas pu être enregistré'), { status: 'error' }));
  return (
    <Panel title={tr('Application de bureau')}>
      <p className="mb-4 text-body-regular text-text-secondary">
        {tr`Fermer la fenêtre laisse Atlas près de l’horloge, et les agents continuent. « Quitter », dans le menu de son icône, arrête tout. Version ${options.version}.`}
      </p>
      <div className="flex max-w-xl flex-col gap-4">
        {options.island !== undefined && (
          <Switch isSelected={options.island} onChange={(island) => change({ island })}>
            {tr('Montrer l’île en haut de l’écran quand la fenêtre est fermée')}
          </Switch>
        )}
        <Switch isSelected={options.alerts} onChange={(alerts) => change({ alerts })}>
          {tr('M’alerter quand un agent m’attend ou a fini')}
        </Switch>
        <Switch isSelected={options.startWithWindows} onChange={(startWithWindows) => change({ startWithWindows })}>
          {tr('Ouvrir Atlas au démarrage de Windows, sans fenêtre')}
        </Switch>
      </div>
    </Panel>
  );
}
