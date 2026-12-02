import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/tools/a');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function mount(failSecond = false) {
  let tickets = 0;
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'c1' });
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/tools/a/open') {
      tickets++;
      if (failSecond && tickets > 1) return jsonResponse(503, { error: '票据服务暂不可用' });
      return jsonResponse(200, { url: 'https://files.example/tool?ticket=initial' });
    }
    return jsonResponse(404, { error: '未找到' });
  });
  render(<App />);
  await screen.findByTitle(/电路计算器/);
  return calls;
}

test('blocked popup does not consume a ticket and leaves the iframe intact', async () => {
  vi.stubGlobal('open', vi.fn(() => null));
  const calls = await mount();
  fireEvent.click(screen.getByRole('button', { name: /新标签/ }));
  expect(await screen.findByText(/新标签页被浏览器拦截/)).toBeInTheDocument();
  expect(calls.filter(c => c.url === '/api/tools/a/open')).toHaveLength(1);
  expect(screen.getByTitle(/电路计算器/)).toHaveAttribute('src', 'https://files.example/tool?ticket=initial');
});

test('failed new-ticket request closes the reserved blank window', async () => {
  const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn(), closed: false };
  vi.stubGlobal('open', vi.fn(() => popup));
  await mount(true);
  fireEvent.click(screen.getByRole('button', { name: /新标签/ }));
  await waitFor(() => expect(popup.close).toHaveBeenCalledOnce());
  expect(popup.location.replace).not.toHaveBeenCalled();
  expect(await screen.findByText('票据服务暂不可用')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /新标签/ })).toBeEnabled();
});
