import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

test.each(['/tools/circuit-calc', '/share/alignment'])('sandbox header contains theme and language controls on %s', async path => {
  window.history.replaceState({}, '', path);
  localStorage.setItem('cts-language', 'zh');
  mockApi(url => url === '/api/session'
    ? jsonResponse(200, { admin: false, csrf: 'csrf' })
    : url === '/api/shares/alignment'
      ? jsonResponse(200, { title: '分享工具', remaining: null })
      : url.endsWith('/open') ? jsonResponse(200, { url: 'https://cts-test.aesc.ai/?ticket=test' })
      : jsonResponse(200, { tools: sampleTools }));
  render(<App />);
  await screen.findByRole('heading', { name: path.startsWith('/share') ? '分享工具' : '电路计算器' });
  const row = screen.getByRole('button', { name: 'Switch to English' }).closest('.viewer__actions');
  expect(row).not.toBeNull();
  expect(within(row as HTMLElement).getByRole('group', { name: '界面主题' })).toBeInTheDocument();
  expect(screen.getAllByRole('group', { name: '界面主题' })).toHaveLength(1);
});

test.each([false, true])('admin header aligns theme and language with session controls (authenticated=%s)', async admin => {
  window.history.replaceState({}, '', '/admin');
  localStorage.setItem('cts-language', 'zh');
  mockApi(url => url === '/api/session'
    ? jsonResponse(200, { admin, csrf: 'csrf' })
    : jsonResponse(200, { tools: sampleTools }));
  render(<App />);
  await screen.findByText(admin ? '管理员会话' : '安全区域');
  const row = screen.getByRole('button', { name: 'Switch to English' }).closest('.topbar__right');
  expect(row).not.toBeNull();
  expect(within(row as HTMLElement).getByRole('group', { name: '界面主题' })).toBeInTheDocument();
  expect(within(row as HTMLElement).getByText(admin ? '管理员会话' : '安全区域')).toBeInTheDocument();
  if (admin) expect(within(row as HTMLElement).getByRole('button', { name: '退出登录' })).toBeInTheDocument();
  expect(screen.getAllByRole('group', { name: '界面主题' })).toHaveLength(1);
});

test('workspace keeps theme, language and management controls in the same topbar row', async () => {
  window.history.replaceState({}, '', '/');
  localStorage.setItem('cts-language', 'zh');
  mockApi(url => url === '/api/session'
    ? jsonResponse(200, { admin: false, csrf: 'csrf' })
    : jsonResponse(200, { tools: sampleTools }));
  render(<App />);
  const language = await screen.findByRole('button', { name: 'Switch to English' });
  const row = language.closest('.topbar__right');
  expect(row).not.toBeNull();
  expect(within(row as HTMLElement).getByRole('group', { name: '界面主题' })).toBeInTheDocument();
  expect(within(row as HTMLElement).getByRole('button', { name: '管理' })).toBeInTheDocument();
  expect(within(row as HTMLElement).getByText('内部网络')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Switch to English' })).toHaveLength(1);
  expect(screen.getAllByRole('group', { name: '界面主题' })).toHaveLength(1);
});
