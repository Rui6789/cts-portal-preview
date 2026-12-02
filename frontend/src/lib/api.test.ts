import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, ApiError, loadSession, refreshSession, setCsrf } from './api';
import { jsonResponse, mockApi } from '../test-helpers';

beforeEach(() => setCsrf(''));
afterEach(() => vi.unstubAllGlobals());

test('GET uses same-origin credentials and no-store without CSRF', async () => {
  setCsrf('secret-token');
  const calls = mockApi(() => jsonResponse(200, { tools: [] }));
  await api('/api/tools');
  expect(calls[0].init).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store' });
  expect(calls[0].init.headers).not.toHaveProperty('X-CSRF-Token');
});

test('session rotation supplies the latest CSRF for JSON writes', async () => {
  setCsrf('old');
  const calls = mockApi(url => jsonResponse(200, url === '/api/session' ? { admin: true, csrf: 'new' } : { ok: true }));
  await loadSession();
  await api('/api/admin/login', { method: 'post', json: { password: 'dummy-only' } });
  expect(calls[1].init).toMatchObject({ method: 'POST', body: '{"password":"dummy-only"}', headers: { 'X-CSRF-Token': 'new', 'Content-Type': 'application/json' } });
});

test('multipart preserves the body and lets the browser set the boundary', async () => {
  setCsrf('csrf');
  const form = new FormData();
  form.append('title', '测试');
  const calls = mockApi(() => jsonResponse(201, { ok: true }));
  await api('/api/admin/tools', { method: 'POST', body: form });
  expect(calls[0].init.body).toBe(form);
  expect(calls[0].init.headers).not.toHaveProperty('Content-Type');
});

test('HTTP errors preserve backend error text and status', async () => {
  mockApi(() => jsonResponse(429, { error: '稍后重试' }));
  await expect(api('/api/tools/a/open', { method: 'POST' })).rejects.toMatchObject({ name: 'ApiError', status: 429, message: '稍后重试' });
});

test('network errors are normalized but AbortError is preserved', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('offline'));
  vi.stubGlobal('fetch', fetcher);
  await expect(api('/api/session')).rejects.toBeInstanceOf(ApiError);
  const abort = new DOMException('cancelled', 'AbortError');
  fetcher.mockRejectedValueOnce(abort);
  await expect(api('/api/session')).rejects.toBe(abort);
});

test('failed session refresh clears stale CSRF credentials', async () => {
  setCsrf('stale');
  const calls = mockApi(url => jsonResponse(url === '/api/session' ? 503 : 200, { error: 'unavailable' }));
  expect(await refreshSession()).toEqual({ admin: false, authenticated: false, username: null, csrf: '' });
  await api('/api/admin/logout', { method: 'POST' });
  expect(calls[1].init.headers).not.toHaveProperty('X-CSRF-Token');
});
