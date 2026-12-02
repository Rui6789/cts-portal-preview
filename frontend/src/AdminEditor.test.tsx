import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/admin');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openEditor() {
  const calls = mockApi((url, init) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf-1' });
    if (url === '/api/tools') return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/admin/tools' && (!init.method || init.method === 'GET'))
      return jsonResponse(200, { tools: sampleTools });
    if (url === '/api/admin/tools' && init.method === 'POST') return jsonResponse(201, { ok: true });
    return jsonResponse(404, { error: '未找到' });
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /上传新工具/ }));
  return calls;
}

test('uploaded tool rows show complete preset icons and custom emoji', async () => {
  const tools = [
    { ...sampleTools[0], id: 'business', icon: 'business' },
    { ...sampleTools[1], id: 'custom', icon: '👨‍💻' },
  ];
  mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf-1' });
    if (url === '/api/tools' || url === '/api/admin/tools') return jsonResponse(200, { tools });
    return jsonResponse(404, { error: '未找到' });
  });
  render(<App />);
  await screen.findByRole('button', { name: `编辑 ${tools[0].title}` });
  const icons = Array.from(document.querySelectorAll('.tool-table__ic')).map(node => node.textContent);
  expect(icons).toEqual(['💼', '👨‍💻']);
});

test('editing retains an existing custom icon in the preset dropdown', async () => {
  const tools = [{ ...sampleTools[0], icon: 'custom-marker' }];
  mockApi((url) => {
    if (url === '/api/session') return jsonResponse(200, { admin: true, csrf: 'csrf-1' });
    if (url === '/api/tools' || url === '/api/admin/tools') return jsonResponse(200, { tools });
    return jsonResponse(404, { error: '未找到' });
  });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: `编辑 ${tools[0].title}` }));
  const icon = screen.getByRole('combobox', { name: '图标标记' });
  expect(icon).toHaveValue('custom-marker');
  expect(icon.querySelector('option[value="custom-marker"]')).not.toBeNull();
  fireEvent.change(icon, { target: { value: 'business' } });
  expect(icon).toHaveValue('business');
  expect(screen.getByRole('option', { name: /业务与产品/ })).toBeInTheDocument();
});

test('requires a password when protection is enabled on a new tool', async () => {
  await openEditor();
  fireEvent.change(screen.getByLabelText('工具名称'), { target: { value: '新工具' } });
  fireEvent.change(screen.getByLabelText('所属分类'), { target: { value: '电气设计' } });
  const file = new File(['<html><body>ok</body></html>'], 'tool.html', { type: 'text/html' });
  fireEvent.change(screen.getByLabelText('选择 HTML 或 ZIP 文件'), { target: { files: [file] } });
  fireEvent.click(screen.getByLabelText('启用访问密码'));
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));

  expect(await screen.findByText('访问密码至少需要 8 个字符')).toBeInTheDocument();
});

test('sends the documented multipart fields for a protected draft upload', async () => {
  const calls = await openEditor();
  fireEvent.change(screen.getByLabelText('工具名称'), { target: { value: '新工具' } });
  fireEvent.change(screen.getByLabelText('所属分类'), { target: { value: '电气设计' } });
  fireEvent.change(screen.getByLabelText('工具说明'), { target: { value: '说明文本' } });
  fireEvent.change(screen.getByLabelText('标签'), { target: { value: '计算, 校核' } });
  fireEvent.change(screen.getByLabelText('排序权重'), { target: { value: '25' } });
  const icon = screen.getByRole('combobox', { name: '图标标记' });
  expect(icon.querySelector('option[value="structure"]')).not.toBeNull();
  expect(icon.querySelector('option[value="flow"]')).not.toBeNull();
  fireEvent.change(icon, { target: { value: 'circuit' } });
  const file = new File(['<html><body>ok</body></html>'], 'tool.html', { type: 'text/html' });
  fireEvent.change(screen.getByLabelText('选择 HTML 或 ZIP 文件'), { target: { files: [file] } });
  fireEvent.click(screen.getByLabelText('启用访问密码'));
  fireEvent.change(screen.getByLabelText('访问密码'), { target: { value: 'strong-pass-1' } });
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));

  await waitFor(() => expect(calls.some((call) => call.init.method === 'POST' && call.url === '/api/admin/tools')).toBe(true));
  const upload = calls.find((call) => call.init.method === 'POST' && call.url === '/api/admin/tools');
  const form = upload?.init.body as FormData;
  expect(form).toBeInstanceOf(FormData);
  expect(form.get('file')).toBeInstanceOf(File);
  expect(form.get('title')).toBe('新工具');
  expect(form.get('description')).toBe('说明文本');
  expect(form.get('category')).toBe('电气设计');
  expect(form.get('tags')).toBe('["计算","校核"]');
  expect(form.get('sort_order')).toBe('25');
  expect(form.get('icon')).toBe('circuit');
  expect(form.get('published')).toBe('false');
  expect(form.get('public')).toBe('false');
  expect(form.get('password')).toBe('strong-pass-1');
  expect((upload?.init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  expect((upload?.init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
});
