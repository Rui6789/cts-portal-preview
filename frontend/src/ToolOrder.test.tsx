import { render, screen, fireEvent } from '@testing-library/react';
import { test, expect, vi } from 'vitest';
import Home from './pages/Home';
import { sampleTools } from './test-helpers';

test('defaults to ascending weight instead of update time, while allowing explicit date sort', () => {
  const tools = [
    { ...sampleTools[0], id: 'last', title: 'Last', sort_order: 30, updated_at: '2026-10-25' },
    { ...sampleTools[0], id: 'first', title: 'First', sort_order: -10, updated_at: '2026-01-01' },
    { ...sampleTools[0], id: 'middle', title: 'Middle', sort_order: 0, updated_at: '2026-06-01' },
  ];
  render(<Home tools={tools} loading={false} error={null} admin={false}
    onReload={vi.fn()} onOpenTool={vi.fn()} onAdmin={vi.fn()} onNavigate={vi.fn()} />);
  const titles = () => Array.from(document.querySelectorAll('.tool-card__titlerow h3')).map(n => n.textContent);
  expect(titles()).toEqual(['First', 'Middle', 'Last']);
  const sort = screen.getByRole('combobox', { name: '排序方式' });
  expect(sort).toHaveValue('weight');
  fireEvent.change(sort, { target: { value: 'updated' } });
  expect(titles()).toEqual(['Last', 'Middle', 'First']);
});
