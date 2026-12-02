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

test('upload guidance explains ZIP entry points, preserved assets and server extraction limits', async () => {
  await openEditor();
  const input = screen.getByLabelText('选择 HTML 或 ZIP 文件');
  expect(input).toHaveAccessibleDescription(/根目录 index\.html.*单层文件夹\/index\.html/);
  expect(input).toHaveAccessibleDescription(/CSS、JavaScript、图片.*原样保留/);
  expect(input).toHaveAccessibleDescription(/HTML 内容不会被改写/);
  expect(input).toHaveAccessibleDescription(/20MB.*50MB.*500/);
});

test.each(['tool.html', 'tool.HTML', 'tool.zip', 'tool.ZIP'])('accepts %s at the 20MB upload boundary regardless of MIME type', async name => {
  const calls = await openEditor();
  const file = new File([new Uint8Array(20 * 1024 * 1024)], name, { type: 'application/octet-stream' });
  fireEvent.change(screen.getByLabelText(/选择 HTML/), { target: { files: [file] } });
  expect(screen.getByText(name)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'POST')).toBe(true));
  expect((calls.find(c => c.init.method === 'POST')!.init.body as FormData).get('file')).toBe(file);
});

test.each(['tool.htm', 'tool.zip.exe', 'tool.txt', 'tool'])('rejects unsupported extension %s even with an HTML MIME type', async name => {
  const calls = await openEditor();
  fireEvent.change(screen.getByLabelText(/选择 HTML/), {
    target: { files: [new File(['content'], name, { type: 'text/html' })] },
  });
  expect(screen.getByRole('alert')).toHaveTextContent('仅支持 .html 或 .zip 文件');
  expect(screen.queryByRole('button', { name: '移除已选文件' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  expect(screen.getByRole('alert')).toHaveTextContent('请选择要上传的 HTML 或 ZIP 文件');
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
});

test.each(['tool.html', 'tool.zip'])('rejects %s one byte above 20MB', async name => {
  const calls = await openEditor();
  fireEvent.change(screen.getByLabelText(/选择 HTML/), {
    target: { files: [new File([new Uint8Array(20 * 1024 * 1024 + 1)], name)] },
  });
  expect(screen.getByRole('alert')).toHaveTextContent('超过 20MB 上限');
  expect(screen.queryByRole('button', { name: '移除已选文件' })).not.toBeInTheDocument();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
});

test('drag-and-drop ZIP replacement uses the existing PATCH multipart endpoint', async () => {
  const calls = await openEditor(true);
  const input = screen.getByLabelText(/选择 HTML/);
  const file = new File(['archive'], 'replacement.zip');
  fireEvent.drop(input.closest('label')!, { dataTransfer: { files: [file] } });
  expect(screen.getByText('replacement.zip')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'PATCH')).toBe(true));
  const request = calls.find(c => c.init.method === 'PATCH')!;
  expect(request.url).toBe('/api/admin/tools/a');
  expect((request.init.body as FormData).get('file')).toBe(file);
});

test('ZIP selection is advertised and uploads the original file as multipart data', async () => {
  const calls = await openEditor();
  const input = screen.getByLabelText(/选择 HTML/);
  expect(input.getAttribute('accept')?.split(',')).toContain('.zip');
  const file = new File(['zip-bytes'], 'tool.ZIP', { type: 'application/octet-stream' });
  fireEvent.change(input, { target: { files: [file] } });
  expect(screen.getByText('tool.ZIP')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'POST')).toBe(true));
  const form = calls.find(c => c.init.method === 'POST')!.init.body as FormData;
  expect(form.get('file')).toBe(file);
  expect(form.get('title')).toBe('静态工具');
});
