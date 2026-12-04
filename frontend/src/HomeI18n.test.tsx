import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import Home from './pages/Home';
import ToolCard from './components/ToolCard';
import { pushToast } from './lib/toast';

vi.mock('./lib/toast', () => ({ pushToast: vi.fn() }));
import translations from './lib/home-translations';
import { sampleTools } from './test-helpers';

const locale = vi.hoisted(() => ({ language: 'en' }));
vi.mock('./lib/i18n', () => ({
  useI18n: () => ({
    language: locale.language,
    t: (source: string, values?: Record<string, string | number>) => {
      const text = locale.language === 'en' ? translations[source] || source : source;
      return text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? `{${key}}`));
    },
  }),
}));

beforeEach(() => { localStorage.clear(); locale.language = 'en'; });
afterEach(cleanup);

function home() {
  return <Home tools={sampleTools} loading={false} error={null} admin={false}
    onReload={vi.fn()} onOpenTool={vi.fn()} onAdmin={vi.fn()} onNavigate={vi.fn()} />;
}

test('English workspace translates navigation, controls and counts without translating tool metadata', () => {
  render(home());
  expect(screen.getByRole('heading', { level: 1, name: /CTS Workspace/ })).toBeInTheDocument();
  expect(screen.getByRole('complementary', { name: 'Tool library navigation' })).toBeInTheDocument();
  expect(screen.getByRole('searchbox', { name: 'Search tools' })).toHaveAttribute('placeholder', 'Search tools, categories or tags');
  expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeInTheDocument();
  expect(screen.getByText('2 tools')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '电路计算器' })).toBeInTheDocument();
  expect(screen.getByText('计算电路参数')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: '电气设计 1' })[0]);
  expect(screen.getByText('Filtered by “电气设计”')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
  expect(screen.getByText('No matching tools found')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
});


test('tool cards translate accessibility, protection and missing descriptions and localize dates', () => {
  const tool = { ...sampleTools[1], description: '', updated_at: '2026-10-05T12:00:00Z' };
  const props = { tool, index: 0, favorite: false, onToggleFavorite: vi.fn(), onOpen: vi.fn() };
  const { rerender } = render(<ToolCard {...props} />);
  expect(screen.getByRole('button', { name: 'Favorite 结构分析' })).toBeInTheDocument();
  expect(screen.getByTitle('Access password required')).toHaveTextContent('Protected');
  expect(screen.getByText('No description provided for this product yet.')).toBeInTheDocument();
  expect(screen.getByText(`v1 · ${new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit' }).format(new Date(tool.updated_at))}`)).toBeInTheDocument();
  locale.language = 'zh';
  rerender(<ToolCard {...props} favorite />);
  expect(screen.getByRole('button', { name: '取消收藏 结构分析' })).toBeInTheDocument();
  expect(screen.getByTitle('需要访问密码')).toHaveTextContent('受保护');
  expect(screen.getByText(`v1 · ${new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' }).format(new Date(tool.updated_at))}`)).toBeInTheDocument();
});


test('favorite notifications interpolate original titles in the selected language', () => {
  render(home());
  fireEvent.click(screen.getByRole('button', { name: 'Favorite 电路计算器' }));
  expect(pushToast).toHaveBeenLastCalledWith('Added “电路计算器” to favorites', 'info');
  fireEvent.click(screen.getByRole('button', { name: 'Remove 电路计算器 from favorites' }));
  expect(pushToast).toHaveBeenLastCalledWith('Removed “电路计算器” from favorites', 'info');
});

test('English workspace handles empty favorites, recent history, loading and errors', () => {
  const { rerender } = render(home());
  fireEvent.click(screen.getByRole('button', { name: 'Favorites 0' }));
  expect(screen.getByText('No favorite tools yet')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Recently used 0' }));
  expect(screen.getByText('No recently used tools yet')).toBeInTheDocument();
  const props = { tools: [], loading: false, error: null, admin: true,
    onReload: vi.fn(), onOpenTool: vi.fn(), onAdmin: vi.fn(), onNavigate: vi.fn() };
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  rerender(<Home {...props} />);
  expect(screen.getByText('The product library is empty')).toBeInTheDocument();
  expect(screen.getByText('No categories yet')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Upload a tool' })).toBeInTheDocument();
  rerender(<Home {...props} loading />);
  expect(screen.getByLabelText('Loading tools')).toHaveAttribute('aria-busy', 'true');
  rerender(<Home {...props} error="Server unavailable" />);
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to load tools right now');
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(props.onReload).toHaveBeenCalledOnce();
});

test('switching language rerenders Chinese UI while preserving the search query', () => {
  const { rerender } = render(home());
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '电路' } });
  locale.language = 'zh';
  rerender(home());
  expect(screen.getByRole('heading', { level: 1, name: /CTS 工作台/ })).toBeInTheDocument();
  expect(screen.getByRole('searchbox', { name: '搜索工具' })).toHaveValue('电路');
  expect(screen.getByText('共 1 个工具')).toBeInTheDocument();
});
