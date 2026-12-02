import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import Admin from './pages/Admin';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openEditor(editing = false) {
  const calls = mockApi(url => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf' });
    return jsonResponse(200, { tools: sampleTools });
  });
  render(<Admin initialAdmin sessionReady tools={sampleTools} onReloadPublic={vi.fn()} onBack={vi.fn()} onPreview={vi.fn()} />);
  await screen.findByRole('button', { name: '编辑 电路计算器' });
  fireEvent.click(screen.getByRole('button', { name: editing ? '编辑 电路计算器' : '上传新工具' }));
  if (!editing) fireEvent.change(screen.getByLabelText('工具名称'), { target: { value: '静态工具' } });
  return calls;
}

test.each(['tool.htm', 'tool.zip.exe', 'tool.txt', 'tool'])('rejects unsupported extension %s before submission', async name => {
  const calls = await openEditor();
  fireEvent.change(screen.getByLabelText('选择 HTML 或 ZIP 文件'), { target: { files: [new File(['x'], name, { type: 'text/html' })] } });
  expect(screen.getByRole('alert')).toHaveTextContent('仅支持 .html 或 .zip 文件');
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  expect(screen.getByRole('alert')).toHaveTextContent('请选择要上传的 HTML 或 ZIP 文件');
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
});

test.each(['tool.html', 'tool.zip'])('rejects %s over 20MB and accepts exactly 20MB', async name => {
  const calls = await openEditor();
  const input = screen.getByLabelText('选择 HTML 或 ZIP 文件');
  const oversized = new File(['x'], name);
  Object.defineProperty(oversized, 'size', { value: 20 * 1024 * 1024 + 1 });
  fireEvent.change(input, { target: { files: [oversized] } });
  expect(screen.getByRole('alert')).toHaveTextContent('超过 20MB 上限');
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
  const boundary = new File(['x'], name);
  Object.defineProperty(boundary, 'size', { value: 20 * 1024 * 1024 });
  fireEvent.change(input, { target: { files: [boundary] } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'POST')).toBe(true));
  expect((calls.find(c => c.init.method === 'POST')!.init.body as FormData).get('file')).toBe(boundary);
});

test.each(['tool.HTML', 'tool.zip'])('drag and drop replaces an existing tool with original %s', async name => {
  const calls = await openEditor(true);
  const input = screen.getByLabelText('选择 HTML 或 ZIP 文件');
  const file = new File(['<!doctype html><script src="assets/app.js"></script>'], name);
  fireEvent.drop(input.closest('label')!, { dataTransfer: { files: [file] } });
  expect(screen.getByText(name)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'PATCH')).toBe(true));
  const request = calls.find(c => c.init.method === 'PATCH')!;
  expect(request.url).toBe('/api/admin/tools/a');
  expect((request.init.body as FormData).get('file')).toBe(file);
});

test('metadata-only editing retains the current version without uploading a file', async () => {
  const calls = await openEditor(true);
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'PATCH')).toBe(true));
  expect((calls.find(c => c.init.method === 'PATCH')!.init.body as FormData).has('file')).toBe(false);
});
