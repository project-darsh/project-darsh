import { useCallback, useEffect, useRef, useState } from 'react';
import type { components } from './schema';

type S = components['schemas'];
export type Person = S['Person'];
export type City = S['City'];
export type LocationType = S['LocationType'];
export type Source = S['Source'];
export type Sign = S['Sign'];
export type Proof = S['Proof'];
export type Place = S['Place'];
export type Nearby = S['Nearby'];
export type DataImport = S['Import'];
export type Group = S['Group'];
export type Target = S['Target'];
export type Difference = S['Difference'];
export type Change = S['Change'];
export type DifferenceMap = S['DifferenceMap'];
export type Layer = S['LayerEnum'];
export type Project = S['Project'];
export type ProjectDetail = S['ProjectDetail'];
export type CanvasCard = S['CanvasCard'];
export type CanvasLink = S['CanvasLink'];
export type CanvasDetail = S['Canvas'];
export type CanvasVersion = S['Version'];
export type VersionScene = S['VersionScene'];
export type Lock = S['Lock'];
export type Saved = S['Saved'];
export type MapAnswer = S['MapData'];
export type MapWaiting = S['MapWaiting'];
export type LibraryStyle = S['Style'];
export type StyleVersion = S['StyleVersion'];
export type Pack = S['Pack'];
export type Item = S['Item'];
export type CheckedPack = S['CheckedPack'];
export type Font = S['Font'];
export type GoogleFont = S['GoogleFont'];
export type WordRow = S['WordRow'];
export type NameChange = S['NameChange'];
export type Parts = S['Parts'];
export type Page<T> = { count: number; next?: string | null; previous?: string | null; results: T[] };

export class ApiError extends Error {
  status: number;
  fields: Record<string, string>;
  constructor(message: string, status = 0, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const cookie = (name: string) => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? '';

/** Called when the server says that nobody is signed in any more. */
let onSignedOut = () => {};
export const whenSignedOut = (run: () => void) => (onSignedOut = run);

export async function api<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      signal,
      headers: {
        Accept: 'application/json',
        ...(method === 'GET' ? {} : { 'X-CSRFToken': cookie('csrftoken') }),
        ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
      },
      body: form ? body : body && JSON.stringify(body),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError('Darsh cannot be reached. Check the network, then try again.');
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (response.ok && data !== null) return data;
  if (response.status === 403 && path !== 'session') {
    const session = await api<{ user: Person | null }>('session').catch(() => null);
    if (session && !session.user) onSignedOut();
  }
  throw new ApiError(
    data?.message ?? 'The server could not do this. Nothing was changed. Try again.',
    response.status,
    data?.fields,
  );
}

/** Sends something while the window closes, when nothing can wait for the answer. */
export function sendLast(path: string, body: object): void {
  void fetch(`/api/${path}`, {
    method: 'POST',
    keepalive: true,
    headers: { 'X-CSRFToken': cookie('csrftoken'), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

/** Loads a path, and loads it again when it changes. The last answer stays visible while the next one loads. */
export function useApi<T>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: ApiError }>({ path: null });
  const latest = useRef<AbortController>(undefined);
  const reload = useCallback(async () => {
    latest.current?.abort();
    if (path === null) return;
    const controller = (latest.current = new AbortController());
    try {
      const data = await api<T>(path, 'GET', undefined, controller.signal);
      if (!controller.signal.aborted) setState({ path, data });
    } catch (e) {
      if (!controller.signal.aborted) setState((s) => ({ path, data: s.data, error: e as ApiError }));
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => latest.current?.abort();
  }, [reload]);
  return { data: state.data, error: state.error, loading: state.path !== path, reload };
}
