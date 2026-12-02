import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });
test('switching tool-view language updates controls without requesting another ticket or changing uploaded content', async () => {
  window.history.replaceState({}, '', '/tools/a');
  const calls=mockApi(url => {
    if(url === '/api/session') return jsonResponse(200, {admin:false,csrf:'csrf'});
    if(url.endsWith('/open')) return jsonResponse(200,{url:'https://isolated.example/ticket/one'});
    return jsonResponse(200,{tools:sampleTools});
  });
  render(<App />);
  const frame=await screen.findByTitle('电路计算器 工具界面');
  fireEvent.click(screen.getByRole('button',{name:'Switch to English'}));
  expect(screen.getByRole('button',{name:'Copy link'})).toBeInTheDocument();
  expect(screen.getByTitle('电路计算器 tool interface')).toBe(frame);
  expect(frame).toHaveAttribute('src','https://isolated.example/ticket/one');
  expect(calls.filter(c=>c.url.endsWith('/open'))).toHaveLength(1);
});
test('visible password validation changes back to Chinese immediately', async () => {
  window.history.replaceState({}, '', '/share/validation');
  mockApi(url=>url==='/api/session'?jsonResponse(200,{admin:false,csrf:'csrf'}):jsonResponse(200,{title:'Original',remaining:null}));
  render(<App />);
  await screen.findByLabelText('分享密码');
  fireEvent.click(screen.getByRole('button',{name:'Switch to English'}));
  fireEvent.click(screen.getByRole('button',{name:'Verify and open'}));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the share password');
  fireEvent.click(screen.getByRole('button',{name:'切换为中文'}));
  expect(screen.getByRole('alert')).toHaveTextContent('请输入分享密码');
});
