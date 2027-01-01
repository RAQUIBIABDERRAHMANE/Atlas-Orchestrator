import { useId } from 'react';

/** The A of Atlas, carrying its world. Same drawing as app/icon.svg. */
export function Logo({ className }: { className?: string }) {
  const blue = useId();
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <linearGradient id={blue} x2="0" y2="1">
        <stop stopColor="#0599FE" />
        <stop offset=".5" stopColor="#0066DE" />
        <stop offset="1" stopColor="#0135BC" />
      </linearGradient>
      <rect width="32" height="32" rx="8" fill={`url(#${blue})`} />
      <path d="M7.7 23.1 16 8.6l8.3 14.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="21.7" r="3.3" fill="#DCE9FD" />
    </svg>
  );
}
