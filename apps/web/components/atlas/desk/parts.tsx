'use client';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Arrive } from '@/components/atlas/arrive';
import { toast } from '@/components/base/toast/toast';
import { messageOf } from '@/lib/api';

/** One thing the owner can do. Folding it keeps what was typed in it. */
export function DeskCard({ title, detail, open = true, children }: { title: string; detail?: string; open?: boolean; children: ReactNode }) {
  return (
    <Arrive aria-label={title}>
      <details open={open} data-surface="raised" className="rounded-3xl border border-border-button-default bg-background-primary-default">
        <summary className="cursor-pointer rounded-3xl px-5 py-4 text-headline-semibold outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
          {title}
          {detail && <span className="ms-2 text-body-2-regular text-text-secondary">{detail}</span>}
        </summary>
        <div className="px-5 pb-5">{children}</div>
      </details>
    </Arrive>
  );
}

/** Runs one action at a time, says how it went, and refreshes the cards either way: a refusal often means that something changed. */
export function useAct(refresh: () => unknown) {
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await work();
      if (done) toast(done, { status: 'success' });
      return true;
    } catch (e) {
      toast('Action impossible', { status: 'error', description: messageOf(e) });
      return false;
    } finally {
      await refresh();
      setBusy(false);
    }
  };
  return { busy, act };
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
