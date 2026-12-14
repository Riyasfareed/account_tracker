// In-memory auth token holder (paired with HttpOnly SameSite=Lax session cookie for refresh persistence)
let authTokenMemory: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setApiAuthToken(token: string | null) {
  authTokenMemory = token;
}

export function getApiAuthToken(): string | null {
  return authTokenMemory;
}

export function setOnUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

export function formatLkr(cents: number | undefined | null, includeCurrency = true): string {
  const safe = typeof cents === 'number' && Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formattedWhole = whole.toLocaleString('en-US');
  return `${negative ? '-' : ''}${includeCurrency ? 'LKR ' : ''}${formattedWhole}.${frac}`;
}

export function getSriLankaTodayClient(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'cfm-web',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (authTokenMemory) {
    headers['Authorization'] = `Bearer ${authTokenMemory}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const response = await fetch(`/api${path}`, {
    method: options.method || 'GET',
    headers,
    credentials: 'same-origin',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  const contentType = response.headers.get('content-type') || '';
  let json: Record<string, unknown> | null = null;
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        json = parsed as Record<string, unknown>;
      }
    } catch {
      json = null;
    }
  } else {
    json = {};
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/me') &&
      unauthorizedHandler
    ) {
      unauthorizedHandler();
    }
    const message =
      (json && typeof json.error === 'string' && json.error) ||
      `Request failed with status ${response.status}`;
    throw new ApiError(message, response.status);
  }

  if (!json) {
    const looksLikeHtml = contentType.includes('text/html') || text.trimStart().startsWith('<');
    throw new ApiError(
      looksLikeHtml
        ? 'The API endpoint returned an HTML page instead of JSON. Please verify the backend API routes (/api/*) are running.'
        : 'The server returned an unexpected non-JSON response.',
      response.status,
    );
  }

  return json as T;
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'cfm-web',
  };
  if (authTokenMemory) {
    headers['Authorization'] = `Bearer ${authTokenMemory}`;
  }
  const response = await fetch(`/api${path}`, { headers, credentials: 'same-origin' });
  if (!response.ok) {
    if (response.status === 401 && unauthorizedHandler) {
      unauthorizedHandler();
    }
    let errMsg = 'Download failed.';
    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) errMsg = data.error;
    } catch {
      // ignore
    }
    throw new ApiError(errMsg, response.status);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : fallbackFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
