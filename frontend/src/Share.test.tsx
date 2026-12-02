import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi } from './test-helpers';

afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

test.each([0, 1])('exhaustion at metadata or open stops further consumption (%s)', async (remaining) => {
  window.history.replaceState({}, '', '/share/exhausted');
  const calls = mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'token' });
    if (url.endsWith('/open')) return jsonResponse(410, { error: 'gone' });
    return jsonResponse(200, { title: 'Limited tool', remaining });
  });
  render(<App />);
  await screen.findByRole('heading', { name: 'Limited tool' });
  if (remaining) {
    fireEvent.change(screen.getByLabelText('分享密码'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  }
  expect(await screen.findByText('访问次数已用完，请联系分享者创建新链接。')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '验证并打开' })).not.toBeInTheDocument();
  expect(calls.filter(c => c.url.endsWith('/open'))).toHaveLength(remaining);
});

test('share deep link skips catalog, waits for session, and consumes only on explicit password submission', async () => {
  window.history.replaceState({}, '', '/share/raw-token');
  let resolveSession!: (response: Response) => void;
  const calls = mockApi((url) => {
    if (url === '/api/session') return new Promise<Response>((resolve) => { resolveSession = resolve; });
    if (url === '/api/shares/raw-token') return jsonResponse(200, { title: '共享计算器', remaining: 2 });
    if (url.endsWith('/open')) return jsonResponse(200, { url: 'https://isolated.example/ticket/one' });
    return jsonResponse(503, { error: 'catalog unavailable' });
  });
  const popup = vi.fn(); vi.stubGlobal('open', popup);
  render(<App />);
  expect(calls.some(c => c.url === '/api/tools')).toBe(false);
  expect(screen.queryByRole('button', { name: '验证并打开' })).not.toBeInTheDocument();
  resolveSession(jsonResponse(200, { admin: false, csrf: 'share-csrf' }));
  expect(await screen.findByRole('heading', { name: '共享计算器' })).toBeInTheDocument();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('分享密码'), { target: { value: 'private-pass' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  const frame = await screen.findByTitle('共享计算器 工具界面');
  expect(frame).toHaveAttribute('src', 'https://isolated.example/ticket/one');
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals');
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  const post = calls.find(c => c.url.endsWith('/open'))!;
  expect(JSON.parse(String(post.init.body))).toEqual({ password: 'private-pass' });
  expect(post.init.headers).toMatchObject({ 'X-CSRF-Token': 'share-csrf' });
  expect(post.init.credentials).toBe('same-origin');
  fireEvent.load(frame);
  await waitFor(() => expect(calls.filter(c => c.url.endsWith('/open'))).toHaveLength(1));
  expect(screen.queryByRole('button', { name: '验证并打开' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /新标签/ })).not.toBeInTheDocument();
  expect(popup).not.toHaveBeenCalled();
});

for (const remaining of [0, 2]) {
  test(`exhaustion is clear and never automatically retried (initial remaining ${remaining})`, async () => {
    window.history.replaceState({}, '', '/share/exhausted');
    const calls = mockApi((url) => {
      if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'csrf' });
      if (url.endsWith('/open')) return jsonResponse(410, { error: 'exhausted' });
      return jsonResponse(200, { title: '限次工具', remaining });
    });
    render(<App />);
    await screen.findByRole('heading', { name: '限次工具' });
    if (remaining > 0) {
      fireEvent.change(screen.getByLabelText('分享密码'), { target: { value: 'password' } });
      fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
    }
    expect(await screen.findByText('访问次数已用完，请联系分享者创建新链接。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '验证并打开' })).not.toBeInTheDocument();
    expect(calls.filter(c => c.url.endsWith('/open'))).toHaveLength(remaining > 0 ? 1 : 0);
  });
}

test('wrong password is cleared and permits only a manual retry', async () => {
  window.history.replaceState({}, '', '/share/wrong');
  const calls = mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'csrf' });
    if (url.endsWith('/open')) return jsonResponse(403, { error: '分享密码错误' });
    return jsonResponse(200, { title: '限次工具', remaining: 1 });
  });
  render(<App />);
  const input = await screen.findByLabelText('分享密码');
  fireEvent.change(input, { target: { value: 'wrong' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('分享密码错误');
  expect(input).toHaveValue('');
  expect(calls.filter(c => c.url.endsWith('/open'))).toHaveLength(1);
  expect(screen.getByText('剩余 1 次')).toBeInTheDocument();
});

test('refresh never auto-opens or restores a previous iframe', async () => {
  window.history.replaceState({}, '', '/share/resume');
  sessionStorage.setItem('cts-share-view:resume', 'https://cts-example.aesc.ai/');
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'csrf' });
    return jsonResponse(200, { title: '手动打开工具', remaining: 2 });
  });
  render(<App />);
  expect(await screen.findByLabelText('分享密码')).toHaveValue('');
  expect(document.querySelector('iframe')).toBeNull();
  expect(calls.filter(c => c.url.endsWith('/open'))).toHaveLength(0);
});

for (const stored of ['https://evil.example/', 'http://cts-example.aesc.ai/', 'https://cts-example.aesc.ai/?ticket=secret', 'https://cts-example.aesc.ai/path', 'https://cts-example.aesc.ai:444/', 'https://user:pass@cts-example.aesc.ai/']) {
  test(`rejects unsafe persisted iframe source: ${stored}`, async () => {
    window.history.replaceState({}, '', '/share/unsafe');
    sessionStorage.setItem('cts-share-view:unsafe', stored);
    mockApi(url => url === '/api/session' ? jsonResponse(200, { admin: false, csrf: 'csrf' }) : jsonResponse(200, { title: '工具', remaining: 1 }));
    render(<App />);
    expect(await screen.findByLabelText('分享密码')).toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
  });
}
