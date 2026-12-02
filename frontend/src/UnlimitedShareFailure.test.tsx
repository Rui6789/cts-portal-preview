import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi } from './test-helpers';

afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

test('unlimited open with missing URL keeps unlimited status and gives no finite-visit advice', async () => {
  window.history.replaceState({}, '', '/share/missing-url');
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'csrf' });
    if (url.endsWith('/open')) return jsonResponse(200, {});
    return jsonResponse(200, { title: '不限次工具', remaining: null });
  });
  render(<App />);
  const input = await screen.findByLabelText('分享密码');
  fireEvent.change(input, { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('服务未返回工具地址；请联系分享者确认分享状态后再试。');
  expect(screen.getByText('永久有效（不限次数）')).toBeInTheDocument();
  expect(screen.queryByText(/确认次数|消耗一次/)).not.toBeInTheDocument();
  expect(input).toHaveValue('');
  expect(screen.getByRole('button', { name: '验证并打开' })).toBeEnabled();
  expect(document.querySelector('iframe')).toBeNull();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(1);
});
