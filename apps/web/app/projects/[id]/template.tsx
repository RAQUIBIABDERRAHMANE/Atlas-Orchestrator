import type { ReactNode } from 'react';

/** Made again at each change of tab, which plays its entrance. */
export default function ProjectTab({ children }: { children: ReactNode }) {
  return <div className="enter-page">{children}</div>;
}
