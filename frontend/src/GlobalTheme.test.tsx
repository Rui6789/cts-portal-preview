import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import App from './App';
import { jsonResponse, mockApi, sampleTools } from './test-helpers';
test('workspace and admin retain one shared theme across navigation', async () => {
 vi.spyOn(window,'scrollTo').mockImplementation(()=>{});localStorage.clear();localStorage.setItem('cts-admin-theme','light');window.history.replaceState({},'', '/');
 mockApi(url => url==='/api/session'?jsonResponse(200,{admin:false,csrf:'csrf'}):jsonResponse(200,{tools:sampleTools}));
 render(<App />);
 expect(await screen.findByRole('button',{name:'白天'})).toHaveAttribute('aria-pressed','true');
 expect(document.documentElement).toHaveAttribute('data-admin-theme','light');
 fireEvent.click(screen.getByRole('button',{name:'黑夜'}));
 window.history.pushState({},'', '/admin');window.dispatchEvent(new PopStateEvent('popstate'));
 await screen.findByLabelText('管理员密码');
 expect(screen.getAllByRole('button',{name:'黑夜'})).toHaveLength(1);
 expect(document.documentElement).toHaveAttribute('data-admin-theme','dark');
 fireEvent.click(screen.getByRole('button',{name:'返回工作台'}));
 await waitFor(()=>expect(window.location.pathname).toBe('/'));
 expect(document.documentElement).toHaveAttribute('data-admin-theme','dark');
});
