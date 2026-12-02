import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import PdfViewer from './pdf/PdfViewer';
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.reject(new Error('invalid PDF')), destroy: vi.fn() }) }));
test('broken or protected PDF gives actionable failure instead of leaving the loading indicator forever', async () => {
  render(<PdfViewer />);
  expect(await screen.findByRole('alert')).toHaveTextContent('PDF 无法加载');
  expect(screen.queryByText('正在加载 PDF…')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to load PDF');
});
