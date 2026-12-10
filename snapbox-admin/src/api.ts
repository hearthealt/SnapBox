export type Operator = { username: string; role: 'OWNER' | 'VIEWER' };
type Envelope<T> = { code: number; message: string; data: T; requestId?: string };
export class ApiError extends Error {
  readonly status: number;
  readonly code?: number;
  readonly requestId?: string;
  constructor(message: string, status: number, code?: number, requestId?: string) {
    super(message); this.status = status; this.code = code; this.requestId = requestId;
  }
}
let csrf = '';
export function setCsrf(token: string) { csrf = token; }
export async function request<T>(path: string, init: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const write = init.body !== undefined;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (write) {
    if (!csrf) await fetchCsrf();
    headers['Content-Type'] = 'application/json';
    headers['X-CSRF-Token'] = csrf;
  }
  const res = await fetch(`/admin-api/v1${path}`, {
    method: write ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers,
    body: write ? JSON.stringify(init.body) : undefined, signal: init.signal,
  });
  const data = await res.json().catch(() => null) as Envelope<T> | null;
  if (!res.ok || !data || data.code !== 0) {
    if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('snapbox-admin-expired'));
    if (data?.code === 40322) csrf = '';
    throw new ApiError(data?.message || '管理接口未返回有效响应', res.status, data?.code, data?.requestId);
  }
  return data.data;
}
export async function fetchCsrf() {
  const value = await request<{csrfToken: string}>('/auth/csrf');
  setCsrf(value.csrfToken);
}
export function statusText(error: unknown) {
  if (error instanceof ApiError) return error.requestId ? `${error.message}（${error.requestId}）` : error.message;
  return '无法连接管理接口，请检查网络后重试';
}
