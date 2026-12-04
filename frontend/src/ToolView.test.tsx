import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/tools/b');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('asks for password after a 403 open and then mounts the ticketed iframe', async () => {
  let openCalls = 0;
  mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'c1' });
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/tools/b/open') {
      openCalls += 1;
      return openCalls === 1
        ? jsonResponse(403, { error: '需要访问密码' })
        : jsonResponse(200, { url: 'https://files.example/tool?ticket=abc' });
    }
    if (url === '/api/tools/b/unlock') return jsonResponse(200, { ok: true });
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('结构分析');

  const dialog = await screen.findByRole('dialog', { name: '访问密码' });
  expect(dialog).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('访问密码', { selector: 'input' }), { target: { value: 'secret-123' } });
  fireEvent.click(screen.getByRole('button', { name: '解锁并打开' }));

  const frame = await screen.findByTitle(/结构分析/);
  await waitFor(() => expect(frame).toHaveAttribute('src', 'https://files.example/tool?ticket=abc'));
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals');
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(openCalls).toBe(2);
  expect(screen.queryByText(/原始 HTML 保持不变/)).not.toBeInTheDocument();
  expect(document.querySelector('.viewer-viewport-hint')).not.toBeInTheDocument();
});

test('new tab requests a fresh single-use ticket instead of reusing the iframe url', async () => {
  window.history.replaceState({}, '', '/tools/a');
  let openCalls = 0;
  const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn(), closed: false };
  const openWindow = vi.fn(() => popup);
  vi.stubGlobal('open', openWindow);
  mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'c1' });
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/tools/a/open') {
      openCalls += 1;
      return jsonResponse(200, { url: `https://files.example/tool?ticket=t${openCalls}` });
    }
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  const frame = await screen.findByTitle(/电路计算器/);
  await waitFor(() => expect(frame).toHaveAttribute('src', 'https://files.example/tool?ticket=t1'));

  fireEvent.click(screen.getByRole('button', { name: /新标签/ }));
  // Reserve the window inside the click's user activation, before awaiting fetch.
  expect(openWindow).toHaveBeenCalledWith('about:blank', '_blank');
  expect(popup.opener).toBeNull();
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith('https://files.example/tool?ticket=t2'));
  expect(popup.location.replace).not.toHaveBeenCalledWith('https://files.example/tool?ticket=t1');
});

test('resolves a slug deep link to the id-based open endpoint', async () => {
  window.history.replaceState({}, '', '/tool/beam-check');
  const calls = mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'c1' });
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/tools/b/open') return jsonResponse(200, { url: 'https://files.example/tool?ticket=slug' });
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  const frame = await screen.findByTitle(/结构分析/);
  await waitFor(() => expect(frame).toHaveAttribute('src', 'https://files.example/tool?ticket=slug'));
  expect(calls.some((call) => call.url === '/api/tools/b/open')).toBe(true);
  expect(calls.some((call) => call.url === '/api/tools/beam-check/open')).toBe(false);
});

test('shows documents without requesting an application for a document-only product', async () => {
  window.history.replaceState({}, '', '/tools/product-docs');
  const product = {
    ...sampleTools[0],
    id: 'product-docs',
    slug: 'product-docs',
    title: '储能产品资料',
    description: '产品规格与交付文档',
    has_app: false,
  };
  const calls = mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'c1' });
    if (url === '/api/tools') return jsonResponse(200, { tools: [product] });
    if (url === '/api/tools/product-docs/documents') {
      return jsonResponse(200, {
        documents: [{ id: 'doc-1', name: '产品规格书.pdf', url: '/api/documents/doc-1' }],
      });
    }
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  expect(await screen.findByRole('heading', { name: '储能产品资料', level: 2 })).toBeInTheDocument();
  const documentLink = await screen.findByRole('link', { name: /产品规格书\.pdf/ });
  expect(documentLink).toHaveAttribute('href', '/api/documents/doc-1');
  expect(screen.queryByTitle(/工具界面/)).not.toBeInTheDocument();
  expect(calls.some((call) => call.url === '/api/tools/product-docs/open')).toBe(false);
});
