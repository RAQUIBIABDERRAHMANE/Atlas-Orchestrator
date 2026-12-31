/** The A of Atlas, carrying its world. Same drawing as app/icon.svg. */
export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={className}>
    <rect width="32" height="32" rx="8" className="fill-ink" />
    <path d="M7.5 24.5 16 7.5l8.5 17" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="16" cy="21.5" r="3" className="fill-accent-400" />
  </svg>
);
