import AdminTheme from './components/AdminTheme';
import { useI18n, I18nProvider, LanguageSwitch } from './lib/i18n';
import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { loadSession, listTools, normalizeTool, type Session, type Tool } from './lib/api';
import { toolPath } from './lib/links';
import Home from './pages/Home';
import ToolView from './pages/ToolView';
import Admin from './pages/Admin';
import Toaster from './components/Toaster';
import ShareView from './pages/ShareView';
import Account from './pages/Account';

type Route = { name: 'home' } | { name: 'tool'; id: string } | { name: 'admin' } | { name: 'account' } | { name: 'share'; token: string };

function parseRoute(): Route {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/admin' || path.startsWith('/admin/')) return { name: 'admin' };
  if (path === '/account') return { name: 'account' };
  const share = /^\/share\/([^/]+)$/.exec(path);
  if (share) return { name: 'share', token: share[1] };
  const match = /^\/(?:tools|tool)\/([^/]+)$/.exec(path);
  if (match) return { name: 'tool', id: decodeURIComponent(match[1]) };
  return { name: 'home' };
}

export default function App() { return <I18nProvider><AppContent /></I18nProvider>; }

function AppContent() {
  const {t, language} = useI18n();
  const [route, setRoute] = useState<Route>(parseRoute);
  const [session, setSession] = useState<Session>({ admin: false, csrf: '' });
  const [sessionReady, setSessionReady] = useState(false);
  const [tools, setTools] = useState<Tool[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let alive = true;
    loadSession()
      .then((next) => {
        if (alive) setSession(next);
      })
      .catch(() => {
        if (alive) setSession({ admin: false, csrf: '' });
      })
      .finally(() => {
        if (alive) setSessionReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listTools();
      setTools(data.map(normalizeTool));
    } catch (err) {
      setError((err as Error).message || t("未知错误"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (route.name !== 'share') void load();
  }, [load, route.name]);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname + window.location.search === path) return;
    window.history.pushState(null, '', path);
    setRoute(parseRoute());
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    const title = route.name === 'admin' ? t("管理控制台 · CTS 工作台") : t("CTS 工作台 · ENGINEERING WORKSPACE");
    document.title = title;
  }, [route, t]);

  return (
    <>
      {route.name === 'home' ? (
        <Home
          tools={tools}
          loading={loading}
          error={error}
          admin={session.admin}
          onReload={load}
          onOpenTool={(tool) => navigate(toolPath(tool))}
          onAdmin={() => navigate('/admin')}
          onNavigate={navigate}
          headerControls={<><button type="button" className="ghost-btn ghost-btn--sm" onClick={() => navigate('/account')}>用户入口</button><AdminTheme /><LanguageSwitch /></>}
        />
      ) : null}

      {route.name === 'tool' ? (
        loading ? (
          <div className="viewer">
            <div className="login-wrap" role="status">
              <Loader2 size={20} className="spin" />
              <span className="sr-only">{t("正在加载工具")}</span>
            </div>
          </div>
        ) : (
          <ToolView
            key={route.id}
            toolKey={route.id}
            admin={session.admin}
            sessionReady={sessionReady}
            tools={tools}
            onBack={() => navigate('/')}
            onAdmin={() => navigate('/admin')}
            headerControls={<><AdminTheme /><LanguageSwitch /></>}
          />
        )
      ) : null}

      {route.name === 'admin' ? (
        <Admin
          initialAdmin={session.admin}
          sessionReady={sessionReady}
          tools={tools}
          onReloadPublic={load}
          onSessionChange={async () => {
            const next = await loadSession().catch(() => null);
            if (next) setSession(next);
          }}
          onBack={() => navigate('/')}
          onPreview={(tool) => navigate(toolPath(tool))}
          headerControls={<><AdminTheme /><LanguageSwitch /></>}
        />
      ) : null}

      {route.name === 'account' ? (
        <Account session={session} onSessionChange={async () => { const next = await loadSession().catch(() => null); if (next) setSession(next); }} onBack={() => navigate('/')} headerControls={<><AdminTheme /><LanguageSwitch /></>} />
      ) : null}

      {route.name === 'share' ? (sessionReady && !session.csrf
        ? <main className="login-wrap"><div className="login-card"><p className="form-error" role="alert">{t("会话初始化失败，请刷新页面后再试。不会自动申请打开或消耗访问次数。")}</p></div></main>
        : <ShareView key={route.token} token={route.token} sessionReady={sessionReady} headerControls={<><AdminTheme /><LanguageSwitch /></>} />) : null}
      <Toaster />
    </>
  );
}
