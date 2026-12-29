'use client';
import { useEffect } from 'react';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
let connected = false;

/** One connection for all Atlas tabs: a browser allows only six per address, and each stays open. */
export function connectLive() {
  if (connected) return;
  connected = true;
  const tabs = new BroadcastChannel('atlas-live');
  tabs.onmessage = notify;
  const tell = () => {
    notify();
    tabs.postMessage(null);
  };
  const open = () => {
    const source = new EventSource('/api/live');
    source.onopen = tell; // something may have changed while disconnected
    source.addEventListener('change', tell);
    source.onerror = () => {
      // The browser reconnects by itself, except after an error page.
      if (source.readyState === EventSource.CLOSED) setTimeout(open, 3000);
    };
  };
  // The lock passes to another tab when this one closes.
  void navigator.locks.request('atlas-live', () => (open(), new Promise(() => {})));
}

/** Calls `reload` when something changes, never twice at the same time. `reload` must be stable. */
export function useLive(reload: () => unknown) {
  useEffect(() => {
    let [busy, again, gone] = [false, false, false];
    const run = async () => {
      if (busy) return void (again = true);
      busy = true;
      do {
        again = false;
        await reload();
      } while (again && !gone);
      busy = false;
    };
    listeners.add(run);
    return () => {
      gone = true;
      listeners.delete(run);
    };
  }, [reload]);
}
