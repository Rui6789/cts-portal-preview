import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import Admin from './pages/Admin';
import SharesDialog from './components/SharesDialog';
import { I18nProvider } from './lib/i18n';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });
function admin(loggedIn = true) {
  return <Admin initialAdmin={loggedIn} sessionReady tools={sampleTools} onReloadPublic={() => {}} onBack={() => {}} onPreview={() => {}} />;
}
function english(ui: React.ReactNode) {
  localStorage.setItem('cts-language', 'en');
  return render(<I18nProvider>{ui}</I18nProvider>);
}
test('English admin login translates labels and validation', async () => {
  english(admin(false));
  expect(screen.getByRole('heading', { name: 'Admin console' })).toBeInTheDocument();
  expect(screen.getByLabelText('Admin password')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in to console' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the admin password');
});

test('English tools, editor, audit and security translate without changing metadata', async () => {
  mockApi(url => url === '/api/admin/audit' ? jsonResponse(200, { events: [{ action: 'create', target: '原始元数据', actor: '原始用户' }] }) : jsonResponse(200, { tools: [sampleTools[0]] }));
  english(admin());
  fireEvent.click(await screen.findByRole('button', { name: 'Edit 电路计算器' }));
  expect(screen.getByLabelText('Tool name')).toHaveValue('电路计算器');
  expect(screen.getByRole('group', { name: 'Publication status' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Audit log' }));
  expect(await screen.findByText('Upload tool')).toBeInTheDocument();
  expect(screen.getByText('原始元数据')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Account security' }));
  fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the current password');
});
test('English sharing keeps zero unlimited and interpolates finite quota and revoke labels', async () => {
  const share = { id: 'one', max_visits: 0, remaining: null, used: 12, revoked: false, created_at: '2026-01-01' };
  const calls = mockApi((url, init) => init.method === 'POST' ? jsonResponse(200, { share, url: '/share/token' }) : jsonResponse(200, { shares: [{ ...share, id: 'two', max_visits: 5, remaining: 3, used: 2 }] }));
  english(<SharesDialog tool={sampleTools[0]} onClose={() => {}} />);
  expect(await screen.findByText('Remaining 3 / 5 · Used 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Create share' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/(?:Share password must be at least|The separate share password must contain at least) 8 characters/);
  fireEvent.change(screen.getByLabelText(/^(?:Independent|Separate) share password$/), { target: { value: 'password123' } });
  fireEvent.change(screen.getByLabelText('Maximum visits'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create share' }));
  expect(await screen.findByText('Never expires (unlimited visits) · Used 12')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Revoke share one' })).toBeInTheDocument();
  expect(JSON.parse(String(calls.find(c => c.init.method === 'POST')?.init.body)).max_visits).toBe(0);
});
test('Chinese preference retains original labels', () => {
  localStorage.setItem('cts-language', 'zh');
  render(<I18nProvider>{admin(false)}</I18nProvider>);
  expect(screen.getByLabelText('管理员密码')).toBeInTheDocument();
});
