import { categoryLabel } from '../lib/category-label';
import { useI18n } from '../lib/i18n';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { ApiError, api, normalizeTool, type Tool } from '../lib/api';
import { pushRecent } from '../lib/storage';
import { pushToast } from '../lib/toast';
import { toolPath } from '../lib/links';
import Dialog from '../components/Dialog';

const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals';

type Props = {
  toolKey: string;
  admin: boolean;
  sessionReady: boolean;
  tools: Tool[];
  onBack: () => void;
  onAdmin: () => void;
  headerControls?: ReactNode;
};

export default function ToolView({ toolKey, admin, sessionReady, tools, onBack, onAdmin, headerControls }: Props) {
  const matches = (tool: Tool) => String(tool.id) === toolKey || tool.slug === toolKey;
  const initial = tools.find(matches);
  const [tool, setTool] = useState<Tool | undefined>(initial);
  const {t, language} = useI18n();
  const [status, setStatus] = useState<'loading' | 'ready' | 'documents' | 'locked' | 'error'>('loading');
  const [error, setError] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const [pwOpen, setPwOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [pwError, setPwError] = useState('');
  const [busy, setBusy] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [documents, setDocuments] = useState<Array<{id:string;name:string;url:string}>>([]);
  const [documentsLoaded, setDocumentsLoaded] = useState(false);
  const [resolved, setResolved] = useState(!admin || Boolean(initial));
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTool(initial);
  }, [initial]);

  /** Admin can preview drafts, which are not part of the public tool list. */
  useEffect(() => {
    if (initial || !admin) {
      setResolved(true);
      return;
    }
    let alive = true;
    setResolved(false);
    api<{ tools?: Tool[] }>('/api/admin/tools')
      .then((data) => {
        if (!alive) return;
        const found = (data.tools || []).map(normalizeTool).find((item) => String(item.id) === toolKey || item.slug === toolKey);
        if (found) setTool(found);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setResolved(true);
      });
    return () => {
      alive = false;
    };
  }, [admin, toolKey, initial]);

  /** The open API is id-based; a slug deep link is resolved against the loaded tool. */
  const toolId = tool ? String(tool.id) : toolKey;

  const requestTicket = useCallback(async (): Promise<string> => {
    const data = await api<{ url?: string }>(`/api/tools/${encodeURIComponent(toolId)}/open`, { method: 'POST' });
    if (!data?.url) throw new ApiError(502, t("服务未返回工具地址"));
    return data.url;
  }, [toolId]);

  const openTicket = useCallback(async () => {
    setStatus('loading');
    setError('');
    setFrameLoaded(false);
    try {
      const next = await requestTicket();
      setUrl(next);
      setFrameKey((key) => key + 1);
      setStatus('ready');
      pushRecent(toolId);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setStatus('locked');
        setPwError('');
        setPwOpen(true);
      } else {
        setStatus('error');
        setError(
          err instanceof ApiError && err.status === 404
            ? t("工具不存在，或尚未发布。")
            : err instanceof Error
              ? err.message
              : t("打开工具失败，请稍后重试"),
        );
      }
    }
  }, [requestTicket, toolId]);

  useEffect(() => {
    if (!sessionReady || !resolved) return;
    if (tool?.has_app === false) {
      setUrl(null);
      setStatus('documents');
      pushRecent(toolId);
      return;
    }
    void openTicket();
  }, [openTicket, sessionReady, resolved, tool?.has_app, toolId]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    if (!url) return;
    // Some browsers never fire load for sandboxed/blocked frames; don't trap the user behind the overlay.
    const timer = window.setTimeout(() => setFrameLoaded(true), 8000);
    return () => window.clearTimeout(timer);
  }, [url, frameKey]);

  useEffect(() => {
    if (!tool || !tool.published) {
      setDocuments([]);
      setDocumentsLoaded(true);
      return;
    }
    let alive = true;
    setDocumentsLoaded(false);
    api<{documents:Array<{id:string;name:string;url:string}>}>(`/api/tools/${encodeURIComponent(String(tool.id))}/documents`)
      .then((data) => {
        if (alive) setDocuments(data.documents || []);
      })
      .catch(() => {
        if (alive) setDocuments([]);
      })
      .finally(() => {
        if (alive) setDocumentsLoaded(true);
      });
    return () => { alive = false; };
  }, [tool?.id, tool?.published]);

  useEffect(() => {
    if (tool) document.title = t("{title} · CTS 工作台", { title: tool.title });
  }, [tool, language]);

  async function handleUnlock(event: React.FormEvent) {
    event.preventDefault();
    if (!password) {
      setPwError(t("请输入访问密码"));
      return;
    }
    setBusy(true);
    setPwError('');
    try {
      await api(`/api/tools/${encodeURIComponent(toolId)}/unlock`, { method: 'POST', json: { password } });
      const next = await requestTicket();
      setUrl(next);
      setFrameKey((key) => key + 1);
      setFrameLoaded(false);
      setStatus('ready');
      setPassword('');
      setPwOpen(false);
      pushRecent(toolId);
      pushToast(t("已验证访问密码"));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 401)) {
        setPwError(t("密码不正确，请重新输入"));
      } else if (err instanceof ApiError && err.status === 429) {
        setPwError(t("尝试次数过多，请稍后再试"));
      } else {
        setPwError(err instanceof Error ? err.message : t("解锁失败，请稍后重试"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleNewTab() {
    // Reserve a same-origin blank window while user activation is still live.
    // Sever its opener before navigating any untrusted tool content into it.
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      pushToast(t("新标签页被浏览器拦截，请允许弹出窗口后重试"), 'error');
      return;
    }
    popup.opener = null;
    setBusy(true);
    try {
      const ticket = await requestTicket();
      if (!popup.closed) popup.location.replace(ticket);
    } catch (err) {
      popup.close();
      if (err instanceof ApiError && err.status === 403) {
        setStatus('locked');
        setPwError('');
        setPwOpen(true);
      } else {
        pushToast(err instanceof Error ? err.message : t("获取新标签页地址失败"), 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    const path = tool ? toolPath(tool) : `/tools/${encodeURIComponent(toolId)}`;
    const link = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(link);
      pushToast(t("链接已复制"));
    } catch {
      const area = document.createElement('textarea');
      area.value = link;
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        pushToast(t("链接已复制"));
      } catch {
        pushToast(t("复制失败，请手动复制地址栏链接"), 'error');
      }
      area.remove();
    }
  }

  async function handleFullscreen() {
    const node = stageRef.current;
    if (!node) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await node.requestFullscreen();
    } catch {
      pushToast(t("当前浏览器未允许全屏"), 'error');
    }
  }

  const title = tool?.title || t("工具预览");
  const isDraft = tool ? !tool.published : false;

  return (
    <div className="viewer">
      <header className="viewer__bar viewer__bar--aligned">
        <button type="button" className="icon-btn" onClick={onBack} aria-label={t("返回工具库")}>
          <ArrowLeft size={16} />
        </button>
        <div className="viewer__identity">
          <span className="viewer__logo" aria-hidden="true">
            <Wrench size={15} />
          </span>
          <div className="viewer__titles">
            <h1>{title}</h1>
            <p>
              {tool?.category ? categoryLabel(tool.category, t) : 'CTS TOOL'}
              {tool?.version ? ` · v${tool.version}` : ''}
              {isDraft ? t(" · 草稿预览") : ''}
            </p>
          </div>
          {tool?.protected ? (
            <span className="badge badge--lock">
              <Lock size={10} /> {t("受保护")}</span>
          ) : null}
          {isDraft ? <span className="badge badge--draft">{t("草稿")}</span> : null}
        </div>
        <div className="viewer__actions">
          <button type="button" className="ghost-btn" onClick={handleCopy}>
            <Copy size={14} /> <span className="btn-label">{t("复制链接")}</span>
          </button>
          {tool?.has_app !== false ? <>
            <button type="button" className="ghost-btn" onClick={handleFullscreen}>
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span className="btn-label">{isFullscreen ? t("退出全屏") : t("全屏")}</span>
            </button>
            <button type="button" className="ghost-btn" onClick={handleNewTab} disabled={busy} aria-label={t("在新标签打开")}>
              <ExternalLink size={14} /> <span className="btn-label">{t("新标签打开")}</span>
            </button>
          </> : null}
          {headerControls}
        </div>
      </header>

      {status === 'documents' ? (
        <main className="product-detail">
          <section className="product-detail__intro">
            <span className="product-detail__icon"><FileText size={24} /></span>
            <div>
              <p className="eyebrow">PRODUCT DOCUMENTATION</p>
              <h2>{title}</h2>
              <p>{tool?.description || t('该产品暂未填写说明。')}</p>
            </div>
          </section>
          <section className="product-documents" aria-label={t('产品文档')}>
            <div className="product-documents__head">
              <div>
                <h2>{t('产品文档')}</h2>
                <p>{t('选择文件即可下载到本机。')}</p>
              </div>
              {documentsLoaded ? <span>{documents.length}</span> : <Loader2 size={16} className="spin" />}
            </div>
            {documentsLoaded && documents.length === 0 ? (
              <div className="state"><FileText size={26} /><h3>{t('暂无可下载文档')}</h3></div>
            ) : (
              <div className="product-documents__list">
                {documents.map((doc) => (
                  <a key={doc.id} href={doc.url} target="_blank" rel="noreferrer">
                    <FileText size={18} />
                    <span>{doc.name}</span>
                    <ExternalLink size={14} />
                  </a>
                ))}
              </div>
            )}
          </section>
        </main>
      ) : <>
        <div className="viewer__stage">
          <div className="viewer__frame-wrap" ref={stageRef}>
          {url ? (
            <iframe
              key={frameKey}
              src={url}
              title={t("{title} 工具界面", { title: title })}
              sandbox={SANDBOX}
              allow="fullscreen"
              referrerPolicy="no-referrer"
              onLoad={() => setFrameLoaded(true)}
            />
          ) : null}

          {status === 'loading' || (status === 'ready' && !frameLoaded) ? (
            <div className="viewer__overlay" role="status">
              <Loader2 size={22} className="spin" />
              <h2>{t("正在准备安全沙箱")}</h2>
              <p>{t("正在申请一次性访问票据，工具将在隔离环境中加载。")}</p>
            </div>
          ) : null}

          {status === 'locked' && !pwOpen ? (
            <div className="viewer__overlay">
              <Lock size={22} />
              <h2>{t("该工具受访问密码保护")}</h2>
              <p>{t("输入管理员提供的访问密码后即可打开。密码仅用于本次访问验证，不会保存在浏览器中。")}</p>
              <button type="button" className="primary-btn" onClick={() => setPwOpen(true)}>
                {t("输入访问密码")}</button>
            </div>
          ) : null}

          {status === 'error' ? (
            <div className="viewer__overlay" role="alert">
              <ShieldAlert size={22} />
              <h2>{t("无法打开该工具")}</h2>
              <p>{t(error)}</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button type="button" className="ghost-btn" onClick={() => void openTicket()}>
                  {t("重试")}</button>
                <button type="button" className="ghost-btn" onClick={onBack}>
                  {t("返回工具库")}</button>
                {admin ? (
                  <button type="button" className="ghost-btn" onClick={onAdmin}>
                    {t("进入控制台")}</button>
                ) : null}
              </div>
              <span className="viewer__hint">TICKET · SINGLE USE · SANDBOXED ORIGIN</span>
            </div>
          ) : null}
        </div>
      </div>
      {documents.length ? <section className="page" style={{paddingTop:18,paddingBottom:24}} aria-label="配套文档">
        <h2 style={{fontSize:16,marginBottom:10}}>配套文档</h2>
        <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>{documents.map(doc=><a key={doc.id} className="ghost-btn" href={doc.url} target="_blank" rel="noreferrer"><FileText size={14}/>{doc.name}</a>)}</div>
      </section> : null}
      </>}

      <Dialog
        open={pwOpen}
        title={t("访问密码")}
        description={t("此工具由管理员设置了独立访问密码。验证通过后，系统会重新签发一次性访问票据。")}
        onClose={() => setPwOpen(false)}
      >
        <form onSubmit={handleUnlock} id="unlock-form">
          <div className="field">
            <label htmlFor="tool-password">{t("访问密码")}</label>
            <input
              id="tool-password"
              className="input"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t("请输入访问密码")}
              aria-invalid={Boolean(pwError)}
              aria-describedby={pwError ? 'unlock-error' : undefined}
            />
            <span className="pw-hint">{t("密码在本次会话内仅用于换取访问票据。")}</span>
          </div>
          {pwError ? (
            <p className="form-error" id="unlock-error" role="alert">
              {t(pwError)}
            </p>
          ) : null}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 9, marginTop: 20 }}>
          <button type="button" className="ghost-btn" onClick={() => setPwOpen(false)}>
            {t("取消")}</button>
          <button type="submit" form="unlock-form" className="primary-btn" disabled={busy}>
            {busy ? t("验证中…") : t("解锁并打开")}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
