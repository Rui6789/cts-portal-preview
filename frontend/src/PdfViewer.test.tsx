import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, test, vi, afterEach } from 'vitest';
import PdfViewer from './pdf/PdfViewer';
const mocks = vi.hoisted(() => ({ renderPage: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })), destroy: vi.fn() }));
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({
  promise: Promise.resolve({ numPages: 3, getPage: async () => ({ getViewport: ({ scale }: {scale:number}) => ({width:800*scale,height:450*scale}), render: mocks.renderPage }), destroy: mocks.destroy }), destroy: vi.fn()
}) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); Reflect.deleteProperty(document, 'fullscreenElement'); });

test('fullscreen hides toolbar and hints, keeps keyboard navigation, and restores controls on exit', async () => {
  render(<PdfViewer />);
  await screen.findByText('1 / 3');
  const viewer = screen.getByRole('img').closest('.pdf-viewer')!;
  const fullscreenElement = vi.fn((): Element | null => viewer);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: fullscreenElement });
  fireEvent(document, new Event('fullscreenchange'));
  expect(screen.queryByRole('button', { name: '全屏演示' })).not.toBeInTheDocument();
  expect(screen.queryByText(/单页浏览/)).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await screen.findByRole('img', { name: 'PDF 第 2 页' });
  fullscreenElement.mockReturnValue(null);
  fireEvent(document, new Event('fullscreenchange'));
  expect(screen.getByRole('button', { name: '全屏演示' })).toBeInTheDocument();
  expect(screen.getByText(/单页浏览/)).toBeInTheDocument();
  await act(async () => {});
});
test('single page viewer navigates with keyboard, clamps boundaries and enters fullscreen', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
  const fullscreen = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true, value: fullscreen });
  render(<PdfViewer />);
  await screen.findByText('1 / 3');
  expect(screen.getAllByRole('img')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('2 / 3');
  fireEvent.keyDown(window, { key: 'End' });
  await screen.findByText('3 / 3');
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  fireEvent.keyDown(window, { key: 'Home' });
  await screen.findByText('1 / 3');
  fireEvent.click(screen.getByRole('button', { name: '全屏演示' }));
  await waitFor(() => expect(fullscreen).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByRole('button', { name: 'Next page' })).toBeInTheDocument();
  await act(async () => {});
});
