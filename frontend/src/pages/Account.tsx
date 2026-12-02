import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, FileCode2, FilePlus2, LogIn, LogOut, Upload, Loader2, FileText } from 'lucide-react';
import { api, refreshSession, type Session, type Tool } from '../lib/api';
import { pushToast } from '../lib/toast';
import { useI18n } from '../lib/i18n';

type Props = { session: Session; onSessionChange: () => void | Promise<void>; onBack: () => void; headerControls?: React.ReactNode };

export default function Account({ session, onSessionChange, onBack, headerControls }: Props) {
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [tools, setTools] = useState<Tool[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [toolFile, setToolFile] = useState<File | null>(null);
  const [pdfFiles, setPdfFiles] = useState<FileList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function loadTools() {
    const data = await api<{tools: Tool[]}>('/api/user/tools');
    setTools(data.tools || []);
  }
  useEffect(() => { if (session.authenticated && !session.admin) void loadTools().catch((e) => setError(e.message)); }, [session.authenticated, session.admin]);

  async function login(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api('/api/user/login', { method: 'POST', json: { username, password } });
      await refreshSession(); await onSessionChange(); setPassword('');
      pushToast('登录成功');
    } catch (e) { setError(e instanceof Error ? e.message : '登录失败'); }
    finally { setBusy(false); }
  }

  async function submitTool(e: FormEvent) {
    e.preventDefault();
    if (!toolFile || !title.trim()) { setError('请填写工具名称并选择 HTML 或 ZIP 文件'); return; }
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.append('title', title); form.append('description', description); form.append('category', category || '未分类');
      form.append('tags', '[]'); form.append('icon', 'code'); form.append('sort_order', '0');
      form.append('public', 'true'); form.append('file', toolFile);
      const created = await api<{tool: Tool}>('/api/user/tools', { method: 'POST', body: form });
      if (pdfFiles?.length) {
        const docs = new FormData(); Array.from(pdfFiles).forEach((f) => docs.append('documents', f));
        await api(`/api/user/tools/${encodeURIComponent(String(created.tool.id))}/documents`, { method: 'POST', body: docs });
      }
      setTitle(''); setDescription(''); setCategory(''); setToolFile(null); setPdfFiles(null);
      await loadTools(); pushToast('工具已提交，等待管理员审核');
    } catch (e) { setError(e instanceof Error ? e.message : '提交失败'); }
    finally { setBusy(false); }
  }

  async function logout() {
    await api('/api/user/logout', { method: 'POST' });
    await refreshSession(); await onSessionChange(); setTools([]);
  }

  return <div className="viewer">
    <header className="topbar topbar--workspace"><button className="ghost-btn ghost-btn--sm" onClick={onBack}><ArrowLeft size={14}/> 返回工作台</button><div className="topbar__right">{headerControls}</div></header>
    {!session.authenticated || session.admin ? <main className="login-wrap"><section className="login-card"><div className="login-card__icon"><LogIn size={20}/></div><h1>CTS 用户登录</h1><p>由 CTS 管理员分配账号。登录后可提交工具及配套 PDF，审核通过后将在工作台公开。</p>
      <form onSubmit={login}><div className="field"><label>用户名</label><input className="input" value={username} onChange={e=>setUsername(e.target.value)} autoComplete="username" required/></div><div className="field"><label>密码</label><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required/></div>{error && <p className="form-error">{error}</p>}<button className="primary-btn" style={{width:'100%',marginTop:16}} disabled={busy}>{busy?<Loader2 className="spin" size={15}/>:<LogIn size={15}/>} 登录</button></form></section></main> : <main className="page admin-page">
      <div className="admin-head"><div><h1>我的工具</h1><p>上传工具及相关 PDF，提交后由管理员审核发布。</p></div><button className="ghost-btn" onClick={logout}><LogOut size={14}/> 退出登录</button></div>
      <section className="panel"><h2><Upload size={17}/> 提交新工具</h2><form onSubmit={submitTool} className="tool-form">
        <div className="field"><label>工具名称</label><input className="input" value={title} onChange={e=>setTitle(e.target.value)} required maxLength={200}/></div>
        <div className="field"><label>工具简介</label><textarea className="input" value={description} onChange={e=>setDescription(e.target.value)} rows={3}/></div>
        <div className="field"><label>分类</label><input className="input" value={category} onChange={e=>setCategory(e.target.value)} placeholder="例如：技术与 AI"/></div>
        <div className="field"><label>工具文件（HTML 或 ZIP）</label><input className="input" type="file" accept=".html,.zip" onChange={e=>setToolFile(e.target.files?.[0] || null)} required/></div>
        <div className="field"><label>配套 PDF（可多选）</label><input className="input" type="file" accept="application/pdf,.pdf" multiple onChange={e=>setPdfFiles(e.target.files)}/><small className="field__hint">可同时上传操作手册、快速指南和培训资料。</small></div>
        {error && <p className="form-error">{error}</p>}<button className="primary-btn" disabled={busy}>{busy?<Loader2 className="spin" size={15}/>:<FilePlus2 size={15}/>} 提交审核</button>
      </form></section>
      <section className="panel"><h2><FileCode2 size={17}/> 我的提交记录</h2>{tools.length===0?<p className="muted">暂时没有提交记录。</p>:<div className="tool-list">{tools.map(tool=><article className="tool-row" key={String(tool.id)}><div><strong>{tool.title}</strong><p>{tool.description}</p></div><span className="env-badge">{tool.review_status==='approved'?'已发布':tool.review_status==='rejected'?'未通过':'待审核'}</span></article>)}</div>}</section>
    </main>}
  </div>;
}
