import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

test('failed create clears password, displays server error and never invents a link', async () => {
  window.history.replaceState({}, '', '/admin');
  mockApi((url, init) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf' });
    if (url.endsWith('/shares')) return init.method === 'POST' ? jsonResponse(403, { error: '权限已过期' }) : jsonResponse(200, { shares: [] });
    return jsonResponse(200, { tools: sampleTools });
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '分享 电路计算器' }));
  await screen.findByText('暂无分享记录');
  fireEvent.change(screen.getByLabelText('独立分享密码'), { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: '创建分享' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('权限已过期');
  expect(screen.getByLabelText('独立分享密码')).toHaveValue('');
  expect(screen.queryByLabelText('新建分享链接')).not.toBeInTheDocument();
});

test('failed revoke keeps share active and sends CSRF and same-origin credentials', async () => {
  window.history.replaceState({}, '', '/admin');
  const calls = mockApi((url, init) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf-delete' });
    if (init.method === 'DELETE') return jsonResponse(500, { error: '撤销失败，请重试' });
    if (url.endsWith('/shares')) return jsonResponse(200, { shares: [{ id: 'one', remaining: 1, max_visits: 2, used: 1, revoked: false, created_at: '2026-01-01' }] });
    return jsonResponse(200, { tools: sampleTools });
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '分享 电路计算器' }));
  fireEvent.click(await screen.findByRole('button', { name: '撤销分享 one' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('撤销失败');
  expect(screen.queryByText('已撤销')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '撤销分享 one' })).toBeEnabled();
  const request = calls.find(c => c.init.method === 'DELETE')!;
  expect(request.init.headers).toMatchObject({ 'X-CSRF-Token': 'csrf-delete' });
  expect(request.init.credentials).toBe('same-origin');
});

test('share session failure blocks opening until a fresh session is available', async () => {
  window.history.replaceState({}, '', '/share/session-failure');
  const calls = mockApi(url => url === '/api/session' ? jsonResponse(503, { error: 'session unavailable' }) : jsonResponse(200, { title: '工具', remaining: 1 }));
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('会话初始化失败');
  expect(screen.queryByRole('button', { name: '验证并打开' })).not.toBeInTheDocument();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
});

for (const max_visits of [1, 100000]) {
  test(`accepts exact password and visit boundaries: ${max_visits}`, async () => {
    window.history.replaceState({}, '', '/admin');
    const calls = mockApi((url, init) => {
      if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf' });
      if (url.endsWith('/shares')) return init.method === 'POST' ? jsonResponse(201, { share: { id: 'new', remaining: max_visits, max_visits, used: 0, revoked: false, created_at: '2026-01-01' }, url: '/share/boundary-token' }) : jsonResponse(200, { shares: [] });
      return jsonResponse(200, { tools: sampleTools });
    });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '分享 电路计算器' }));
    await screen.findByText('暂无分享记录');
    fireEvent.change(screen.getByLabelText('独立分享密码'), { target: { value: '12345678' } });
    fireEvent.change(screen.getByLabelText('最大访问次数'), { target: { value: String(max_visits) } });
    fireEvent.click(screen.getByRole('button', { name: '创建分享' }));
    expect(await screen.findByLabelText('新建分享链接')).toHaveValue(`${location.origin}/share/boundary-token`);
    expect(JSON.parse(String(calls.find(c => c.init.method === 'POST')!.init.body))).toEqual({ password: '12345678', max_visits });
  });
}
