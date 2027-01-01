'use client';
import { type ApiError, type Attachment, language, MAX_FILE_BYTES, tr } from '@atlas/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiFailure extends Error {
  constructor(message: string, readonly status: number, readonly fields: Record<string, string> = {}) {
    super(message);
  }
}

/** The island has no button to load itself again. Once a minute at most, in case the page cannot learn the language. */
function followLanguage(res: Response) {
  const now = res.headers.get('x-atlas-language');
  if (!now || now === language() || location.pathname !== '/island') return;
  const last = Number(sessionStorage.getItem('atlas:language'));
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem('atlas:language', String(Date.now()));
  location.reload();
}

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, cache: 'no-store', ...(body !== undefined && (body instanceof ArrayBuffer ? { headers: { 'content-type': 'application/octet-stream' }, body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) });
  } catch {
    throw new ApiFailure(tr('Atlas ne répond pas. Vérifie que le serveur est lancé.'), 0);
  }
  followLanguage(res);
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const error = data as ApiError | null;
  throw new ApiFailure(error?.message ?? tr("L'API d'Atlas ne répond pas. Vérifie qu'elle est lancée."), res.status, error?.fields);
}

/** Sends a file as it is. */
export async function upload(projectId: string, file: File): Promise<Attachment> {
  if (file.size > MAX_FILE_BYTES) throw new ApiFailure(tr('Trop gros : 5 Mo au maximum.'), 413);
  // Read first: a folder dropped on the page looks like a file until then.
  const content = await file.arrayBuffer().catch(() => {
    throw new ApiFailure(tr('Ce fichier ne peut pas être lu. Si c’est un dossier, choisis ses fichiers.'), 0);
  });
  return api<Attachment>('POST', `/projects/${projectId}/files?name=${encodeURIComponent(file.name)}`, content);
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : tr('Erreur inconnue.'));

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
