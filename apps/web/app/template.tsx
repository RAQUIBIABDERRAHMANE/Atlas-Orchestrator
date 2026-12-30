import type { ReactNode } from 'react';

/** Made again at each change of section, which plays its entrance. */
export default function Section({ children }: { children: ReactNode }) {
  return <div className="enter-page">{children}</div>;
}
