import { useState, type FormEvent } from 'react';
import Dialog from './Dialog';
import { api } from '../lib/api';

type Props = { onClose: () => void; onPublished: () => void };

export default function NewToolDialog({ onClose, onPublished }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/user/tools', { method: 'POST', body: new FormData(event.currentTarget) });
      onPublished();
    } catch (error) {
      setError(error instanceof Error ? error.message : '发布失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open title="新建产品" description="填写产品信息并上传文档，发布后立即显示在主页。" onClose={onClose} dismissible={!busy}>
      <form className="tool-form" onSubmit={publish}>
        <label className="field">产品名称<input className="input" name="title" maxLength={200} required /></label>
        <label className="field">产品分类<input className="input" name="category" maxLength={100} placeholder="未分类" /></label>
        <label className="field">产品简介<textarea className="input" name="description" maxLength={4000} rows={3} /></label>
        <label className="field">
          产品文档（可多选）
          <input className="input" type="file" name="documents" accept=".pdf,.docx,.xlsx,.pptx,.txt,.csv" multiple required />
          <span className="field__hint">支持 PDF、Word、Excel、PowerPoint、TXT、CSV；最多 12 份，全部文件合计不超过 20 MB。</span>
        </label>
        <label className="field">
          在线应用（可选）
          <input className="input" type="file" name="file" accept=".html,.htm,.zip" />
          <span className="field__hint">如产品包含可在浏览器运行的应用，可附加单个 HTML 或含 index.html 的 ZIP。</span>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions">
          <button type="button" className="ghost-btn" disabled={busy} onClick={onClose}>取消</button>
          <button className="primary-btn" disabled={busy}>{busy ? '发布中…' : '发布产品'}</button>
        </div>
      </form>
    </Dialog>
  );
}
