import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('renders workspace and filters real tools by search', async () => {
  mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'token' });
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  expect(screen.getByRole('heading', { level: 1, name: /CTS 工作台/ })).toBeInTheDocument();
  expect(await screen.findByText('电路计算器')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
  expect(screen.getByText('没有找到匹配的工具')).toBeInTheDocument();
  expect(screen.queryByText('电路计算器')).not.toBeInTheDocument();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '结构' } });
  expect(screen.getByText('结构分析')).toBeInTheDocument();
});

test('shows a real empty state when no tools are published yet', async () => {
  mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: false, csrf: 'token' });
    if (url === '/api/tools') return jsonResponse(200, { tools: [] });
    return jsonResponse(404, { error: '未找到' });
  });

  render(<App />);
  expect(await screen.findByText('工具库还是空的')).toBeInTheDocument();
  expect(screen.getByText('管理员上传第一个 HTML 工具后，它会立即出现在这里。')).toBeInTheDocument();
});
