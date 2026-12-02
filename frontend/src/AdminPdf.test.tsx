import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import Admin from './pages/Admin';
import { I18nProvider } from './lib/i18n';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

async function openEditor(language: 'zh' | 'en' = 'zh') {
  localStorage.setItem('cts-language', language);
  const calls = mockApi(url => url === '/api/session'
    ? jsonResponse(200, { admin: true, csrf: 'csrf' })
    : jsonResponse(200, { tools: sampleTools }));
  render(<I18nProvider><Admin initialAdmin sessionReady tools={sampleTools} onReloadPublic={vi.fn()} onBack={vi.fn()} onPreview={vi.fn()} /></I18nProvider>);
  await screen.findByRole('button', { name: language === 'zh' ? '编辑 电路计算器' : 'Edit 电路计算器' });
  fireEvent.click(screen.getByRole('button', { name: language === 'zh' ? '上传新工具' : 'Upload new tool' }));
  return calls;
}

test.each(['zh', 'en'] as const)('advertises PDF, HTML and ZIP with a 20MB limit in %s', async language => {
  await openEditor(language);
  const input = screen.getByLabelText(language === 'zh' ? '选择 HTML 或 ZIP 文件' : 'Choose an HTML or ZIP file');
  expect(input.getAttribute('accept')?.split(',')).toEqual(expect.arrayContaining(['.html', '.zip', '.pdf', 'application/pdf']));
  expect(input).toHaveAccessibleDescription(/PDF.*HTML.*ZIP.*20MB/);
  expect(screen.getByText(language === 'zh' ? '支持 .pdf / .html / .zip · 最大 20MB' : '.pdf / .html / .zip supported · Up to 20MB')).toBeInTheDocument();
  expect(screen.getByText(language === 'zh'
    ? '上传不超过 20MB 的 PDF、单文件 HTML 或静态站点 ZIP 包，保存为草稿或直接发布到工作台。'
    : 'Upload a PDF, single HTML file or static-site ZIP up to 20MB, then save a draft or publish to the workspace.')).toBeInTheDocument();
});

test.each(['zh', 'en'] as const)('rejects PPTX even with PDF MIME and explains supported formats in %s', async language => {
  const calls = await openEditor(language);
  fireEvent.change(screen.getByLabelText(language === 'zh' ? '选择 HTML 或 ZIP 文件' : 'Choose an HTML or ZIP file'), {
    target: { files: [new File(['presentation'], 'slides.pptx', { type: 'application/pdf' })] },
  });
  expect(screen.getByRole('alert')).toHaveTextContent(/\.pdf/);
  expect(screen.queryByRole('button', { name: language === 'zh' ? '移除已选文件' : 'Remove selected file' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: language === 'zh' ? '保存草稿' : 'Save draft' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/PDF/);
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
});

test('PDF upload enforces 20MB and accepts the exact boundary', async () => {
  const calls = await openEditor();
  const input = screen.getByLabelText('选择 HTML 或 ZIP 文件');
  const oversized = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'manual.pdf', { type: 'application/pdf' });
  fireEvent.change(input, { target: { files: [oversized] } });
  expect(screen.getByRole('alert')).toHaveTextContent('超过 20MB 上限');
  expect(screen.queryByRole('button', { name: '移除已选文件' })).not.toBeInTheDocument();
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0);
  const boundary = new File([new Uint8Array(20 * 1024 * 1024)], 'manual.pdf', { type: 'application/pdf' });
  fireEvent.change(input, { target: { files: [boundary] } });
  expect(screen.getByText('manual.pdf')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test.each(['manual.pdf', 'manual.PDF'])('selects %s and creates the tool with original PDF and metadata', async name => {
  const calls = await openEditor();
  const file = new File(['%PDF-1.7\noriginal content'], name, { type: 'application/octet-stream' });
  fireEvent.change(screen.getByLabelText('工具名称'), { target: { value: '设计手册' } });
  fireEvent.change(screen.getByLabelText('所属分类'), { target: { value: '资料' } });
  fireEvent.change(screen.getByLabelText('工具说明'), { target: { value: '原始说明' } });
  fireEvent.change(screen.getByLabelText('标签'), { target: { value: '规范,设计' } });
  fireEvent.change(screen.getByLabelText('选择 HTML 或 ZIP 文件'), { target: { files: [file] } });
  expect(screen.getByText(name)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  await waitFor(() => expect(calls.some(c => c.init.method === 'POST')).toBe(true));
  const request = calls.find(c => c.init.method === 'POST')!;
  expect(request.url).toBe('/api/admin/tools');
  const form = request.init.body as FormData;
  expect(form.get('file')).toBe(file);
  expect(form.get('title')).toBe('设计手册');
  expect(form.get('category')).toBe('资料');
  expect(form.get('description')).toBe('原始说明');
  expect(form.get('tags')).toBe('["规范","设计"]');
  expect(form.get('published')).toBe('false');
  expect(form.get('public')).toBe('true');
  expect(form.has('password')).toBe(false);
});
