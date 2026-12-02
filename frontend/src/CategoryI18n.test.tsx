import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import Home from './pages/Home';
import { I18nProvider, LanguageSwitch } from './lib/i18n';
import { sampleTools } from './test-helpers';

afterEach(() => { cleanup(); localStorage.clear(); });
test('built-in categories switch language without changing filter values or tool metadata', () => {
  localStorage.setItem('cts-language', 'en');
  const tools = [
    { ...sampleTools[0], category: '服务产品' },
    { ...sampleTools[1], category: '经营分析' },
  ];
  render(<I18nProvider><Home tools={tools} loading={false} error={null} admin={false}
    onReload={vi.fn()} onOpenTool={vi.fn()} onAdmin={vi.fn()} onNavigate={vi.fn()} /><LanguageSwitch /></I18nProvider>);
  expect(screen.getAllByRole('button', { name: 'Service Products 1' }).length).toBeGreaterThan(0);
  expect(screen.getAllByRole('button', { name: 'Business Analysis 1' }).length).toBeGreaterThan(0);
  fireEvent.click(screen.getAllByRole('button', { name: 'Service Products 1' })[0]);
  expect(screen.getByText('Filtered by “Service Products”')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '电路计算器' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '结构分析' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '切换为中文' }));
  expect(screen.getByText('已按「服务产品」筛选')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: '服务产品 1' }).length).toBeGreaterThan(0);
  expect(tools.map(tool => tool.category)).toEqual(['服务产品', '经营分析']);
});
