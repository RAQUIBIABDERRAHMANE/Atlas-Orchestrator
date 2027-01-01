import { type Review, tr } from '@atlas/shared';
import { Chip } from '@/components/base/badges/chip';
import { CHECK_STATUS, formatDate, REVIEW_RESULT, VERDICT } from '@/lib/labels';

export function ReviewHistory({ reviews }: { reviews: Review[] }) {
  return (
    <ol className="divide-y divide-separator-border">
      {reviews.map((r) => (
        <li key={r.id} aria-label={tr`Revue ${r.number}`} className="py-3 text-body-regular first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="flex-1 basis-40 text-body-medium">
              {tr`Revue ${r.number}`}{' '}<span className="text-text-secondary">{tr`· tentative ${r.attempt}`}{r.commit && ` · ${r.commit.slice(0, 8)}`}</span>
            </span>
            <time dateTime={r.createdAt} className="text-caption-1-regular text-text-secondary tabular-nums">{formatDate(r.createdAt)}</time>
            <Chip variant="caption" color={REVIEW_RESULT[r.result].color}>{REVIEW_RESULT[r.result].label}</Chip>
          </div>
          {r.feedback && <p className="mt-1 whitespace-pre-wrap break-words">{r.feedback}</p>}
          {r.overrideReason && (
            <>
              <p className="mt-1 break-words">{tr`Acceptée quand même : ${r.overrideReason}`}</p>
              <ul className="mt-1 list-disc pl-5 text-text-secondary">
                {r.exceptions.map((e) => (
                  <li key={e} className="break-words">{e}</li>
                ))}
              </ul>
            </>
          )}
          <details className="mt-1">
            <summary className="w-fit cursor-pointer rounded-sm text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr('Critères et vérifications')}</summary>
            <ul className="mt-2 flex flex-col gap-1 text-body-2-regular">
              {r.criteria.map((c, i) => (
                <li key={i} className="break-words">
                  {VERDICT[c.verdict]}{tr(' : ')}{c.text}
                  {c.note && ` (${c.note})`}
                </li>
              ))}
              {r.checks.map((c) => (
                <li key={c.name} className="break-words">
                  {tr`Vérification « ${c.name} » : ${CHECK_STATUS[c.status].label.toLowerCase()}`}
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ol>
  );
}
