'use client';

import { ApiError, refreshWithCookie } from './api';
import { session } from './session';

/** En-têtes d'une requête de fichier : jeton, organisation. */
function headers(extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { ...extra };
  const token = session.getToken();
  if (token) h.Authorization = `Bearer ${token}`;
  const org = session.getOrg();
  if (org) h['X-Organization-Id'] = org;
  return h;
}

async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { code?: string; details?: unknown; requestId?: string };
  throw new ApiError(res.status, body.code ?? 'UNKNOWN', body.details, body.requestId);
}

/** Téléchargement d'un fichier : un lien simple n'enverrait ni le jeton ni l'organisation. */
export async function downloadFile(path: string, retry = true): Promise<void> {
  const res = await fetch(`/api/v1${path}`, { credentials: 'include', headers: headers() });
  if (res.status === 401 && retry && (await refreshWithCookie())) return downloadFile(path, false);
  if (!res.ok) return fail(res);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'fichier';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Envoi d'un fichier tel quel (import Excel/CSV) ; son nom passe dans l'en-tête X-File-Name. */
export async function uploadFile<T>(path: string, file: File, retry = true): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: headers({ 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }),
      body: file,
    });
  } catch {
    throw new ApiError(0, 'NETWORK');
  }
  if (res.status === 401 && retry && (await refreshWithCookie())) return uploadFile<T>(path, file, false);
  if (!res.ok) return fail(res);
  return (await res.json()) as T;
}
