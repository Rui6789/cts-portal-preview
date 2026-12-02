import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/admin');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('logs in with CSRF header, refreshes the session and renders the admin tool table', async () => {
  const calls = mockApi((url, init) => {
    if (url === '/api/session') {
      const loggedIn = calls.some((call) => call.url === '/api/admin/login');
      return jsonResponse(200, { admin: loggedIn, csrf: loggedIn ? 'csrf-2' : 'csrf-1' });
    }
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/admin/login') return jsonResponse(200, { ok: true });
    if (url === '/api/admin/tools') return jsonResponse(200, { tools: [sampleTools[0]] });
    if (url === '/api/admin/audit') return jsonResponse(200, { events: [] });
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  expect(await screen.findByRole('heading', { name: '管理控制台' })).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('管理员密码'), { target: { value: 'admin-pass' } });
  fireEvent.click(screen.getByRole('button', { name: '登录控制台' }));

  expect(await screen.findByText('工具管理')).toBeInTheDocument();
  await waitFor(() => expect(screen.getAllByText('电路计算器').length).toBeGreaterThan(0));

  const login = calls.find((call) => call.url === '/api/admin/login');
  expect(login).toBeTruthy();
  expect((login?.init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  expect((login?.init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  expect(login?.init.credentials).toBe('same-origin');
  expect(screen.getByRole('button', { name: '退出登录' })).toBeInTheDocument();
});
