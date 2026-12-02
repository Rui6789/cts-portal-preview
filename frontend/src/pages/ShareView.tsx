import { useI18n } from '../lib/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';

// Same isolation policy as the existing tool viewer; never edit uploaded HTML.
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals';
type Info = { title: string; remaining: number | null };

export default function ShareView({ token, sessionReady, headerControls }: { token: string; sessionReady: boolean; headerControls?: ReactNode }) {
  const {t, language} = useI18n();
  const [info, setInfo] = useState<Info | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const opening = useRef(false);
  const path = `/api/shares/${encodeURIComponent(token)}`;
  useEffect(() => {
    if (!sessionReady) return;
    let alive = true;
    api<Info>(path).then(data => { if (alive) { setInfo(data); } })
      .catch(err => { if (alive) setError(err instanceof ApiError && err.status === 410 ? t("分享已失效或访问次数已用完，请联系分享者。") : err.message); });
    return () => { alive = false; };
  }, [path, sessionReady]);

  useEffect(() => { if (info) document.title = t("{title} · 分享", { title: info.title }); }, [info?.title, language]);

  async function open(event: React.FormEvent) {
    event.preventDefault();
    if (!sessionReady || !info || (info.remaining !== null && info.remaining <= 0) || opening.current || url) return;
    if (!password) { setError(t("请输入分享密码")); return; }
    opening.current = true; setBusy(true); setError('');
    try {
      const data = await api<{ url: string }>(`${path}/open`, { method: 'POST', json: { password } });
      if (!data?.url) throw new Error(info.remaining === null ? t("服务未返回工具地址；请联系分享者确认分享状态后再试。") : t("服务未返回工具地址；请联系分享者确认次数后再试。"));
      setUrl(data.url);
      setInfo({ ...info, remaining: info.remaining === null ? null : Math.max(0, info.remaining - 1) });
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setInfo({ ...info, remaining: 0 }); setError(t("分享已失效或访问次数已用完，请联系分享者。"));
      } else setError(err instanceof Error ? err.message : t("打开失败，请稍后重试"));
    } finally { setPassword(''); setBusy(false); opening.current = false; }
  }

  return <div className="viewer">
    <header className="viewer__bar viewer__bar--aligned"><div className="viewer__identity"><h1>{info?.title || t("分享工具")}</h1></div>
      <div className="viewer__actions">
        {info ? <span className="badge">{info.remaining === null ? t("永久有效（不限次数）") : t("剩余 {count} 次", { count: info.remaining })}</span> : null}
        {headerControls}
      </div></header>
    {url && sessionReady ? <>
      <p className="viewer-viewport-hint">{info?.remaining === null ? t("此分享永久有效（不限次数），仍可由分享者撤销。刷新不会自动打开；再次打开需要手动验证密码。") : t("已使用一次访问。刷新不会自动打开或消耗次数；再次手动验证并成功打开将消耗一次。")}</p>
      <div className="viewer__stage"><div className="viewer__frame-wrap">
        <iframe src={url} title={t("{title} 工具界面", { title: info?.title || '' })} sandbox={SANDBOX} allow="fullscreen" referrerPolicy="no-referrer" />
      </div></div>
    </> : <main className="login-wrap"><div className="login-card">
      <h2>{t("输入独立分享密码")}</h2>
      <p>{info?.remaining === null ? t("此分享永久有效（不限次数），仍可由分享者撤销。需要手动验证密码后打开。") : info && info.remaining > 0 ? t("每次成功验证并申请打开会消耗一次访问（不是按人数计数）。失败密码不消耗次数。") : ''}{t("不会自动打开，也不会保存密码。")}</p>
      {error ? <p className="form-error" role="alert">{t(error)}</p> : null}
      {!sessionReady || (!info && !error) ? <p role="status">{t("正在准备分享会话…")}</p> : null}
      {info && (info.remaining !== null && info.remaining <= 0) ? <p className="form-error" role="alert">{t("访问次数已用完，请联系分享者创建新链接。")}</p> : null}
      {sessionReady && info && (info.remaining === null || info.remaining > 0) ? <form onSubmit={open}>
        <div className="field"><label htmlFor="share-open-password">{t("分享密码")}</label>
          <input id="share-open-password" className="input" type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} disabled={busy} /></div>
        <button className="primary-btn" type="submit" disabled={busy}>{busy ? t("验证中…") : t("验证并打开")}</button>
      </form> : null}
    </div></main>}
  </div>;
}
