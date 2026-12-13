// Client API wrapper — holds Bearer session token strictly in memory (never localStorage)

let inMemoryToken: string | null = null;
let activeDemoProfileId: 'user-hillary' | 'user-chidi' | null = null;

export function setAuthToken(token: string | null, demoProfileId?: 'user-hillary' | 'user-chidi' | null) {
  inMemoryToken = token;
  if (demoProfileId !== undefined) {
    activeDemoProfileId = demoProfileId;
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const buildHeaders = () => {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    return headers;
  };

  const execute = async (): Promise<Response> => {
    try {
      return await fetch(path, { ...options, headers: buildHeaders() });
    } catch (err) {
      await new Promise((r) => setTimeout(r, 350));
      try {
        return await fetch(path, { ...options, headers: buildHeaders() });
      } catch {
        throw new Error(
          err instanceof Error && err.message
            ? `Network connection interrupted (${err.message}). Please try again.`
            : 'Network connection interrupted. Please try again.'
        );
      }
    }
  };

  let res = await execute();

  // If the preview server restarted with a fresh ephemeral signing secret, recover active preview profile cleanly
  if (res.status === 401 && activeDemoProfileId && !path.startsWith('/api/auth/')) {
    try {
      const reauth = await fetch('/api/auth/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: activeDemoProfileId }),
      });
      if (reauth.ok) {
        const reauthData = await reauth.json();
        if (reauthData?.token) {
          inMemoryToken = reauthData.token;
          res = await execute();
        }
      }
    } catch {
      // Fall through to standard 401 handling
    }
  }

  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Request failed with status ${res.status}` };
  }

  if (!res.ok) {
    throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
  }
  return data as T;
}
