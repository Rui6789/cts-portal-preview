import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import './viewer.css';
GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfViewer() {
  const [en, setEn] = useState(() => new URLSearchParams(location.search).get('lang') === 'en');
  const text = (zh: string, english: string) => en ? english : zh;
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const task = getDocument({ url: './document.pdf', enableXfa: false });
    let active = true;
    task.promise.then(doc => { if (active) setPdf(doc); }).catch(() => { if (active) { setError(true); setBusy(false); } });
    return () => { active = false; void task.destroy(); };
  }, []);
  useEffect(() => {
    const resize = () => {
      setIsFullscreen(document.fullscreenElement === container.current);
      setSize(value => value + 1);
    };
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', resize);
    return () => { window.removeEventListener('resize', resize); document.removeEventListener('fullscreenchange', resize); };
  }, []);
  useEffect(() => {
    if (!pdf) return;
    let active = true;
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    setBusy(true);
    pdf.getPage(page).then(async sheet => {
      if (!active || !canvas.current) return;
      const viewport = sheet.getViewport({ scale: 1 });
      const scale = Math.min((stage.current?.clientWidth || 960) / viewport.width, (stage.current?.clientHeight || 600) / viewport.height);
      const display = sheet.getViewport({ scale: Math.max(0.05, scale) });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const element = canvas.current;
      element.width = Math.floor(display.width * ratio); element.height = Math.floor(display.height * ratio);
      element.style.width = `${display.width}px`; element.style.height = `${display.height}px`;
      task = sheet.render({ canvas: element, viewport: display, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await task.promise;
      if (active) setBusy(false);
    }).catch(err => { if (active && err?.name !== 'RenderingCancelledException') { setError(true); setBusy(false); } });
    return () => { active = false; task?.cancel(); };
  }, [pdf, page, size]);
  const move = (delta: number) => setPage(value => Math.max(1, Math.min(pdf?.numPages || 1, value + delta)));
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || /INPUT|BUTTON|SELECT|TEXTAREA/.test((event.target as HTMLElement)?.tagName)) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); move(1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) { event.preventDefault(); move(-1); }
      if (event.key === 'Home') { event.preventDefault(); setPage(1); }
      if (event.key === 'End') { event.preventDefault(); setPage(pdf?.numPages || 1); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [pdf]);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (container.current?.requestFullscreen) await container.current.requestFullscreen();
      else setFullscreenError(true);
    } catch { setFullscreenError(true); }
  }
  return <div className="pdf-viewer" ref={container} lang={en ? 'en' : 'zh-CN'}>
    {!isFullscreen && <header className="pdf-toolbar">
      <strong>PDF</strong>
      <button disabled={!pdf || page === 1} onClick={() => move(-1)}>{text('上一页', 'Previous page')}</button>
      <output aria-live="polite">{pdf ? `${page} / ${pdf.numPages}` : '—'}</output>
      <button disabled={!pdf || page === pdf.numPages} onClick={() => move(1)}>{text('下一页', 'Next page')}</button>
      <button onClick={fullscreen}>{text('全屏演示', 'Fullscreen presentation')}</button>
      <button aria-label={en ? '切换为中文' : 'Switch to English'} onClick={() => setEn(value => !value)}>{en ? '中文' : 'English'}</button>
    </header>}
    <div className="pdf-stage" ref={stage} aria-busy={busy}>
      <canvas ref={canvas} role="img" aria-label={text(`PDF 第 ${page} 页`, `PDF page ${page}`)} hidden={error} />
      {busy && !error && <span className="pdf-status" role="status">{text('正在加载 PDF…', 'Loading PDF…')}</span>}
      {error && <p role="alert">{text('PDF 无法加载，可能已过期、损坏或需要密码，请重新打开或上传未加密 PDF。', 'Unable to load PDF. Access may have expired, or the file may be damaged or password-protected. Reopen it or upload an unencrypted PDF.')}</p>}
    </div>
    {!isFullscreen && <footer>{fullscreenError ? <span role="alert">{text('浏览器未允许全屏，请使用工作台全屏或新标签页打开。', 'Fullscreen unavailable. Use the workspace fullscreen mode or open in a new tab.')}</span> : text('单页浏览 · ← → / PageUp / PageDown 翻页 · Home / End 首尾页 · Esc 退出全屏', 'Single page · Arrow keys / PageUp / PageDown to navigate · Home / End · Esc to exit fullscreen')}</footer>}
  </div>;
}
