import { type Commit, type FileChange, tr } from '@atlas/shared';
import { FILE_CHANGE } from '@/lib/labels';

export function FileList({ files, label }: { files: FileChange[]; label: string }) {
  return (
    <ul aria-label={label} className="flex max-h-72 flex-col gap-1 overflow-y-auto">
      {files.map((f) => (
        <li key={f.path} className="flex gap-3 text-body-2-regular">
          <span className="w-18 shrink-0 text-text-secondary">{FILE_CHANGE[f.change] ?? f.change}</span>
          <span className="min-w-0 break-all font-mono">{f.path}</span>
        </li>
      ))}
    </ul>
  );
}

export function CommitList({ commits }: { commits: Commit[] }) {
  return (
    <ul aria-label={tr('Commits')} className="flex flex-col gap-1">
      {commits.map((c) => (
        <li key={c.hash} className="flex gap-3 text-body-2-regular">
          <span className="w-18 shrink-0 font-mono text-text-secondary">{c.hash.slice(0, 8)}</span>
          <span className="min-w-0 break-words">{c.subject}</span>
        </li>
      ))}
    </ul>
  );
}
