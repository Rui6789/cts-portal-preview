import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi } from './test-helpers';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });
function setup() {
  mockApi(url => url === '/api/session' ? jsonResponse(200, { admin: false, csrf: 'csrf' }) : jsonResponse(200, { title: 'Original title', remaining: null, tools: [] }));
}
test('top-right language switch updates share UI instantly, persists and never opens the tool', async () => {
  setup(); window.history.replaceState({}, '', '/share/language');
  const { unmount } = render(<App />);
  await screen.findByLabelText('分享密码');
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByLabelText('Share password')).toBeInTheDocument();
  expect(screen.getByText('Never expires (unlimited visits)')).toBeInTheDocument();
  expect(document.documentElement.lang).toBe('en');
  expect(localStorage.getItem('cts-language')).toBe('en');
  expect(document.querySelector('iframe')).toBeNull();
  unmount(); render(<App />);
  expect(await screen.findByLabelText('Share password')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '切换为中文' }));
  expect(screen.getByLabelText('分享密码')).toBeInTheDocument();
  expect(document.documentElement.lang).toBe('zh-CN');
});
test('invalid saved preference falls back to Chinese and switching survives unavailable storage', async () => {
  localStorage.setItem('cts-language', 'bad'); setup();
  render(<App />);
  expect(await screen.findByText('CTS 工作台', { selector: '.hero__title-cn' })).toBeInTheDocument();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(document.documentElement.lang).toBe('en');
  vi.restoreAllMocks();
});
