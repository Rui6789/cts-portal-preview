import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, LogIn, Loader2 } from 'lucide-react';
import { api } from '../lib/api';

type Props = {
  onSignedIn: () => Promise<void>;
  onBack: () => void;
  headerControls?: ReactNode;
};

export default function Account({ onSignedIn, onBack, headerControls }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('/api/user/login', {
        method: 'POST',
        json: { username: fields.get('username'), password: fields.get('password') },
      });
      await onSignedIn();
    } catch (error) {
      setError(error instanceof Error ? error.message : '登录失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="viewer">
      <header className="topbar topbar--workspace">
        <button className="ghost-btn ghost-btn--sm" onClick={onBack}><ArrowLeft size={14} /> 返回工作台</button>
        <div className="topbar__right">{headerControls}</div>
      </header>
      <main className="login-wrap">
        <section className="login-card">
          <div className="login-card__icon"><LogIn size={20} /></div>
          <h1>CTS 用户登录</h1>
          <p>登录后可在主页新建产品并上传配套文档。</p>
          <form onSubmit={login}>
            <label className="field">用户名<input className="input" name="username" autoComplete="username" required /></label>
            <label className="field">密码<input className="input" name="password" type="password" autoComplete="current-password" required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-btn" style={{ width: '100%', marginTop: 16 }} disabled={busy}>
              {busy ? <Loader2 className="spin" size={15} /> : <LogIn size={15} />} 登录
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
