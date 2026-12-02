import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import ShareView from './pages/ShareView';
import { jsonResponse, mockApi } from './test-helpers';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('opened share omits HTML layout guidance while keeping access information', async () => {
  mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { csrf: 'csrf' });
    if (url.endsWith('/open')) return jsonResponse(200, { url: 'https://files.example/tool' });
    return jsonResponse(200, { title: '共享工具', remaining: 2 });
  });
  render(<ShareView token="example" sessionReady />);
  fireEvent.change(await screen.findByLabelText('分享密码'), { target: { value: 'secret-123' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并打开' }));
  await screen.findByTitle('共享工具 工具界面');
  expect(screen.queryByText(/原始 HTML 保持不变/)).not.toBeInTheDocument();
  expect(screen.getByText(/已使用一次访问/)).toBeInTheDocument();
});
