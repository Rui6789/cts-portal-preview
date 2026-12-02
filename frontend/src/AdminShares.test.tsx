import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

test('admin creates an independent share, copies its only-returned token, lists metadata and revokes', async () => {
  window.history.replaceState({}, '', '/admin');
  const share = { id: 's1', remaining: 3, max_visits: 3, used: 0, revoked: false, created_at: '2026-01-01T00:00:00Z' };
  let created = false; let revoked = false;
  const calls = mockApi((url, init) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'admin-csrf' });
    if (url === '/api/tools' || url === '/api/admin/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/admin/tools/a/shares') {
      if (init.method === 'POST') { created = true; return jsonResponse(201, { share, url: '/share/secret-raw-token' }); }
      return jsonResponse(200, { shares: created ? [{ ...share, revoked }] : [] });
    }
    if (url === '/api/admin/shares/s1' && init.method === 'DELETE') { revoked = true; return jsonResponse(200, {}); }
    return jsonResponse(404, { error: 'missing' });
  });
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '分享 电路计算器' }));
  expect(await screen.findByText('暂无分享记录')).toBeInTheDocument();
  const password = screen.getByLabelText('独立分享密码');
  fireEvent.change(password, { target: { value: 'independent-password' } });
  fireEvent.change(screen.getByLabelText('最大访问次数'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: '创建分享' }));
  const link = await screen.findByLabelText('新建分享链接');
  expect(link).toHaveValue(`${window.location.origin}/share/secret-raw-token`);
  expect(password).toHaveValue('');
  const request = calls.find(c => c.init.method === 'POST')!;
  expect(JSON.parse(String(request.init.body))).toEqual({ password: 'independent-password', max_visits: 3 });
  expect(request.init.headers).toMatchObject({ 'X-CSRF-Token': 'admin-csrf' });
  fireEvent.click(screen.getByRole('button', { name: '复制分享链接' }));
  await waitFor(() => expect(copy).toHaveBeenCalledWith(`${window.location.origin}/share/secret-raw-token`));
  fireEvent.click(screen.getByRole('button', { name: '关闭对话框' }));
  fireEvent.click(screen.getByRole('button', { name: '分享 电路计算器' }));
  expect(await screen.findByText('剩余 3 / 3 · 已使用 0')).toBeInTheDocument();
  expect(screen.queryByLabelText('新建分享链接')).not.toBeInTheDocument();
  expect(screen.getByLabelText('独立分享密码')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: '撤销分享 s1' }));
  expect(await screen.findByText('已撤销')).toBeInTheDocument();
  expect(calls.find(c => c.init.method === 'DELETE')?.url).toBe('/api/admin/shares/s1');
});

test('share validation rejects short passwords and noninteger or out-of-range visit caps', async () => {
  window.history.replaceState({}, '', '/admin');
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf' });
    if (url.endsWith('/shares')) return jsonResponse(200, { shares: [] });
    return jsonResponse(200, { tools: sampleTools });
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '分享 电路计算器' }));
  await screen.findByText('暂无分享记录');
  fireEvent.change(screen.getByLabelText('独立分享密码'), { target: { value: 'short' } });
  fireEvent.click(screen.getByRole('button', { name: '创建分享' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('至少需要 8');
  fireEvent.change(screen.getByLabelText('独立分享密码'), { target: { value: 'long-enough' } });
  for (const value of ['-1', '100001', '1.5', '']) {
    fireEvent.change(screen.getByLabelText('最大访问次数'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '创建分享' }));
    expect(screen.getByRole('alert')).toHaveTextContent('0–100000 的整数');
  }
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
});
