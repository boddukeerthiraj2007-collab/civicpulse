// Bearer token is held strictly in memory (never written to localStorage/sessionStorage)
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let unauthorizedTriggeredForToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (token) {
    unauthorizedTriggeredForToken = null;
  }
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function notifyUnauthorized(): void {
  const expiredToken = authToken;
  authToken = null;
  if (expiredToken && unauthorizedTriggeredForToken === expiredToken) {
    return;
  }
  unauthorizedTriggeredForToken = expiredToken;
  unauthorizedHandler?.();
}

export function isSessionExpiredError(err: unknown): boolean {
  return err instanceof Error && err.name === 'SessionExpiredError';
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  const sentToken = authToken;
  if (sentToken) {
    headers.set('Authorization', `Bearer ${sentToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (data?.error) errMsg = data.error;
    } else {
      const txt = await res.text().catch(() => '');
      if (txt) errMsg = txt.slice(0, 180);
    }

    const isAuthCredentialEndpoint =
      url.startsWith('/api/auth/login') ||
      url.startsWith('/api/auth/register') ||
      url.startsWith('/api/auth/demo') ||
      url.startsWith('/api/auth/claim-admin');

    if (res.status === 401 && sentToken && !isAuthCredentialEndpoint) {
      notifyUnauthorized();
      const err = new Error('Your session expired. Please sign in again.');
      err.name = 'SessionExpiredError';
      throw err;
    }

    throw new Error(errMsg);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}
