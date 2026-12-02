import { useEffect, useState } from 'react';
import { Sun, Moon, Monitor } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import './admin-theme.css';
type Mode = 'light' | 'dark' | 'system';
export default function AdminTheme() {
 const { language } = useI18n();
 const [mode, setMode] = useState<Mode>(() => { try { const saved=localStorage.getItem('cts-admin-theme'); return saved==='light'||saved==='dark' ? saved : 'system'; } catch { return 'system'; } });
 const [systemDark, setSystemDark] = useState(() => typeof matchMedia==='function' && matchMedia('(prefers-color-scheme: dark)').matches);
 useEffect(() => {
  if (typeof matchMedia!=='function') return;
  const media=matchMedia('(prefers-color-scheme: dark)');
  const change=(event:MediaQueryListEvent) => setSystemDark(event.matches);
  setSystemDark(media.matches);media.addEventListener('change',change);
  return () => media.removeEventListener('change',change);
 },[]);
 useEffect(() => {
  document.documentElement.dataset.adminTheme = mode==='system' ? (systemDark?'dark':'light') : mode;
  try {localStorage.setItem('cts-admin-theme',mode);} catch { /* Optional storage. */ }
  return () => { delete document.documentElement.dataset.adminTheme; };
 },[mode,systemDark]);
 const choices = [{mode:'light',zh:'白天',en:'Day',Icon:Sun},{mode:'dark',zh:'黑夜',en:'Night',Icon:Moon},{mode:'system',zh:'跟随系统',en:'System',Icon:Monitor}] as const;
 return <div role="group" aria-label={language==='en'?'Interface theme':'界面主题'} className="admin-theme-switch">
  {choices.map(({mode:value,zh,en,Icon})=><button type="button" key={value} aria-pressed={mode===value} onClick={()=>setMode(value)}><Icon size={14} aria-hidden="true" />{language==='en'?en:zh}</button>)}
 </div>;
}
