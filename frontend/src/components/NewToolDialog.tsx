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
    <Dialog open title="新建工具" description="发布后立即显示在工作台。" onClose={onClose} dismissible={!busy}>
      <form className="tool-form" onSubmit={publish}>
        <label className="field">工具名称<input className="input" name="title" maxLength={200} required /></label>
        <label className="field">分类<input className="input" name="category" maxLength={100} placeholder="未分类" /></label>
        <label className="field">工具简介<textarea className="input" name="description" maxLength={4000} rows={3} /></label>
        <label className="field">工具文件（HTML 或 ZIP）<input className="input" type="file" name="file" accept=".html,.htm,.zip" required /></label>
        <label className="field">配套 PDF（可多选）<input className="input" type="file" name="documents" accept=".pdf,application/pdf" multiple /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="row-actions">
          <button type="button" className="ghost-btn" disabled={busy} onClick={onClose}>取消</button>
          <button className="primary-btn" disabled={busy}>{busy ? '发布中…' : '发布工具'}</button>
        </div>
      </form>
    </Dialog>
  );
}
