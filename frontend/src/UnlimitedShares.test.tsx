import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

test('admin creates a zero-cap unlimited share and lists used visits without a finite balance', async () => {
  window.history.replaceState({}, '', '/admin');
  const share = { id: 'unlimited', remaining: null, max_visits: 0, used: 12, revoked: false, created_at: '2026-01-01' };
  const calls = mockApi((url, init) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf' });
    if (url.endsWith('/shares')) return init.method === 'POST'
      ? jsonResponse(201, { share, url: '/share/unlimited-token' })
      : jsonResponse(200, { shares: [] });
    return jsonResponse(200, { tools: sampleTools });
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '分享 电路计算器' }));
  await screen.findByText('暂无分享记录');
  expect(screen.getByLabelText('最大访问次数')).toHaveAttribute('min', '0');
  expect(screen.getByText('0 表示永久有效（不限次数）')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('独立分享密码'), { target: { value: 'password123' } });
  fireEvent.change(screen.getByLabelText('最大访问次数'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: '创建分享' }));
  expect(await screen.findByLabelText('新建分享链接')).toHaveValue(`${location.origin}/share/unlimited-token`);
  expect(screen.getByText('永久有效（不限次数） · 已使用 12')).toBeInTheDocument();
  expect(JSON.parse(String(calls.find(c => c.init.method === 'POST')!.init.body))).toEqual({ password: 'password123', max_visits: 0 });
});

test('unlimited share requires a manual password submission and stays unlimited after opening', async () => {
  window.history.replaceState({}, '', '/share/unlimited');
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'csrf' });
    if (url.endsWith('/open')) return jsonResponse(200, { url: 'https://isolated.example/ticket/unlimited' });
    return jsonResponse(200, { title: '不限次工具', remaining: null });
  });
  render(<App />);
  const input = await screen.findByLabelText('分享密码');
  expect(screen.getByText('永久有效（不限次数）')).toBeInTheDocument();
  expect(document.querySelector('iframe')).toBeNull();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
  expect(screen.queryByText(/消耗一次/)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  const frame = await screen.findByTitle('不限次工具 工具界面');
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals');
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(screen.getByText('永久有效（不限次数）')).toBeInTheDocument();
  expect(screen.queryByText(/消耗一次|已使用一次/)).not.toBeInTheDocument();
  expect(screen.getByText(/刷新不会自动打开/)).toBeInTheDocument();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(1);
});

test.each([403, 410])('unlimited share handles failed manual open without auto retry (%s)', async status => {
  window.history.replaceState({}, '', '/share/unlimited-failure');
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'csrf' });
    if (url.endsWith('/open')) return jsonResponse(status, { error: '分享不可用' });
    return jsonResponse(200, { title: '不限次工具', remaining: null });
  });
  render(<App />);
  const input = await screen.findByLabelText('分享密码');
  fireEvent.change(input, { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  if (status === 410) {
    expect(await screen.findByText('分享已失效或访问次数已用完，请联系分享者。')).toBeInTheDocument();
    expect(screen.getByText('剩余 0 次')).toBeInTheDocument();
    expect(screen.queryByText(/消耗一次/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '验证并打开' })).not.toBeInTheDocument();
  } else {
    expect(await screen.findByRole('alert')).toHaveTextContent('分享不可用');
    expect(input).toHaveValue('');
    expect(screen.getByText('永久有效（不限次数）')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '验证并打开' })).toBeEnabled();
  }
  expect(document.querySelector('iframe')).toBeNull();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(1);
});
