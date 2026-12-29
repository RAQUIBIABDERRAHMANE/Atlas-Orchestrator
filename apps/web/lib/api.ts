'use client';
import type { ApiError } from '@atlas/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiFailure extends Error {
  constructor(message: string, readonly status: number, readonly fields: Record<string, string> = {}) {
    super(message);
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, cache: 'no-store', ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiFailure('Atlas ne répond pas. Vérifie que le serveur est lancé.', 0);
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const error = data as ApiError | null;
  throw new ApiFailure(error?.message ?? "L'API d'Atlas ne répond pas. Vérifie qu'elle est lancée.", res.status, error?.fields);
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Erreur inconnue.');

/** Loads `path`; keeps showing the previous data while it reloads. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiFailure }>({ path });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const call = ++latest.current;
    try {
      const data = await api<T>('GET', path);
      // Keeps the same object when nothing changed, so that live updates do not redraw the page.
      if (call === latest.current) setState((s) => (s.path === path && !s.error && JSON.stringify(s.data) === JSON.stringify(data) ? s : { path, data }));
    } catch (error) {
      if (call === latest.current) setState((s) => ({ path, data: s.path === path ? s.data : undefined, error: error as ApiFailure }));
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => void latest.current++;
  }, [reload]);
  const setData = useCallback((data: T) => {
    latest.current++;
    setState({ path, data });
  }, [path]);
  const current = state.path === path ? state : { path };
  return { data: current.data, error: current.error, reload, setData };
}

/** Reloads every second while `active`. */
export function usePolling(active: boolean, reload: () => unknown) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void reload(), 1000);
    return () => clearInterval(timer);
  }, [active, reload]);
}
