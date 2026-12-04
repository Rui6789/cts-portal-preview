export type Tool = {
  id: string | number;
  slug?: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  icon?: string;
  sort_order?: number;
  published: boolean;
  protected: boolean;
  updated_at?: string;
  version?: number | string;
  owner_id?: string | null;
  review_status?: 'pending' | 'approved' | 'rejected' | string;
  /** Whether this product includes an HTML/ZIP application in addition to documents. */
  has_app?: boolean;
};

export type Session = { admin: boolean; authenticated?: boolean; username?: string | null; csrf: string };
export type AuditEvent = Record<string, unknown>;
export type ToolVersion = Record<string, unknown>;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

let csrfToken = '';

export function setCsrf(token: string) {
  csrfToken = token || '';
}

function errorText(data: unknown, fallback: string): string {
  if (typeof data === 'string' && data.trim()) return data;
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error;
    if (rec.error && typeof rec.error === 'object') {
      const inner = rec.error as Record<string, unknown>;
      if (typeof inner.message === 'string') return inner.message;
    }
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message;
  }
  return fallback;
}

type RequestOptions = {
  method?: string;
  json?: unknown;
  body?: BodyInit | null;
  signal?: AbortSignal;
};

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | null | undefined = options.body;

  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  }
  if (method !== 'GET' && method !== 'HEAD' && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body,
      signal: options.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError(0, '网络请求失败，请检查连接后重试');
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(response.status, errorText(data, `请求失败（${response.status}）`));
  }
  return data as T;
}

export async function loadSession(): Promise<Session> {
  const session = await api<Session>('/api/session');
  setCsrf(session?.csrf || '');
  return { admin: Boolean(session?.admin), authenticated: Boolean(session?.authenticated), username: session?.username || null, csrf: session?.csrf || '' };
}

export async function listTools(): Promise<Tool[]> {
  const data = await api<{ tools?: Tool[] }>('/api/tools');
  return Array.isArray(data?.tools) ? data.tools : [];
}

/** Re-read session because the CSRF token may rotate after login/logout/password change. */
export async function refreshSession(): Promise<Session> {
  try {
    return await loadSession();
  } catch {
    setCsrf('');
    return { admin: false, authenticated: false, username: null, csrf: '' };
  }
}

export function normalizeTool(raw: Tool): Tool {
  return {
    ...raw,
    id: raw.id,
    title: raw.title || '未命名工具',
    description: raw.description || '',
    category: raw.category || '未分类',
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === 'string') : [],
    published: Boolean(raw.published),
    protected: Boolean(raw.protected),
  };
}
