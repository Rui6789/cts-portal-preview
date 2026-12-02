import { categoryLabel } from '../lib/category-label';
import { useI18n } from '../lib/i18n';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileCode2,
  History,
  KeyRound,
  Layers,
  ListChecks,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  ApiError,
  api,
  loadSession,
  normalizeTool,
  refreshSession,
  type AuditEvent,
  type Tool,
  type ToolVersion,
} from '../lib/api';
import { pushToast } from '../lib/toast';
import Dialog from '../components/Dialog';
import SharesDialog from '../components/SharesDialog';

const ICON_MARKERS: Record<string, string> = {
  circuit: '⚡', structure: '🏗', flow: '📊', chip: '▦', chart: '▥', code: '⌘', business: '💼',
};

const MAX_BYTES = 20 * 1024 * 1024;

type Tab = 'tools' | 'audit' | 'security' | 'users';

type EditorState = { mode: 'create' } | { mode: 'edit'; tool: Tool } | null;

type Draft = {
  file: File | null;
  title: string;
  description: string;
  category: string;
  tags: string;
  icon: string;
  sortOrder: string;
  published: boolean;
  protected: boolean;
  password: string;
};

function emptyDraft(seedOrder: number, category: string): Draft {
  return {
    file: null,
    title: '',
    description: '',
    category,
    tags: '',
    icon: '',
    sortOrder: String(seedOrder),
    published: false,
    protected: false,
    password: '',
  };
}

function draftFromTool(tool: Tool): Draft {
  return {
    file: null,
    title: tool.title,
    description: tool.description || '',
    category: tool.category || '',
    tags: (tool.tags || []).join(', '),
    icon: tool.icon || '',
    sortOrder: String(tool.sort_order ?? 0),
    published: Boolean(tool.published),
    protected: Boolean(tool.protected),
    password: '',
  };
}

function parseTags(value: string): string[] {
  return value
    .split(/[,，、\n]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function formatBytes(bytes: unknown): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(value: unknown, language: 'zh' | 'en'): string {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 19);
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function versionOf(item: ToolVersion, index: number): string {
  const value = item.version ?? item.version_no ?? item.number ?? index + 1;
  return String(value);
}

export default function Admin({
  initialAdmin,
  sessionReady,
  tools,
  onReloadPublic,
  onSessionChange,
  onBack,
  onPreview,
  headerControls,
}: {
  initialAdmin: boolean;
  sessionReady: boolean;
  tools: Tool[];
  onReloadPublic: () => Promise<void> | void;
  onSessionChange?: () => void | Promise<void>;
  onBack: () => void;
  onPreview: (tool: Tool) => void;
  headerControls?: ReactNode;
}) {
  const { t, language } = useI18n();
  const [admin, setAdmin] = useState(initialAdmin);
  const [tab, setTab] = useState<Tab>('tools');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [adminTools, setAdminTools] = useState<Tool[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<EditorState>(null);
  const [shareTool, setShareTool] = useState<Tool | null>(null);
  const [versionsTool, setVersionsTool] = useState<Tool | null>(null);
  const [deleteTool, setDeleteTool] = useState<Tool | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setAdmin(initialAdmin);
  }, [initialAdmin]);

  const categories = useMemo(() => {
    const source = adminTools.length ? adminTools : tools;
    return [...new Set(source.map((tool) => tool.category).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, language === 'en' ? 'en' : 'zh-Hans-CN'),
    );
  }, [adminTools, tools, language]);

  const loadAdminTools = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await api<{ tools?: Tool[] }>('/api/admin/tools');
      setAdminTools((data.tools || []).map(normalizeTool));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAdmin(false);
        pushToast("登录已过期，请重新登录", 'error');
        return;
      }
      setLoadError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sessionReady && admin) void loadAdminTools();
  }, [sessionReady, admin, loadAdminTools]);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    if (!password) {
      setLoginError("请输入管理员密码");
      return;
    }
    setLoggingIn(true);
    setLoginError('');
    try {
      await api('/api/admin/login', { method: 'POST', json: { password } });
      const session = await refreshSession();
      if (!session.admin) {
        setLoginError("登录状态未生效，请检查服务端配置");
        return;
      }
      setAdmin(true);
      setPassword('');
      onSessionChange?.();
      pushToast("已登录管理控制台");
    } catch (err) {
      setLoginError(
        err instanceof ApiError && err.status === 429
          ? "登录尝试过于频繁，请稍后再试"
          : err instanceof Error
            ? err.message
            : "登录失败",
      );
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    try {
      await api('/api/admin/logout', { method: 'POST' });
    } catch {
      /* session may already be gone */
    }
    await refreshSession();
    setAdmin(false);
    setAdminTools([]);
    onSessionChange?.();
    pushToast("已退出登录", 'info');
  }

  /** CSRF tokens can rotate after privileged mutations: refresh, then reload both views. */
  const afterMutation = useCallback(
    async (message: string) => {
      await refreshSession();
      await Promise.all([loadAdminTools(), Promise.resolve(onReloadPublic())]);
      pushToast(message);
    },
    [loadAdminTools, onReloadPublic],
  );

  async function moveTool(tool: Tool, direction: -1 | 1) {
    const sorted = [...adminTools].sort(
      (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'zh-Hans-CN'),
    );
    const index = sorted.findIndex((item) => String(item.id) === String(tool.id));
    const neighbor = sorted[index + direction];
    if (!neighbor) return;
    const a = Number(tool.sort_order ?? index);
    const b = Number(neighbor.sort_order ?? index + direction);
    const toolOrder = a === b ? b + direction : b;
    const neighborOrder = a === b ? b : a;
    try {
      await patchOrder(tool.id, toolOrder);
      await patchOrder(neighbor.id, neighborOrder);
      await afterMutation("排序已更新");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "排序更新失败", 'error');
    }
  }

  async function patchOrder(id: string | number, order: number) {
    const form = new FormData();
    form.append('sort_order', String(order));
    await api(`/api/admin/tools/${encodeURIComponent(String(id))}`, { method: 'PATCH', body: form });
  }

  async function handleDelete() {
    if (!deleteTool) return;
    setDeleting(true);
    try {
      await api(`/api/admin/tools/${encodeURIComponent(String(deleteTool.id))}`, { method: 'DELETE' });
      setDeleteTool(null);
      await afterMutation("工具已删除");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "删除失败", 'error');
    } finally {
      setDeleting(false);
    }
  }

  if (!sessionReady) {
    return (
      <div className="viewer">
        <div className="login-wrap" role="status">
          <Loader2 size={20} className="spin" />
          <span className="sr-only">{t("正在检查登录状态")}</span>
        </div>
      </div>
    );
  }

  if (!admin) {
    return (
      <div className="viewer">
        <header className="topbar topbar--workspace">
          <button type="button" className="ghost-btn ghost-btn--sm" onClick={onBack}>
            {t("返回工作台")}
          </button>
          <div className="topbar__right">
            <span className="env-badge">{t("安全区域")}</span>
            {headerControls}
          </div>
        </header>
        <main className="login-wrap">
          <div className="login-card">
            <div className="login-card__icon">
              <ShieldCheck size={20} />
            </div>
            <h1>{t("管理控制台")}</h1>
            <p>{t("此区域仅限管理员访问。登录后可上传、发布与回滚 PDF、HTML 或 ZIP 工具。")}</p>
            <form onSubmit={handleLogin}>
              <div className="field">
                <label htmlFor="admin-password">{t("管理员密码")}</label>
                <input
                  id="admin-password"
                  type="password"
                  className="input input--code"
                  value={password}
                  autoComplete="current-password"
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  aria-invalid={Boolean(loginError)}
                />
              </div>
              {loginError ? (
                <p className="form-error" role="alert">
                  <AlertTriangle size={14} /> {t(loginError)}
                </p>
              ) : null}
              <button type="submit" className="primary-btn" style={{ width: '100%', marginTop: 18 }} disabled={loggingIn}>
                {loggingIn ? <Loader2 size={15} className="spin" /> : <KeyRound size={15} />}
                {t("登录控制台")}</button>
            </form>
            <p className="field__hint" style={{ marginTop: 16 }}>
              {t("连续失败的登录尝试会被服务端记录到审计日志。")}
            </p>
          </div>
        </main>
      </div>
    );
  }

  const sortedTools = [...adminTools].sort(
    (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'zh-Hans-CN'),
  );
  const nextOrder = sortedTools.reduce((max, tool) => Math.max(max, Number(tool.sort_order ?? 0)), 0) + 10;

  return (
    <div className="shell shell--full">
      <div className="shell__main">
        <header className="topbar topbar--workspace">
          <div className="topbar__left">
            <nav className="crumbs" aria-label={t("面包屑")}>
              <button type="button" onClick={onBack}>
                {t("工作台")}
              </button>
              <span aria-hidden="true">/</span>
              <strong>{t("管理控制台")}</strong>
            </nav>
          </div>
          <div className="topbar__right">
            
            <span className="env-badge">
              <span className="pulse-dot" aria-hidden="true" /> {t("管理员会话")}
            </span>
            <button type="button" className="ghost-btn ghost-btn--sm" onClick={onBack}>
              {t("返回工具库")}
            </button>
            <button type="button" className="ghost-btn ghost-btn--sm" onClick={handleLogout}>
              <LogOut size={14} /> {t("退出登录")}
            </button>
            {headerControls}
          </div>
        </header>

        <main className="page admin-page">
          <div className="admin-head">
            <div>
              <h1>{t("管理控制台")}</h1>
              <p>{t("维护 PDF、HTML 或 ZIP 工具的上传、发布状态、访问保护与历史版本。")}</p>
            </div>
            <div className="admin-head__actions">
              <button type="button" className="ghost-btn" onClick={() => void loadAdminTools()} disabled={loading}>
                <RefreshCw size={14} className={loading ? 'spin' : undefined} /> {t("刷新")}
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={() => setEditor({ mode: 'create' })}
              >
                <Plus size={15} /> {t("上传新工具")}
              </button>
            </div>
          </div>

          <div className="admin-tabs" role="tablist" aria-label={t("控制台分区")}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'tools'}
              className={`admin-tab${tab === 'tools' ? ' is-active' : ''}`}
              onClick={() => setTab('tools')}
            >
              <Layers size={14} /> {t("工具管理")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'audit'}
              className={`admin-tab${tab === 'audit' ? ' is-active' : ''}`}
              onClick={() => setTab('audit')}
            >
              <ListChecks size={14} /> {t("审计日志")}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'users'} className={`admin-tab${tab === 'users' ? ' is-active' : ''}`} onClick={() => setTab('users')}><Users size={14}/> 用户与审核</button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'security'}
              className={`admin-tab${tab === 'security' ? ' is-active' : ''}`}
              onClick={() => setTab('security')}
            >
              <KeyRound size={14} /> {t("账户安全")}
            </button>
          </div>

          {tab === 'tools' ? (
            <section className="panel" aria-label={t("工具管理")}>
              <div className="panel__head">
                <div>
                  <h2>{t("已上传工具")}</h2>
                  <p>{t("草稿不会出现在公开工具库中，可通过「预览」以管理员身份打开。")}</p>
                </div>
                <span className="badge">{t("{count} 个工具", { count: sortedTools.length })}</span>
              </div>
              {loading ? (
                <div className="panel__body" role="status" style={{ color: '#7b8794', fontSize: 12 }}>
                  <Loader2 size={14} className="spin" /> {t("正在加载…")}
                </div>
              ) : loadError ? (
                <div className="panel__body">
                  <p className="form-error" role="alert">
                    <AlertTriangle size={14} /> {t(loadError)}
                  </p>
                  <button type="button" className="ghost-btn" onClick={() => void loadAdminTools()}>
                    {t("重试")}
                  </button>
                </div>
              ) : sortedTools.length === 0 ? (
                <div className="state" style={{ border: 0, background: 'none' }}>
                  <FileCode2 size={26} />
                  <h3>{t("还没有上传任何工具")}</h3>
                  <p>{t("上传一个不超过 20MB 的 PDF、HTML 文件或静态站点 ZIP 包，填写说明后即可保存为草稿或直接发布。")}</p>
                  <button type="button" className="primary-btn" onClick={() => setEditor({ mode: 'create' })}>
                    <Upload size={15} /> {t("上传第一个工具")}
                  </button>
                </div>
              ) : (
                <table className="tool-table">
                  <thead>
                    <tr>
                      <th>{t("工具")}</th>
                      <th>{t("分类")}</th>
                      <th>{t("状态")}</th>
                      <th>{t("排序")}</th>
                      <th>{t("版本")}</th>
                      <th style={{ textAlign: 'right' }}>{t("操作")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedTools.map((tool, index) => (
                      <tr key={String(tool.id)}>
                        <td data-label={t("工具")}>
                          <div className="tool-table__title">
                            <span className="tool-table__ic" aria-hidden="true">
                              {ICON_MARKERS[tool.icon || ''] || tool.icon || Array.from(tool.title)[0]}
                            </span>
                            <div>
                              <strong>{tool.title}</strong>
                              <span>/{tool.slug || tool.id}</span>
                            </div>
                          </div>
                        </td>
                        <td data-label={t("分类")}>{categoryLabel(tool.category, t)}</td>
                        <td data-label={t("状态")}>
                          <span className={`badge ${tool.published ? 'badge--live' : 'badge--draft'}`}>
                            {tool.published ? <CheckCircle2 size={10} /> : null}
                            {tool.published ? t("已发布") : t("草稿")}
                          </span>{' '}
                          {tool.protected ? (
                            <span className="badge badge--lock">
                              <Lock size={10} /> {t("密码")}
                            </span>
                          ) : null}
                        </td>
                        <td data-label={t("排序")}>
                          <span className="tool-table__order">
                            <button
                              type="button"
                              className="rowbtn"
                              aria-label={t("上移 {title}", { title: tool.title })}
                              disabled={index === 0}
                              onClick={() => void moveTool(tool, -1)}
                            >
                              <ChevronUp size={14} />
                            </button>
                            <em>{tool.sort_order ?? index}</em>
                            <button
                              type="button"
                              className="rowbtn"
                              aria-label={t("下移 {title}", { title: tool.title })}
                              disabled={index === sortedTools.length - 1}
                              onClick={() => void moveTool(tool, 1)}
                            >
                              <ChevronDown size={14} />
                            </button>
                          </span>
                        </td>
                        <td data-label={t("版本")}>
                          <span className="badge">v{tool.version ?? 1}</span>
                        </td>
                        <td data-label={t("操作")}>
                          <div className="tool-table__actions">
                            <button type="button" className="ghost-btn ghost-btn--sm" aria-label={t("分享 {title}", { title: tool.title })} onClick={() => setShareTool(tool)}>{t("分享")}</button>
                            <button type="button" className="rowbtn" aria-label={t("预览 {title}", { title: tool.title })} onClick={() => onPreview(tool)}>
                              <Eye size={14} />
                            </button>
                            <button
                              type="button"
                              className="rowbtn"
                              aria-label={t("编辑 {title}", { title: tool.title })}
                              onClick={() => setEditor({ mode: 'edit', tool })}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              className="rowbtn"
                              aria-label={t("版本历史 {title}", { title: tool.title })}
                              onClick={() => setVersionsTool(tool)}
                            >
                              <History size={14} />
                            </button>
                            <button
                              type="button"
                              className="rowbtn rowbtn--danger"
                              aria-label={t("删除 {title}", { title: tool.title })}
                              onClick={() => setDeleteTool(tool)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          ) : null}

          {tab === 'audit' ? <AuditPanel /> : null}
          {tab === 'users' ? <UsersReviewPanel /> : null}
          {tab === 'security' ? (
            <SecurityPanel toolCount={tools.length} onChanged={() => void refreshSession()} />
          ) : null}
        </main>
      </div>

      {shareTool ? <SharesDialog key={String(shareTool.id)} tool={shareTool} onClose={() => setShareTool(null)} /> : null}
      {editor ? (
        <ToolEditor
          editor={editor}
          categories={categories}
          nextOrder={nextOrder}
          onClose={() => setEditor(null)}
          onSaved={async (message) => {
            setEditor(null);
            await afterMutation(message);
          }}
        />
      ) : null}

      <VersionsDialog
        tool={versionsTool}
        onClose={() => setVersionsTool(null)}
        onRolledBack={async (message) => {
          setVersionsTool(null);
          await afterMutation(message);
        }}
      />

      <Dialog
        open={Boolean(deleteTool)}
        title={t("删除工具")}
        description={t("删除后工具及其历史版本将从服务器移除，此操作不可撤销。")}
        onClose={() => (deleting ? undefined : setDeleteTool(null))}
        footer={
          <>
            <span className="dialog__foot-left">{t("目标：{title}", { title: deleteTool?.title || '' })}</span>
            <button type="button" className="ghost-btn" onClick={() => setDeleteTool(null)} disabled={deleting}>
              {t("取消")}
            </button>
            <button type="button" className="danger-btn" onClick={() => void handleDelete()} disabled={deleting}>
              {deleting ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />} {t("确认删除")}</button>
          </>
        }
      >
        <p style={{ fontSize: 13, color: '#b6c0cc', lineHeight: 1.7 }}>
          {t("即将永久删除")} <strong style={{ color: '#fff' }}>{deleteTool?.title}</strong>
          {t("。若只是暂时下线，请改为编辑并保存为草稿。")}
        </p>
      </Dialog>
    </div>
  );
}

/* ------------------------------------------------------------------ editor */
function ToolEditor({
  editor,
  categories,
  nextOrder,
  onClose,
  onSaved,
}: {
  editor: NonNullable<EditorState>;
  categories: string[];
  nextOrder: number;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const editing = editor.mode === 'edit' ? editor.tool : null;
  const [draft, setDraft] = useState<Draft>(() =>
    editing ? draftFromTool(editing) : emptyDraft(nextOrder, categories[0] || ''),
  );
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState('');
  const [oversize, setOversize] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmUnprotect, setConfirmUnprotect] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);

  const wasProtected = Boolean(editing?.protected);
  const removingProtection = wasProtected && !draft.protected;

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function acceptFile(file: File | null) {
    if (!file) return;
    setOversize(null);
    if (!/\.(html|zip|pdf)$/i.test(file.name)) {
      setError("仅支持 .html 或 .zip 文件，以及 .pdf 文件");
      return;
    }
    if (file.size > MAX_BYTES) {
      setOversize(formatBytes(file.size));
      setError("文件大小 {size} 超过 20MB 上限");
      return;
    }
    setError('');
    update('file', file);
  }

  function validate(): string {
    if (editor.mode === 'create' && !draft.file) return "请选择要上传的 HTML 或 ZIP 文件，也可选择 PDF 文件";
    if (!draft.title.trim()) return "请填写工具名称";
    if (!draft.category.trim()) return "请填写所属分类";
    if (draft.protected) {
      // A password must be supplied on create, when enabling protection for the first time,
      // or when replacing an existing password. Blank on an already-protected tool = unchanged.
      const mustSupply = editor.mode === 'create' || !editing?.protected || draft.password.length > 0;
      if (mustSupply && draft.password.length < 8) return "访问密码至少需要 8 个字符";
    }
    return '';
  }

  async function submit(force = false) {
    const message = validate();
    if (message) {
      setOversize(null);
      setError(message);
      return;
    }
    if (removingProtection && !confirmUnprotect && !force) {
      setPendingSave(true);
      return;
    }
    setSaving(true);
    setError('');
    const form = new FormData();
    if (draft.file) form.append('file', draft.file);
    form.append('title', draft.title.trim());
    form.append('description', draft.description.trim());
    form.append('category', draft.category.trim());
    form.append('tags', JSON.stringify(parseTags(draft.tags)));
    form.append('icon', draft.icon.trim());
    form.append('sort_order', String(Number(draft.sortOrder) || 0));
    form.append('published', draft.published ? 'true' : 'false');
    form.append('public', draft.protected ? 'false' : 'true');
    if (draft.protected && draft.password) form.append('password', draft.password);

    try {
      if (editing) {
        await api(`/api/admin/tools/${encodeURIComponent(String(editing.id))}`, { method: 'PATCH', body: form });
      } else {
        await api('/api/admin/tools', { method: 'POST', body: form });
      }
      await onSaved(editing ? "工具已更新" : "工具已上传");
    } catch (err) {
      setOversize(null);
      setError(err instanceof ApiError ? err.message : "保存失败，请稍后重试");
      setPendingSave(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Dialog
        open
        wide
        title={editing ? t("编辑工具") : t("上传新工具")}
        description={
          editing
            ? t("留空密码表示保持原密码不变；上传新文件将生成新的历史版本。")
            : t("上传不超过 20MB 的 PDF、单文件 HTML 或静态站点 ZIP 包，保存为草稿或直接发布到工作台。")
        }
        onClose={() => (saving ? undefined : onClose())}
        dismissible={!saving}
        footer={
          <>
            <span className="dialog__foot-left">
              {draft.published ? t("发布后立即出现在工具库") : t("草稿仅管理员可见")}
            </span>
            <button type="button" className="ghost-btn" onClick={onClose} disabled={saving}>
              {t("取消")}
            </button>
            <button type="button" className="primary-btn" onClick={() => void submit()} disabled={saving}>
              {saving ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              {editing ? t("保存修改") : draft.published ? t("上传并发布") : t("保存草稿")}
            </button>
          </>
        }
      >
        <div className="field">
          <span className="field__label">{t("工具文件")}</span>
          {draft.file ? (
            <div className="dropzone__file">
              <FileCode2 size={16} />
              <span>{draft.file.name}</span>
              <em>{formatBytes(draft.file.size)}</em>
              <button type="button" onClick={() => update('file', null)} aria-label={t("移除已选文件")}>
                <X size={14} />
              </button>
            </div>
          ) : (
            <label
              className={`dropzone${drag ? ' is-drag' : ''}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDrag(false);
                acceptFile(event.dataTransfer.files?.[0] || null);
              }}
            >
              <input
                type="file"
                accept=".pdf,.html,.zip,application/pdf,text/html,application/zip,application/x-zip-compressed"
                aria-label={t("选择 HTML 或 ZIP 文件")}
                aria-describedby="tool-upload-help"
                onChange={(event) => acceptFile(event.target.files?.[0] || null)}
              />
              <span className="dropzone__icon">
                <Upload size={16} />
              </span>
              <strong>{t("拖拽 PDF、HTML 或 ZIP 文件到此处，或点击选择")}</strong>
              <span>{t("支持 .pdf / .html / .zip · 最大 20MB")}</span>
            </label>
          )}
          <span id="tool-upload-help" className="field__hint">
            {t("支持 PDF、单文件 HTML 或静态站点 ZIP 包，上传最大 20MB；ZIP 解压后最大 50MB、最多 500 个条目（由服务端校验）。 ZIP 入口须为根目录 index.html 或单层文件夹/index.html；CSS、JavaScript、图片等静态资源及相对路径原样保留，HTML 内容不会被改写。")}
          </span>
          {editing ? <span className="field__hint">{t("不选择新文件则保留当前版本内容。")}</span> : null}
        </div>

        <div className="field">
          <label htmlFor="tool-title">{t("工具名称")}</label>
          <input
            id="tool-title"
            className="input"
            value={draft.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder={t("例如：短路电流计算器")}
            maxLength={80}
          />
        </div>

        <div className="field">
          <label htmlFor="tool-desc">{t("工具说明")}</label>
          <textarea
            id="tool-desc"
            className="textarea"
            value={draft.description}
            onChange={(event) => update('description', event.target.value)}
            placeholder={t("简要说明工具的用途、输入与输出")}
            maxLength={400}
          />
        </div>

        <div className="field__row">
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="tool-category">{t("所属分类")}</label>
            <input
              id="tool-category"
              className="input"
              value={draft.category}
              onChange={(event) => update('category', event.target.value)}
              placeholder={t("电气设计")}
              list="cts-categories"
              maxLength={40}
            />
            <datalist id="cts-categories">
              {categories.map((category) => (
                <option value={category} key={category} />
              ))}
            </datalist>
          </div>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="tool-icon">{t("图标标记")}</label>
            <select
              id="tool-icon"
              className="input"
              value={draft.icon}
              onChange={(event) => update('icon', event.target.value)}
            >
              <option value="">{t('自动')}</option>
              <option value="circuit">⚡ {t('计算与仿真')}</option>
              <option value="structure">🏗 {t('结构与规范')}</option>
              <option value="flow">📊 {t('数据与交付')}</option>
              <option value="chip">▦ Chip</option>
              <option value="chart">▥ Chart</option>
              <option value="code">⌘ Code</option>
              <option value="business">💼 {t('业务与产品')}</option>
              {draft.icon && !['circuit', 'structure', 'flow', 'chip', 'chart', 'code', 'business'].includes(draft.icon) && (
                <option value={draft.icon}>{draft.icon}</option>
              )}
            </select>
            <span className="field__hint">{t("选择预设图标标记；已有自定义值会保留。")}</span>
          </div>
        </div>

        <div className="field__row">
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="tool-tags">{t("标签")}</label>
            <input
              id="tool-tags"
              className="input"
              value={draft.tags}
              onChange={(event) => update('tags', event.target.value)}
              placeholder={t("计算, 短路, 校核")}
            />
            <span className="field__hint">{t("使用逗号分隔，最多 12 个。")}</span>
          </div>
          <div className="field" style={{ marginTop: 0 }}>
            <label htmlFor="tool-order">{t("排序权重")}</label>
            <input
              id="tool-order"
              className="input"
              type="number"
              value={draft.sortOrder}
              onChange={(event) => update('sortOrder', event.target.value)}
            />
            <span className="field__hint">{t("数值越小越靠前。")}</span>
          </div>
        </div>

        <div className="field">
          <span className="field__label">{t("发布状态")}</span>
          <div className="segmented" role="group" aria-label={t("发布状态")}>
            <button
              type="button"
              className={!draft.published ? 'is-active' : ''}
              aria-pressed={!draft.published}
              onClick={() => update('published', false)}
            >
              <FileCode2 size={13} /> {t("保存为草稿")}
            </button>
            <button
              type="button"
              className={draft.published ? 'is-active' : ''}
              aria-pressed={draft.published}
              onClick={() => update('published', true)}
            >
              <CheckCircle2 size={13} /> {t("立即发布")}
            </button>
          </div>
          <span className="field__hint">{t("草稿不会出现在公开工具库，但管理员可预览。")}</span>
        </div>

        <div className="switch-row" style={{ marginTop: 16 }}>
          <div className="switch-row__text">
            <strong>{t("启用访问密码")}</strong>
            <span>
              {editing?.protected
                ? t("当前已受密码保护，留空密码表示保持不变。")
                : t("开启后，打开工具需要额外输入访问密码。")}
            </span>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={draft.protected}
              onChange={(event) => update('protected', event.target.checked)}
              aria-label={t("启用访问密码")}
            />
            <span className="switch__track" />
          </label>
        </div>

        {draft.protected ? (
          <div className="field">
            <label htmlFor="tool-password">{t("访问密码")}</label>
            <input
              id="tool-password"
              className="input input--code"
              type="password"
              autoComplete="new-password"
              value={draft.password}
              onChange={(event) => update('password', event.target.value)}
              placeholder={editing?.protected ? t("留空则保持原密码") : t("至少 8 个字符")}
            />
            <span className="field__hint">
              {editing?.protected ? t("仅在需要更换密码时填写，至少 8 个字符。") : t("密码至少 8 个字符，仅保存哈希值。")}
            </span>
          </div>
        ) : null}

        {removingProtection ? (
          <div className="notice" style={{ marginTop: 14 }}>
            <AlertTriangle size={15} style={{ flex: 'none', marginTop: 1 }} />
            <span>
              <strong>{t("正在移除密码保护。")}</strong> {t("保存后，任何能访问工作台的人都可直接打开此工具。系统会同时把访问级别设为公开。")}
            </span>
          </div>
        ) : null}

        {error ? (
          <p className="form-error" role="alert">
            <AlertTriangle size={14} /> {t(error, { size: oversize || "" })}
          </p>
        ) : null}
      </Dialog>

      <Dialog
        open={pendingSave}
        title={t("确认移除密码保护")}
        description={t("此操作会立即降低该工具的访问门槛。")}
        onClose={() => setPendingSave(false)}
        footer={
          <>
            <button type="button" className="ghost-btn" onClick={() => setPendingSave(false)}>
              {t("取消")}
            </button>
            <button
              type="button"
              className="danger-btn"
              onClick={() => {
                setConfirmUnprotect(true);
                setPendingSave(false);
                void submit(true);
              }}
            >
              {t("确认移除并保存")}
            </button>
          </>
        }
      >
        <div className="notice">
          <AlertTriangle size={15} style={{ flex: 'none', marginTop: 1 }} />
          <span>
            {t("保存后，")}<strong>{editing?.title}</strong> {t("将不再要求访问密码，所有工作台访问者都可以打开它。")}
          </span>
        </div>
      </Dialog>
    </>
  );
}

/* ------------------------------------------------------------------ versions */
function VersionsDialog({
  tool,
  onClose,
  onRolledBack,
}: {
  tool: Tool | null;
  onClose: () => void;
  onRolledBack: (message: string) => Promise<void>;
}) {
  const { t, language } = useI18n();
  const [versions, setVersions] = useState<ToolVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tool) return;
    let alive = true;
    setLoading(true);
    setError('');
    setVersions([]);
    api<{ versions?: ToolVersion[] }>(`/api/admin/tools/${encodeURIComponent(String(tool.id))}/versions`)
      .then((data) => {
        if (alive) setVersions(Array.isArray(data.versions) ? data.versions : []);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "加载历史版本失败");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tool]);

  async function rollback(version: string) {
    if (!tool) return;
    setBusy(true);
    try {
      await api(`/api/admin/tools/${encodeURIComponent(String(tool.id))}/rollback`, {
        method: 'POST',
        json: { version: Number.isNaN(Number(version)) ? version : Number(version) },
      });
      await onRolledBack(t("已回滚到 v{version}", { version }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "回滚失败");
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={Boolean(tool)}
      title={t("版本历史 · {title}", { title: tool?.title || '' })}
      description={t("回滚会把历史文件恢复为当前版本，并生成一条新的版本记录。")}
      onClose={() => (busy ? undefined : onClose())}
      dismissible={!busy}
      footer={
        <>
          <span className="dialog__foot-left">{t("当前版本 v{version}", { version: tool?.version ?? 1 })}</span>
          <button type="button" className="ghost-btn" onClick={onClose} disabled={busy}>
            {t("关闭")}
          </button>
        </>
      }
    >
      {error ? (
        <p className="form-error" role="alert">
          <AlertTriangle size={14} /> {t(error)}
        </p>
      ) : null}
      {loading ? (
        <p style={{ fontSize: 12, color: '#7b8794' }}>
          <Loader2 size={13} className="spin" /> {t("正在加载版本…")}
        </p>
      ) : versions.length === 0 && !error ? (
        <div className="state" style={{ border: 0, background: 'none', padding: '28px 12px' }}>
          <History size={22} />
          <h3>{t("暂无历史版本")}</h3>
          <p>{t("首次上传后会保留一个版本；替换文件将自动生成新版本。")}</p>
        </div>
      ) : (
        <div className="versions">
          {versions.map((item, index) => {
            const version = versionOf(item, index);
            const isCurrent = String(item.version ?? '') === String(tool?.version ?? '') || Boolean(item.is_current);
            const created = item.created_at ?? item.createdAt ?? item.updated_at ?? item.time;
            return (
              <div className={`version-row${isCurrent ? ' is-current' : ''}`} key={`${version}-${index}`}>
                <span className="version-row__no">v{version}</span>
                <div className="version-row__meta">
                  <span>{formatTime(created, language)}</span>
                  <span>{formatBytes(item.size ?? item.file_size ?? item.bytes)}</span>
                  {item.note ? <span>{String(item.note)}</span> : null}
                </div>
                {isCurrent ? (
                  <span className="badge badge--live">{t("当前版本")}</span>
                ) : pending === version ? (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: '#fcd9a8' }}>{t("确认回滚？")}</span>
                    <button
                      type="button"
                      className="ghost-btn ghost-btn--sm ghost-btn--danger"
                      onClick={() => void rollback(version)}
                      disabled={busy}
                    >
                      {t("确认")}
                    </button>
                    <button type="button" className="subtle-btn" onClick={() => setPending(null)} disabled={busy}>
                      {t("取消")}
                    </button>
                  </div>
                ) : (
                  <button type="button" className="ghost-btn ghost-btn--sm" onClick={() => setPending(version)}>
                    {t("回滚")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

/* ------------------------------------------------------------------ audit */
const ACTION_LABELS: Record<string, string> = {
  login: '管理员登录',
  logout: '退出登录',
  create: '上传工具',
  update: '更新工具',
  delete: '删除工具',
  rollback: '版本回滚',
  'admin-password': '修改管理员密码',
};

function UsersReviewPanel() {
  const [users,setUsers] = useState<Array<{id:string;username:string;active:boolean;created_at:string}>>([]);
  const [pending,setPending] = useState<Tool[]>([]);
  const [username,setUsername] = useState(''); const [password,setPassword] = useState('');
  const [busy,setBusy] = useState(false); const [error,setError] = useState('');
  const load = useCallback(async()=>{
    const [u,r] = await Promise.all([api<{users:typeof users}>('/api/admin/users'),api<{tools:Tool[]}>('/api/admin/reviews')]);
    setUsers(u.users||[]); setPending((r.tools||[]).map(normalizeTool));
  },[]);
  useEffect(()=>{void load().catch(e=>setError(e.message));},[load]);
  async function create(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{await api('/api/admin/users',{method:'POST',json:{username,password}});setUsername('');setPassword('');await load();pushToast('用户账号已创建');}catch(e){setError(e instanceof Error?e.message:'创建失败');}finally{setBusy(false);}}
  async function review(tool:Tool,approved:boolean){setBusy(true);try{await api(`/api/admin/reviews/${encodeURIComponent(String(tool.id))}/${approved?'approve':'reject'}`,{method:'POST',json:{reason:''}});await load();pushToast(approved?'已审核发布':'已退回');}catch(e){setError(e instanceof Error?e.message:'审核失败');}finally{setBusy(false);}}
  return <div className="admin-grid">
    <section className="panel"><div className="panel__head"><div><h2>创建用户账号</h2><p>账号由管理员分配，不开放自助注册。</p></div></div><form className="panel__body" onSubmit={create}><div className="field"><label>用户名</label><input className="input" value={username} onChange={e=>setUsername(e.target.value)} minLength={3} maxLength={32} required/></div><div className="field"><label>初始密码（至少 12 位）</label><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} minLength={12} required/></div>{error&&<p className="form-error">{error}</p>}<button className="primary-btn" disabled={busy}>创建账号</button></form><div className="panel__body"><h3>现有用户（{users.length}）</h3>{users.map(u=><div className="tool-row" key={u.id}><strong>{u.username}</strong><span className="env-badge">{u.active?'启用':'停用'}</span><button className="ghost-btn ghost-btn--sm" onClick={async()=>{await api(`/api/admin/users/${u.id}`,{method:'PATCH',json:{active:!u.active}});await load();}}>{u.active?'停用':'启用'}</button></div>)}</div></section>
    <section className="panel"><div className="panel__head"><div><h2>待审核工具（{pending.length}）</h2><p>审核通过后，工具将在公共工作台展示。</p></div><button className="ghost-btn" onClick={()=>void load()}>刷新</button></div><div className="panel__body">{pending.length===0?<p className="muted">当前没有待审核工具。</p>:pending.map(tool=><article className="tool-row" key={String(tool.id)}><div><strong>{tool.title}</strong><p>{tool.description}</p></div><div className="row-actions"><button className="primary-btn" disabled={busy} onClick={()=>void review(tool,true)}>通过并发布</button><button className="ghost-btn" disabled={busy} onClick={()=>void review(tool,false)}>退回</button></div></article>)}</div></section>
  </div>;
}

function AuditPanel() {
  const { t, language } = useI18n();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api<{ events?: AuditEvent[] }>('/api/admin/audit');
      setEvents(Array.isArray(data.events) ? data.events : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载审计日志失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="panel" aria-label={t("审计日志")}>
      <div className="panel__head">
        <div>
          <h2>{t("审计日志")}</h2>
          <p>{t("记录登录、上传、发布、回滚与删除等管理操作。")}</p>
        </div>
        <button type="button" className="ghost-btn ghost-btn--sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={13} /> {t("刷新")}
        </button>
      </div>
      {error ? (
        <div className="panel__body">
          <p className="form-error" role="alert">
            <AlertTriangle size={14} /> {t(error)}
          </p>
        </div>
      ) : loading ? (
        <div className="panel__body" style={{ fontSize: 12, color: '#7b8794' }}>
          <Loader2 size={13} className="spin" /> {t("正在加载…")}
        </div>
      ) : events.length === 0 ? (
        <div className="state" style={{ border: 0, background: 'none' }}>
          <ListChecks size={22} />
          <h3>{t("暂无审计记录")}</h3>
          <p>{t("管理操作发生后会自动写入日志。")}</p>
        </div>
      ) : (
        <div className="audit-list">
          {events.map((event, index) => {
            const action = event.action ?? event.event ?? event.type ?? 'event';
            const actor = event.actor ?? event.user ?? event.admin ?? 'admin';
            const target =
              event.target ?? event.tool ?? event.tool_id ?? event.slug ?? event.detail ?? event.message ?? event.path ?? '';
            const time = event.created_at ?? event.time ?? event.timestamp ?? event.at;
            return (
              <div className="audit-row" key={String(event.id ?? index)}>
                <time>{formatTime(time, language)}</time>
                <span className="audit-row__action" title={String(action)}>
                  {t(ACTION_LABELS[String(action)] || String(action))}
                </span>
                <span className="audit-row__detail">
                  {String(target || '—')}
                  <small>
                    {String(actor)}
                    {event.ip ? ` · ${String(event.ip)}` : ''}
                  </small>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ security */
function SecurityPanel({ toolCount, onChanged }: { toolCount: number; onChanged: () => void }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!current) return setError("请输入当前密码");
    if (next.length < 12) return setError("管理员密码至少需要 12 个字符");
    if (next !== confirm) return setError("两次输入的新密码不一致");
    setSaving(true);
    setError('');
    try {
      await api('/api/admin/password', {
        method: 'POST',
        json: { current_password: current, new_password: next },
      });
      const session = await loadSession();
      if (!session.admin) {
        // Password change may rotate the session; force a re-login if it ended.
        pushToast("密码已更新，请重新登录", 'info');
        window.location.reload();
        return;
      }
      setCurrent('');
      setNext('');
      setConfirm('');
      onChanged();
      pushToast("管理员密码已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改密码失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-grid">
      <section className="panel" aria-label={t("修改管理员密码")}>
        <div className="panel__head">
          <div>
            <h2>{t("修改管理员密码")}</h2>
            <p>{t("更新后当前会话可能失效，需要重新登录。")}</p>
          </div>
          <KeyRound size={16} style={{ color: '#818cf8' }} />
        </div>
        <form className="panel__body" onSubmit={submit}>
          <div className="field">
            <label htmlFor="current-password">{t("当前密码")}</label>
            <input
              id="current-password"
              className="input input--code"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="new-password">{t("新密码")}</label>
            <input
              id="new-password"
              className="input input--code"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(event) => setNext(event.target.value)}
            />
            <span className="field__hint">{t("至少 12 个字符，建议使用长随机口令。")}</span>
          </div>
          <div className="field">
            <label htmlFor="confirm-password">{t("确认新密码")}</label>
            <input
              id="confirm-password"
              className="input input--code"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
          {error ? (
            <p className="form-error" role="alert">
              <AlertTriangle size={14} /> {t(error)}
            </p>
          ) : null}
          <button type="submit" className="primary-btn" style={{ marginTop: 18 }} disabled={saving}>
            {saving ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />} {t("更新密码")}</button>
        </form>
      </section>

      <section className="panel" aria-label={t("安全说明")}>
        <div className="panel__head">
          <div>
            <h2>{t("安全模型")}</h2>
            <p>{t("工具内容与工作台运行在独立来源。")}</p>
          </div>
        </div>
        <div className="panel__body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="notice notice--info">
            <Lock size={15} style={{ flex: 'none', marginTop: 1 }} />
            <span>
              {t("HTML 工具在")} <strong>{t("专用域名的一次性票据")}</strong> {t("下加载，iframe 使用沙箱与 no-referrer，不向工具暴露管理会话。")}
            </span>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#8b95a1', lineHeight: 1.9 }}>
            <li>{t("访问密码仅保存哈希，明文不落库、不写入前端。")}</li>
            <li>{t("每次打开工具都会重新申请票据，旧票据不可复用。")}</li>
            <li>{t("草稿工具不会出现在公开 API，仅管理员可预览。")}</li>
            <li>{t("所有写操作需要 CSRF 令牌，并记录审计事件。")}</li>
          </ul>
          <p style={{ fontSize: 11.5, color: '#66707d' }}>
            {t("工具总数 {count} · 当前登录身份 ADMIN", { count: toolCount })}
          </p>
        </div>
      </section>
    </div>
  );
}
